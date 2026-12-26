package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"
)

func TestRelayTransportIdleBudgetDoesNotLimitActiveRequests(t *testing.T) {
	upstream, _ := url.Parse("http://127.0.0.1:8111")
	gateway := newRelay(upstream, testOrigin)
	t.Cleanup(func() { _ = gateway.mobile.Close() })
	transport := gateway.client.Transport.(*http.Transport)
	t.Cleanup(transport.CloseIdleConnections)
	defaults := http.DefaultTransport.(*http.Transport)
	if transport.MaxIdleConns != 4 || transport.MaxIdleConnsPerHost != 4 {
		t.Fatalf("idle budget = %d global / %d per host, want 4 / 4", transport.MaxIdleConns, transport.MaxIdleConnsPerHost)
	}
	if transport == defaults || defaults.MaxIdleConns != 100 || defaults.MaxIdleConnsPerHost != 0 {
		t.Fatal("relay must configure its own clone, not the process default transport")
	}
	if transport.DisableKeepAlives || transport.MaxConnsPerHost != 0 || transport.Proxy != nil {
		t.Fatal("keepalive, active concurrency or direct loopback routing changed")
	}
	if transport.IdleConnTimeout != defaults.IdleConnTimeout || gateway.client.Timeout != 1250*time.Millisecond {
		t.Fatal("idle expiry or request deadline changed")
	}
}

func TestRelayTransportReusesThreeConcurrentReads(t *testing.T) {
	arrived := make(chan struct{}, 3)
	release := make(chan struct{}, 3)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		arrived <- struct{}{}
		select {
		case <-release:
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"valid":true}`)
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(server.Close)
	gateway, dials := measuredRelayTransport(t, server.URL)
	paths := []string{"/api/v1/8111/state", "/api/v1/8111/indicators", "/api/v1/8111/map-objects"}
	for batch := 0; batch < 5; batch++ {
		completed := make(chan error, len(paths))
		for _, path := range paths {
			go func() {
				body, _, _, err := gateway.fetchExtUI(context.Background(), fixedRoutes[path])
				if err == nil && string(body) != `{"valid":true}` {
					err = fmt.Errorf("unexpected body: %q", body)
				}
				completed <- err
			}()
		}
		for range paths {
			select {
			case <-arrived:
			case <-time.After(3 * time.Second):
				t.Fatal("three reads could not reach the upstream concurrently")
			}
		}
		for range paths {
			release <- struct{}{}
		}
		for range paths {
			if err := <-completed; err != nil {
				t.Fatal(err)
			}
		}
	}
	if got := dials.Load(); got != 3 {
		t.Fatalf("five batches of three reads dialed %d connections, want 3 reused connections", got)
	}
}

func TestRelayTransportCancellationReachesUpstream(t *testing.T) {
	entered := make(chan struct{})
	canceled := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/state" {
			close(entered)
			<-r.Context().Done()
			close(canceled)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"valid":true}`)
	}))
	t.Cleanup(server.Close)
	gateway, _ := measuredRelayTransport(t, server.URL)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	completed := make(chan error, 1)
	go func() {
		_, _, _, err := gateway.fetchExtUI(ctx, fixedRoutes["/api/v1/8111/state"])
		completed <- err
	}()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("upstream request did not start")
	}
	cancel()
	select {
	case err := <-completed:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("canceled read returned %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("canceled read did not stop")
	}
	select {
	case <-canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("request cancellation did not reach the upstream connection")
	}
	if _, _, _, err := gateway.fetchExtUI(context.Background(), fixedRoutes["/api/v1/8111/indicators"]); err != nil {
		t.Fatalf("next request after cancellation failed: %v", err)
	}
}

func TestRelayTransportCloseIdleDoesNotAbortActiveRead(t *testing.T) {
	entered := make(chan struct{})
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/state" {
			close(entered)
			select {
			case <-release:
			case <-r.Context().Done():
				return
			}
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"valid":true}`)
	}))
	t.Cleanup(server.Close)
	gateway, dials := measuredRelayTransport(t, server.URL)
	transport := gateway.client.Transport.(*http.Transport)
	for round := 0; round < 2; round++ {
		if _, _, _, err := gateway.fetchExtUI(context.Background(), fixedRoutes["/api/v1/8111/indicators"]); err != nil {
			t.Fatal(err)
		}
		if got := dials.Load(); got != int32(round+1) {
			t.Fatalf("round %d dial count = %d", round, got)
		}
		if round == 0 {
			transport.CloseIdleConnections()
		}
	}
	completed := make(chan error, 1)
	go func() {
		_, _, _, err := gateway.fetchExtUI(context.Background(), fixedRoutes["/api/v1/8111/state"])
		completed <- err
	}()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("active request did not start")
	}
	transport.CloseIdleConnections()
	close(release)
	if err := <-completed; err != nil {
		t.Fatalf("closing idle connections aborted the active read: %v", err)
	}
}

func TestRelayTransportRedialsAfterUpstreamClosesConnection(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"valid":true}`)
	}))
	t.Cleanup(server.Close)
	gateway, dials := measuredRelayTransport(t, server.URL)
	for round := 0; round < 2; round++ {
		if _, _, _, err := gateway.fetchExtUI(context.Background(), fixedRoutes["/api/v1/8111/indicators"]); err != nil {
			t.Fatalf("read %d failed: %v", round, err)
		}
		if round == 0 {
			server.CloseClientConnections()
		}
	}
	if got := dials.Load(); got != 2 {
		t.Fatalf("closed upstream connection was not replaced: dial count %d", got)
	}
}

func measuredRelayTransport(t *testing.T, upstreamURL string) (*relay, *atomic.Int32) {
	t.Helper()
	upstream, err := url.Parse(upstreamURL)
	if err != nil {
		t.Fatal(err)
	}
	gateway := newRelay(upstream, testOrigin)
	t.Cleanup(func() { _ = gateway.mobile.Close() })
	transport := gateway.client.Transport.(*http.Transport)
	t.Cleanup(transport.CloseIdleConnections)
	var dials atomic.Int32
	dial := transport.DialContext
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		dials.Add(1)
		return dial(ctx, network, address)
	}
	return gateway, &dials
}
