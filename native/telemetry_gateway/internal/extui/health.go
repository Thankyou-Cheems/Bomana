package extui

import (
	"bytes"
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"time"
)

type Channel int

const (
	Flight Channel = iota
	Instruments
	MapInfo
	Objects
	channelCount
)

var paths = [channelCount]string{"/state", "/indicators", "/map_info.json", "/map_obj.json"}

type Signal string

const (
	Ready       Signal = "ready"
	Inactive    Signal = "inactive"
	Partial     Signal = "partial"
	Empty       Signal = "empty"
	NoPlayer    Signal = "no-player"
	Invalid     Signal = "invalid"
	Unavailable Signal = "unavailable"
)

type Health [channelCount]Signal
type Source struct {
	Port     string
	Verified bool
	Health   Health
}

func (h Health) Complete() bool {
	for _, s := range h {
		if s != Ready {
			return false
		}
	}
	return true
}

func (h Health) rank() int {
	score := 0
	for channel, s := range h {
		if s == Ready {
			score += [channelCount]int{2, 2, 4, 6}[channel]
		}
		if s == Partial || s == NoPlayer {
			score++
		}
	}
	return score
}

func Assess(channel Channel, body []byte) Signal {
	if channel == Objects {
		return assessObjects(body)
	}
	var obj map[string]json.RawMessage
	if json.Unmarshal(body, &obj) != nil {
		return Invalid
	}
	switch string(obj["valid"]) {
	case "false":
		return Inactive
	case "true":
	default:
		return Invalid
	}
	switch channel {
	case Flight:
		if !(number(obj["IAS, km/h"]) || number(obj["TAS, km/h"])) || !number(obj["H, m"]) {
			return Partial
		}
	case MapInfo:
		if !validMapInfo(obj) {
			return Invalid
		}
	case Instruments:
		var army string
		if json.Unmarshal(obj["army"], &army) != nil || strings.TrimSpace(army) == "" {
			return Invalid
		}
	default:
		return Invalid
	}
	return Ready
}

func number(raw json.RawMessage) bool {
	var value *float64
	return json.Unmarshal(raw, &value) == nil && value != nil
}

func assessObjects(body []byte) Signal {
	body = bytes.TrimSpace(body)
	if len(body) > 0 && body[0] == '{' {
		var wrapper map[string]json.RawMessage
		if json.Unmarshal(body, &wrapper) != nil {
			return Invalid
		}
		for _, key := range []string{"objects", "map_objects", "items", "data"} {
			if value, ok := wrapper[key]; ok {
				body = value
				break
			}
		}
	}
	var objects []struct {
		Type, Icon string
		X, Y       *float64
	}
	if json.Unmarshal(body, &objects) != nil || objects == nil {
		return Invalid
	}
	if len(objects) == 0 {
		return Empty
	}
	for _, o := range objects {
		if strings.EqualFold(o.Icon, "Player") || strings.EqualFold(o.Type, "player") {
			if o.X != nil && o.Y != nil {
				return Ready
			}
		}
	}
	return NoPlayer
}

func (r *Resolver) sample(ctx context.Context, candidate *url.URL, channel Channel) Signal {
	endpoint := *candidate
	endpoint.Path = paths[channel]
	limit := int64(2 << 20)
	if channel == Instruments || channel == MapInfo {
		limit = maxProbeJSONBytes
	}
	body, kind, err := r.read(ctx, &endpoint, limit)
	if err != nil {
		return Unavailable
	}
	if int64(len(body)) > limit || !contentTypeIs(kind, "application/json") {
		return Invalid
	}
	return Assess(channel, body)
}

func (r *Resolver) inspect(ctx context.Context, candidate *url.URL, full bool) Source {
	s := Source{Port: candidate.Port()}
	for _, ch := range []Channel{MapInfo, Instruments} {
		if ctx.Err() != nil {
			return s
		}
		signal := r.sample(ctx, candidate, ch)
		s.Health[ch] = signal
		if signal != Ready && signal != Inactive {
			return s
		}
	}
	if ctx.Err() != nil || r.verifyFont(ctx, candidate) != nil || ctx.Err() != nil {
		return s
	}
	s.Verified = true
	if full {
		for _, ch := range []Channel{Flight, Objects} {
			if ctx.Err() != nil {
				break
			}
			s.Health[ch] = r.sample(ctx, candidate, ch)
		}
	}
	return s
}

func (r *Resolver) Inspect(ctx context.Context) []Source {
	var sources []Source
	for _, candidate := range r.candidates {
		sources = append(sources, r.inspect(ctx, candidate, true))
	}
	return sources
}

type monitor struct {
	sampled    [channelCount]time.Time
	weakSince  [channelCount]time.Time
	nextReview time.Time
}

func (r *Resolver) Observe(selected *Selection, path string, body []byte) {
	if !r.preferActive || selected == nil {
		return
	}
	for ch, p := range paths {
		if path == p {
			r.observe(selected, Channel(ch), body)
			return
		}
	}
}

func (r *Resolver) current(selected *Selection) bool {
	return r.selected != nil && r.selected.generation == selected.generation && r.selected.Host == selected.Host
}

func (r *Resolver) observe(selected *Selection, ch Channel, body []byte) {
	r.mu.Lock()
	now := r.now()
	if !r.current(selected) || now.Before(r.monitor.sampled[ch].Add(500*time.Millisecond)) {
		r.mu.Unlock()
		return
	}
	r.monitor.sampled[ch] = now
	r.mu.Unlock()

	signal := Assess(ch, body)
	r.mu.Lock()
	defer r.mu.Unlock()
	m := &r.monitor
	if !r.current(selected) || m.sampled[ch] != now {
		return
	}
	if signal == Ready {
		m.weakSince[ch] = time.Time{}
	} else if m.weakSince[ch].IsZero() {
		m.weakSince[ch] = now
	}
	if r.review != nil || now.Before(m.nextReview) {
		return
	}
	for index, since := range m.weakSince {
		if since.IsZero() || now.Sub(since) < 3*time.Second {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), r.discoveryTimeout)
		task := &discovery{done: make(chan struct{}), cancel: cancel}
		r.review = task
		go r.recheck(ctx, task, *selected, Channel(index), since)
		return
	}
}

func (r *Resolver) recheck(ctx context.Context, task *discovery, old Selection, weak Channel, since time.Time) {
	defer task.cancel()
	var replacement *url.URL
	for _, candidate := range r.candidates {
		if ctx.Err() != nil {
			break
		}
		if candidate.Host == old.Host {
			continue
		}
		if source := r.inspect(ctx, candidate, true); source.Verified && source.Health.Complete() {
			replacement = candidate
			break
		}
	}
	// Re-read the weak route last. A loading screen can end during discovery.
	var confirmed Signal
	if replacement != nil && ctx.Err() == nil {
		confirmed = r.sample(ctx, &old.URL, weak)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	r.review = nil
	defer close(task.done)
	if !r.current(&old) {
		return
	}
	r.monitor.nextReview = r.now().Add(10 * time.Second)
	if replacement == nil || ctx.Err() != nil || r.monitor.weakSince[weak] != since {
		return
	}
	if confirmed == Ready {
		r.monitor.weakSince[weak] = time.Time{}
		return
	}
	r.selectSource(replacement)
}

func (r *Resolver) selectSource(candidate *url.URL) {
	r.generation++
	r.selected = &Selection{URL: *candidate, generation: r.generation}
	r.monitor = monitor{}
	r.nextProbe = time.Time{}
	r.lastError = nil
}
