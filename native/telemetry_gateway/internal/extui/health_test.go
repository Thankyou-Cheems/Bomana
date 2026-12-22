package extui

import (
	"context"
	"net/url"
	"testing"
	"time"
)

func TestHealthRejectsIncompleteFlight(t *testing.T) {
	for _, test := range []struct {
		ch   Channel
		data string
		want Signal
	}{
		{Flight, `{"valid":true,"IAS, km/h":430}`, Partial},
		{Flight, `{"valid":true,"IAS, km/h":0,"H, m":0}`, Ready},
		{Flight, `{"valid":true,"IAS, km/h":0,"H, m":null}`, Partial},
		{MapInfo, `{"valid":null}`, Invalid},
		{MapInfo, `{"valid":false}`, Inactive},
		{Objects, `[]`, Empty},
		{Objects, `[{"icon":"Player","x":0}]`, NoPlayer},
		{Objects, `{"objects":[{"icon":"Player","x":0,"y":0}]}`, Ready},
		{Objects, `null`, Invalid},
	} {
		if got := Assess(test.ch, []byte(test.data)); got != test.want {
			t.Errorf("%s = %s, want %s", test.data, got, test.want)
		}
	}
}

func TestActiveSourceRecovery(t *testing.T) {
	for _, scenario := range []string{"cold", "persistent", "short", "recovered during review", "no healthy alternative", "closed during review"} {
		t.Run(scenario, func(t *testing.T) {
			now := time.Unix(100, 0)
			partial := scenario == "cold"
			entered := make(chan struct{})
			read := func(ctx context.Context, u *url.URL, limit int64) ([]byte, string, error) {
				if u.Port() == "9222" && u.Path == "/map_info.json" && scenario == "closed during review" {
					close(entered)
					<-ctx.Done()
					return nil, "", ctx.Err()
				}
				weak := (u.Port() == "8111" && partial) || (u.Port() != "8111" && scenario == "no healthy alternative")
				data := ""
				switch u.Path {
				case "/icons.ttf":
					return testSFNT(), "font/ttf", nil
				case "/map_info.json":
					data = `{"valid":true,"hud_type":1,"map_min":[0,0],"map_max":[30,30],"grid_steps":[5,5]}`
				case "/indicators":
					data = `{"valid":true,"army":"air"}`
				case "/state":
					data = `{"valid":true,"IAS, km/h":10,"H, m":100}`
				case "/map_obj.json":
					data = `[{"icon":"Player","x":0.1,"y":0.2}]`
				}
				if weak {
					data = `{"valid":false}`
					if u.Path == "/state" {
						data = `{"valid":true,"IAS, km/h":10}`
					}
					if u.Path == "/map_obj.json" {
						data = "[]"
					}
				}
				return []byte(data), "application/json", nil
			}
			r, err := NewResolver(Options{PreferActive: true, Candidates: DefaultCandidates(), Read: read, Now: func() time.Time { return now }})
			if err != nil {
				t.Fatal(err)
			}
			defer r.Close()
			old, err := r.Resolve(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if scenario == "cold" {
				if old.Port() != "9222" {
					t.Fatal(old.Port())
				}
				return
			}
			if old.Port() != "8111" {
				t.Fatal(old.Port())
			}
			bad := []byte(`{"valid":true,"IAS, km/h":10}`)
			r.Observe(old, "/state", bad)
			now = now.Add(time.Second)
			if scenario == "short" {
				r.Observe(old, "/state", []byte(`{"valid":true,"IAS, km/h":0,"H, m":0}`))
			}
			if r.review != nil {
				t.Fatal("premature review")
			}
			now = now.Add(3 * time.Second)
			partial = scenario != "recovered during review"
			r.Observe(old, "/indicators", []byte(`{"valid":true,"army":"air"}`))
			if scenario == "closed during review" {
				select {
				case <-entered:
				case <-time.After(time.Second):
					t.Fatal("no review")
				}
				r.Close()
				if _, err := r.Resolve(context.Background()); err != ErrClosed {
					t.Fatal(err)
				}
				return
			}
			r.mu.Lock()
			task := r.review
			r.mu.Unlock()
			if task != nil {
				<-task.done
			}
			current, err := r.Resolve(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			if scenario == "persistent" {
				if current.Port() != "9222" || current.Generation() == old.Generation() || r.Invalidate(old) {
					t.Fatal("failed to replace stale generation")
				}
			} else if current.Generation() != old.Generation() {
				t.Fatal("unexpected switch")
			}
		})
	}
}
