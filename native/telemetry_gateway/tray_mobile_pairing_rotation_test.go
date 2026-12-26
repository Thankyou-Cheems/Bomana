package main

import (
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestTrayRotationPreservesSessionWhenSelectedIPChangesAfterValidation(t *testing.T) {
	for _, claimed := range []bool{false, true} {
		for _, change := range []string{"removed", "replaced", "all removed"} {
			t.Run(strconv.FormatBool(claimed)+"/"+change, func(t *testing.T) {
				gateway := newRelay(mustURL("http://127.0.0.1:1"), testOrigin)
				gateway.mobile.listen = func(network, _ string) (net.Listener, error) { return net.Listen(network, "127.0.0.1:0") }
				armed, reads := false, 0
				gateway.mobile.networks = func(httpPort, tlsPort int) ([]mobileNetworkCandidate, error) {
					addresses := []string{"10.0.0.1", "192.168.1.20"}
					if armed {
						reads++
						if reads > 1 {
							switch change {
							case "removed":
								addresses = addresses[:1]
							case "replaced":
								addresses[1] = "192.168.1.21"
							case "all removed":
								addresses = nil
							}
						}
					}
					candidates := make([]mobileNetworkCandidate, len(addresses))
					for index, address := range addresses {
						candidates[index] = mobileNetworkCandidate{Interface: address, Address: address, Endpoint: "http://" + address + ":" + strconv.Itoa(httpPort) + "/"}
					}
					return candidates, nil
				}
				t.Cleanup(func() { _ = gateway.mobile.Close() })
				before, err := gateway.mobile.StartEdition(gateway, time.Now(), mobileEditionStandard, false)
				if err != nil {
					t.Fatal("fixture session failed")
				}
				if claimed {
					if _, result := gateway.mobile.Claim(before.PairingToken, time.Now()); result != mobilePairingCompleteOK {
						t.Fatal("fixture claim failed")
					}
				}
				armed = true
				for attempt := 0; attempt < 3; attempt++ {
					request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8878/mobile-pairing?edition=Standard&rotate=1&network=1&network-address=192.168.1.20", nil)
					request.RemoteAddr = "127.0.0.1:50100"
					request.Header.Set("Origin", "http://127.0.0.1:8878")
					response := httptest.NewRecorder()
					gateway.ServeHTTP(response, request)
					if response.Code != http.StatusConflict || response.Header().Get("Location") != "" {
						t.Fatalf("stale rotation attempt %d: status=%d redirect=%v", attempt, response.Code, response.Header().Get("Location") != "")
					}
					refresh := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8878/mobile-pairing?edition=Standard&network-address=192.168.1.20", nil)
					refresh.RemoteAddr = "127.0.0.1:50100"
					page := httptest.NewRecorder()
					gateway.ServeHTTP(page, refresh)
					if strings.Contains(page.Body.String(), "data:image/png;base64,") || strings.Contains(page.Body.String(), "<form") {
						t.Fatal("refresh exposed stale QR or rotation form")
					}
					gateway.mobile.mu.RLock()
					session := gateway.mobile.session
					unchanged := session != nil && session.id == before.BridgePairingID && session.token == before.PairingToken && session.claimed == claimed
					gateway.mobile.mu.RUnlock()
					if !unchanged || (claimed && !gateway.mobile.Authorize(before.PairingToken, time.Now())) {
						t.Fatal("stale rotation or refresh revoked the original session")
					}
				}
				if !claimed {
					if _, result := gateway.mobile.Claim(before.PairingToken, time.Now()); result != mobilePairingCompleteOK {
						t.Fatal("original one-time offer no longer claimable")
					}
				}
			})
		}
	}
}

func TestTrayConcurrentRotationConsumesPageTokenOnce(t *testing.T) {
	gateway := newRelay(mustURL("http://127.0.0.1:1"), testOrigin)
	gateway.mobile.listen = func(network, _ string) (net.Listener, error) { return net.Listen(network, "127.0.0.1:0") }
	var armed atomic.Bool
	var reads atomic.Int32
	authorizationReady, validationReady := make(chan struct{}), make(chan struct{})
	gateway.mobile.networks = func(httpPort, tlsPort int) ([]mobileNetworkCandidate, error) {
		if armed.Load() {
			read := reads.Add(1)
			var ready chan struct{}
			if read <= 2 {
				ready = authorizationReady
				if read == 2 {
					close(ready)
				}
			} else if read <= 4 {
				ready = validationReady
				if read == 4 {
					close(ready)
				}
			}
			if ready != nil {
				select {
				case <-ready:
				case <-time.After(2 * time.Second):
					return nil, errors.New("bounded concurrent fixture timed out")
				}
			}
		}
		return []mobileNetworkCandidate{{Interface: "Wi-Fi", Address: "192.168.1.20", Endpoint: "http://192.168.1.20:" + strconv.Itoa(httpPort) + "/"}}, nil
	}
	t.Cleanup(func() { _ = gateway.mobile.Close() })
	before, err := gateway.mobile.StartEdition(gateway, time.Now(), mobileEditionStandard, false)
	if err != nil {
		t.Fatal("fixture session failed")
	}
	armed.Store(true)
	responses := make(chan int, 2)
	for index := 0; index < 2; index++ {
		go func() {
			request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8878/mobile-pairing?edition=Standard&rotate=1&network-address=192.168.1.20", strings.NewReader(url.Values{"pairing-token": {before.PairingToken}}.Encode()))
			request.RemoteAddr = "127.0.0.1:50100"
			request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			response := httptest.NewRecorder()
			gateway.ServeHTTP(response, request)
			responses <- response.Code
		}()
	}
	statuses := map[int]int{}
	for index := 0; index < 2; index++ {
		select {
		case status := <-responses:
			statuses[status]++
		case <-time.After(3 * time.Second):
			t.Fatal("concurrent rotation did not finish within its bound")
		}
	}
	if statuses[http.StatusSeeOther] != 1 || statuses[http.StatusForbidden] != 1 {
		t.Fatalf("same page token concurrent statuses = %v; want one success and one replay rejection", statuses)
	}
	current, _, ok := gateway.mobile.Current(time.Now())
	if !ok || current.PairingToken == before.PairingToken {
		t.Fatal("valid rotation failed to issue a new capability")
	}
}

func TestTrayRotationUsesFinalSelectedIPAfterNetworkReorder(t *testing.T) {
	gateway := newRelay(mustURL("http://127.0.0.1:1"), testOrigin)
	gateway.mobile.listen = func(network, _ string) (net.Listener, error) { return net.Listen(network, "127.0.0.1:0") }
	armed, reads := false, 0
	gateway.mobile.networks = func(httpPort, tlsPort int) ([]mobileNetworkCandidate, error) {
		addresses := []string{"10.0.0.1", "192.168.1.20"}
		if armed {
			reads++
			if reads > 1 {
				addresses[0], addresses[1] = addresses[1], addresses[0]
			}
		}
		candidates := make([]mobileNetworkCandidate, len(addresses))
		for index, address := range addresses {
			candidates[index] = mobileNetworkCandidate{Interface: address, Address: address, Endpoint: "http://" + address + ":" + strconv.Itoa(httpPort) + "/"}
		}
		return candidates, nil
	}
	t.Cleanup(func() { _ = gateway.mobile.Close() })
	before, err := gateway.mobile.StartEdition(gateway, time.Now(), mobileEditionStandard, false)
	if err != nil {
		t.Fatal("fixture session failed")
	}
	armed = true
	request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8878/mobile-pairing?edition=Standard&rotate=1&network=1&network-address=192.168.1.20", nil)
	request.RemoteAddr = "127.0.0.1:50100"
	request.Header.Set("Origin", "http://127.0.0.1:8878")
	response := httptest.NewRecorder()
	gateway.ServeHTTP(response, request)
	location, err := url.Parse(response.Header().Get("Location"))
	if response.Code != http.StatusSeeOther || err != nil || location.Query().Get("network-address") != "192.168.1.20" || location.Query().Has("network") {
		t.Fatal("rotation did not redirect to the selected IP's final index")
	}
	current, _, ok := gateway.mobile.Current(time.Now())
	if !ok || current.BridgePairingID == before.BridgePairingID || current.Networks[0].Address != "192.168.1.20" {
		t.Fatal("rotation did not use the final network snapshot")
	}
	refresh := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:8878"+response.Header().Get("Location"), nil)
	refresh.RemoteAddr = "127.0.0.1:50100"
	page := httptest.NewRecorder()
	gateway.ServeHTTP(page, refresh)
	if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), "data:image/png;base64,") || !strings.Contains(page.Body.String(), `network-address=192.168.1.20">192.168.1.20`) {
		t.Fatal("rotated page lost the correct address or QR")
	}
}
