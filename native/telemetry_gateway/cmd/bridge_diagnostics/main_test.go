package main

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"bomana/native/telemetry_gateway/internal/extui"
)

var complete = extui.Health{extui.Ready, extui.Ready, extui.Ready, extui.Ready}
var fullGame = []extui.Source{{Port: "9222", Verified: true, Health: complete}}

func validPort() bridgePortCheck {
	return bridgePortCheck{
		Port:         8878,
		TCPReachable: true,
		Capabilities: httpCheck{Status: http.StatusOK},
		Identity: capabilities{
			SchemaVersion:  1,
			BridgeProtocol: 1,
			CacheProtocol:  4,
			BridgeVersion:  "1.5.9",
			Input:          "official-8111-only",
		},
		Preflight: preflightCheck{
			Status:              http.StatusNoContent,
			AllowOrigin:         officialOrigin,
			AllowMethods:        "GET, OPTIONS",
			AllowPrivateNetwork: "true",
		},
		Relay: complete, SourcePort: "9222",
	}
}

func partialPort(port string) bridgePortCheck {
	p := validPort()
	p.SourcePort = port
	p.Relay[extui.Objects] = extui.NoPlayer
	return p
}

func TestDiagnoseSeparatesBridgeBrowserAndExtUIFailures(t *testing.T) {
	tests := []struct {
		name     string
		snapshot diagnosticSnapshot
		want     string
	}{
		{name: "no listener", snapshot: diagnosticSnapshot{}, want: "BRIDGE_NOT_LISTENING"},
		{name: "wrong protocol", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{{Port: 8878, TCPReachable: true}}}, want: "BRIDGE_PROTOCOL_MISMATCH"},
		{name: "bad preflight", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{func() bridgePortCheck { value := validPort(); value.Preflight.AllowOrigin = ""; return value }()}}, want: "BRIDGE_BROWSER_PREFLIGHT_FAILED"},
		{name: "game unavailable", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{validPort()}}, want: "GAME_8111_UNAVAILABLE"},
		{name: "partial", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{partialPort("8111")}, Sources: []extui.Source{{Verified: true, Health: extui.Health{extui.Partial, extui.Inactive, extui.Inactive, extui.Empty}}}}, want: "GAME_EXTUI_PARTIAL"},
		{name: "hangar", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{partialPort("8111")}, Sources: []extui.Source{{Verified: true, Health: extui.Health{extui.Inactive, extui.Inactive, extui.Inactive, extui.Empty}}}}, want: "GAME_EXTUI_IDLE"},
		{name: "wrong source", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{partialPort("8111")}, Sources: fullGame}, want: "BRIDGE_SOURCE_MISMATCH"},
		{name: "relay failed", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{partialPort("9222")}, Sources: fullGame}, want: "BRIDGE_8111_RELAY_FAILED"},
		{name: "healthy", snapshot: diagnosticSnapshot{Ports: []bridgePortCheck{validPort()}, Sources: fullGame}, want: "LOCAL_CHAIN_OK"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := diagnose(test.snapshot).Code; got != test.want {
				t.Fatalf("diagnose code = %q, want %q", got, test.want)
			}
		})
	}
}

func TestReportExcludesRaw8111ValuesAndSecrets(t *testing.T) {
	snapshot := diagnosticSnapshot{
		CapturedAt: time.Date(2026, 8, 29, 0, 0, 0, 0, time.UTC),
		Ports:      []bridgePortCheck{validPort()},
		Sources:    fullGame,
	}
	report := formatReport(snapshot, diagnose(snapshot))
	for _, forbidden := range []string{"pairing", "Authorization", "3000.0", "chat"} {
		if strings.Contains(report, forbidden) {
			t.Fatalf("report leaked forbidden value %q", forbidden)
		}
	}
	for _, expected := range []string{"LOCAL_CHAIN_OK", "game_extui_port=9222", "map-objects=正常", "转发来源=9222", "隐私说明"} {
		if !strings.Contains(report, expected) {
			t.Fatalf("report missing %q", expected)
		}
	}
}
