package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

type resourceTransport func(*http.Request) (*http.Response, error)

func (f resourceTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestEnhancedResourceRelayUsesOnlyMatchingClaimedTemporaryLease(t *testing.T) {
	base, _ := url.Parse("http://127.0.0.1:8111")
	gateway := newRelay(base, testOrigin)
	now := time.Now()
	gateway.mobile.session = &mobilePairingSession{edition: mobileEditionEnhanced, id: "abcdefghijklmnop", token: strings.Repeat("p", 43), mobileLease: "temporary-mobile-lease", mobileLeaseExpiry: now.Add(time.Hour), expiresAt: now.Add(time.Hour), prepared: true, claimed: true}
	requests := 0
	gateway.mobilePageClient = &http.Client{Transport: resourceTransport(func(r *http.Request) (*http.Response, error) {
		requests++
		if r.URL.Scheme != "https" || r.URL.Host != "bomana.ruikang.wang" {
			t.Fatal("unexpected resource destination")
		}
		if strings.Contains(r.URL.Path, "/enhanced-assets/") {
			if r.Header.Get("Authorization") != "Bearer temporary-mobile-lease" || r.Header.Get("X-Bomana-Pairing-Id") != "abcdefghijklmnop" {
				t.Fatal("missing scoped mobile lease")
			}
		} else if r.Header.Get("Authorization") != "" {
			t.Fatal("lease leaked to public resource")
		}
		if r.Header.Get("Cookie") != "" {
			t.Fatal("LAN cookie forwarded upstream")
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/javascript"}}, Body: io.NopCloser(strings.NewReader("export const fixture = true"))}, nil
	})}
	perform := func(path, token string) *httptest.ResponseRecorder {
		request := httptest.NewRequest("GET", path, nil)
		if token != "" {
			request.AddCookie(&http.Cookie{Name: "bomana-mobile-resource", Value: token})
		}
		response := httptest.NewRecorder()
		gateway.serveMobileAppAsset(response, request)
		return response
	}
	if got := perform("/mobile/Enhanced/enhanced-assets/main-test.js", ""); got.Code != 401 || requests != 0 {
		t.Fatal("anonymous private resource was fetched")
	}
	if got := perform("/mobile/Enhanced/enhanced-assets/main-test.js", strings.Repeat("p", 43)); got.Code != 200 || got.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("authorized private resource failed")
	}
	if got := perform("/mobile/Enhanced/assets/bootstrap-test.js", strings.Repeat("p", 43)); got.Code != 200 {
		t.Fatal("public bootstrap failed")
	}
	gateway.mobile.session.claimed = false
	if got := perform("/mobile/Enhanced/enhanced-assets/main-test.js", strings.Repeat("p", 43)); got.Code != 401 {
		t.Fatal("unclaimed pairing was accepted")
	}
	gateway.mobile.session.claimed = true
	gateway.mobile.session.mobileLeaseExpiry = now.Add(-time.Second)
	if got := perform("/mobile/Enhanced/enhanced-assets/main-test.js", strings.Repeat("p", 43)); got.Code != 401 {
		t.Fatal("expired lease was accepted")
	}
}

func TestEnhancedResourceRelayDoesNotFollowCredentialRedirect(t *testing.T) {
	base, _ := url.Parse("http://127.0.0.1:8111")
	gateway := newRelay(base, testOrigin)
	now := time.Now()
	gateway.mobile.session = &mobilePairingSession{edition: mobileEditionEnhanced, id: "abcdefghijklmnop", token: strings.Repeat("p", 43), mobileLease: "temporary-mobile-lease", mobileLeaseExpiry: now.Add(time.Hour), expiresAt: now.Add(time.Hour), prepared: true, claimed: true}
	calls := 0
	gateway.mobilePageClient = &http.Client{Transport: resourceTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		return &http.Response{StatusCode: 302, Header: http.Header{"Location": {"https://other.example/stolen"}}, Body: io.NopCloser(strings.NewReader("")), Request: r}, nil
	})}
	request := httptest.NewRequest("GET", "/mobile/Enhanced/enhanced-assets/main-test.js", nil)
	request.AddCookie(&http.Cookie{Name: "bomana-mobile-resource", Value: strings.Repeat("p", 43)})
	response := httptest.NewRecorder()
	gateway.serveMobileAppAsset(response, request)
	if calls != 1 || response.Code != 502 {
		t.Fatalf("redirect followed: calls=%d status=%d", calls, response.Code)
	}
}
