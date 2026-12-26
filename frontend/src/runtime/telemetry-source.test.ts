import { afterEach, describe, expect, it, vi } from "vitest";
import { TelemetrySource } from "./telemetry-source";
import { clearBridgeDiscoveryForTest } from "./bridge-discovery";

afterEach(clearBridgeDiscoveryForTest);

describe("TelemetrySource", () => {
  it("drops a mixed frame and reloads map metadata immediately after Bridge failover", async () => {
    let generation = 1;
    const fetcher: typeof fetch = async input => {
      const path = String(input);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      const headers = { "X-Bomana-ExtUI-Generation": String(generation) };
      if (path.endsWith("map-info")) return Response.json({ valid: true, map_min: [0, 0], map_max: [100, generation * 100] }, { headers });
      if (generation === 2 && path.endsWith("state")) return new Response(null, { status: 502 });
      return Response.json(path.endsWith("map-objects") ? [] : { valid: true }, { headers });
    };
    const source = new TelemetrySource("", fetcher, () => 1000, { includeGameChat: false });
    await source.readFrame();
    expect((await source.readFrame()).mapInfo?.map_max).toEqual([100, 100]);
    generation++;
    expect((await source.readFrame()).mapInfo).toBeNull();
    await source.readFrame();
    const frame = await source.readFrame();
    expect(frame.mapInfo?.map_max).toEqual([100, 200]);
    expect(frame.state).toBeNull();
  });

  it("clears future cached map provenance on rollback while dynamic reads recover before metadata", async () => {
    let now = 60_000, maps = 0;
    let reply!: (response: Response) => void;
    const fetcher: typeof fetch = async input => {
      const path = String(input);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      if (path.endsWith("map-info")) {
        if (++maps === 1) return Response.json({ valid: true, map_min: [0, 0], map_max: [100, 100] });
        return new Promise<Response>(resolve => { reply = resolve; });
      }
      return Response.json(path.endsWith("map-objects") ? [] : { valid: true });
    };
    const source = new TelemetrySource("", fetcher, () => now, { includeGameChat: false });
    try {
      await source.readFrame();
      expect((await source.readFrame()).mapInfoSampledAtMs).toBe(60_000);
      now = 1_000;
      const dynamic = await source.readFrame();
      expect(dynamic.availability.state).toBe(true);
      expect(dynamic.mapInfo).toBeNull();
      expect(dynamic.mapInfoSampledAtMs).toBeNull();
      expect(maps).toBe(2);
      now = 1_100;
      reply(Response.json({ valid: true, map_min: [0, 0], map_max: [200, 200] }));
      await source.readFrame();
      const fresh = await source.readFrame();
      expect(fresh.mapInfo?.map_max).toEqual([200, 200]);
      expect(fresh.mapInfoSampledAtMs).toBe(1_000);
    } finally { source.cancelPending(); }
  });
  it("retains map observation time through failed and invalid refreshes", async () => {
    let now = -20_000, maps = 0;
    const fetcher: typeof fetch = async input => {
      const path = String(input);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      if (path.endsWith("map-info")) {
        maps++;
        if (maps === 2) throw new Error("synthetic failed map read");
        if (maps === 3) return Response.json({ valid: false });
        return Response.json({ valid: true, map_min: [0, 0], map_max: maps === 1 ? [100, 100] : [200, 200] });
      }
      return Response.json(path.endsWith("map-objects") ? [] : { valid: true });
    };
    const source = new TelemetrySource("", fetcher, () => now, { includeGameChat: false });
    const settled = async () => { await source.readFrame(); return source.readFrame(); };
    try {
      expect((await settled()).mapInfoSampledAtMs).toBe(-20_000);
      for (now of [10_000, 40_000]) {
        const frame = await settled();
        expect(frame.mapInfo?.map_max).toEqual([100, 100]);
        expect(frame.mapInfoSampledAtMs).toBe(-20_000);
      }
      now = 70_000;
      const fresh = await settled();
      expect(fresh.mapInfo?.map_max).toEqual([200, 200]);
      expect(fresh.mapInfoSampledAtMs).toBe(70_000);
      expect(maps).toBe(4);
    } finally { source.cancelPending(); }
  });

  it("rejects canceled late map responses without clearing a newer pending read", async () => {
    let now = 0, maps = 0;
    let oldReply!: (response: Response) => void, newReply!: (response: Response) => void;
    const info = (size: number) => Response.json({ valid: true, map_min: [0, 0], map_max: [size, size] });
    const fetcher: typeof fetch = async input => {
      const path = String(input);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      if (path.endsWith("map-info")) {
        maps++;
        if (maps === 1) return new Promise<Response>(resolve => { oldReply = resolve; });
        if (maps === 2) return info(200);
        return new Promise<Response>(resolve => { newReply = resolve; });
      }
      return Response.json(path.endsWith("map-objects") ? [] : { valid: true });
    };
    const source = new TelemetrySource("", fetcher, () => now, { includeGameChat: false });
    try {
      await source.readFrame();
      source.cancelPending();
      now = 1_000;
      await source.readFrame(); await source.readFrame();
      now = 31_000;
      await source.readFrame();
      oldReply(info(100));
      await source.readFrame();
      const latest = await source.readFrame();
      expect(latest.mapInfo?.map_max).toEqual([200, 200]);
      expect(latest.mapInfoSampledAtMs).toBe(1_000);
      expect(maps).toBe(3);
      newReply(info(300));
      await source.readFrame();
      expect((await source.readFrame()).mapInfoSampledAtMs).toBe(31_000);
    } finally { source.cancelPending(); }
  });
  it("preserves an incompatible Bridge diagnosis for the direct App entry", async () => {
    const fetcher: typeof fetch = async () => Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 3,
      input: "official-8111-only", write_commands: false, bridge_version: "old-test" });
    await expect(new TelemetrySource("", fetcher).readFrame()).rejects.toThrow(/old-test.*不兼容/);
  });

  it("cancels old auxiliary results after a completed flight frame when the connection restarts", async () => {
    const replies: Array<() => void> = [];
    const auxiliarySignals: AbortSignal[] = [];
    let restarted = false;
    const fetcher: typeof fetch = async (input, init) => {
      const path = String(input);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      if (path.endsWith("map-info") || path.endsWith("gamechat")) {
        if (restarted) return Response.json(path.endsWith("gamechat") ? [] : { valid: true, map_min: [0, 0], map_max: [100, 100] });
        auxiliarySignals.push(init!.signal!);
        return new Promise(resolve => replies.push(() => resolve(Response.json(path.endsWith("gamechat") ? [{ message: "old" }] : { valid: true, map_min: [0, 0], map_max: [10, 10] }))));
      }
      return Response.json(path.endsWith("map-objects") ? [] : { valid: true });
    };
    const source = new TelemetrySource("", fetcher);
    await source.readFrame();
    source.cancelPending();
    expect(auxiliarySignals.every(signal => signal.aborted)).toBe(true);
    restarted = true;
    replies.forEach(reply => reply());
    await source.readFrame();
    await source.readFrame();
    const fresh = await source.readFrame();
    expect(fresh.mapInfo?.map_max).toEqual([100, 100]);
    expect(fresh.gameChat).toEqual([]);
    source.cancelPending();
  });

  it("publishes flight frames without waiting for chat or map metadata and coalesces auxiliary reads", async () => {
    const requests: string[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      requests.push(path);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      if (path.endsWith("gamechat") || path.endsWith("map-info")) return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason), { once: true }));
      return Response.json(path.endsWith("map-objects") ? [] : { valid: true });
    };
    const controller = new AbortController();
    const source = new TelemetrySource("", fetcher);
    try {
      const frame = await source.readFrame(controller.signal);
      expect(frame.availability.state).toBe(true);
      expect(frame.gameChat).toBeNull();
      await source.readFrame(controller.signal);
      expect(requests.filter(path => path.endsWith("gamechat"))).toHaveLength(1);
      expect(requests.filter(path => path.endsWith("map-info"))).toHaveLength(1);
    } finally { controller.abort(); source.cancelPending(); }
  }, 500);

  it("bounds a stalled response body so holdover can expire", async () => {
    vi.useFakeTimers();
    let stalled = false;
    const signals: AbortSignal[] = [];
    const fetcher: typeof fetch = async (input, init) => {
      const path = String(input);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      if (stalled) {
        signals.push(init!.signal!);
        return new Response(new ReadableStream({ start() {} }));
      }
      return Response.json(path.endsWith("map-objects") ? [] : { valid: true });
    };
    const source = new TelemetrySource("", fetcher);
    try {
      await source.readFrame();
      stalled = true;
      await vi.advanceTimersByTimeAsync(3_001);
      const pending = source.readFrame();
      await vi.advanceTimersByTimeAsync(1_501);
      expect((await pending).state).toBeNull();
      expect(signals.every(signal => signal.aborted)).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("reads only the fixed loopback 8111 state relay route", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => String(input).endsWith("/api/v1/capabilities")
      ? new Response(JSON.stringify({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false }))
      : new Response(JSON.stringify({ "H, m": 3000, "TAS, km/h": 900, "Vy, m/s": 0 }), { status: 200 }));
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation);
    await expect(source.readState()).resolves.toMatchObject({ altitudeM: 3000, horizontalSpeedMps: 250 });
    expect(String(fetchImplementation.mock.calls[1]?.[0])).toBe("http://127.0.0.1:8878/api/v1/8111/state");
  });

  it("timestamps a live frame at the indicators request midpoint", async () => {
    let nowMs = 1_000;
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith("/api/v1/capabilities")) {
        return new Response(JSON.stringify({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false }));
      }
      if (path.endsWith("/api/v1/8111/indicators")) nowMs = 1_060;
      if (path.endsWith("/api/v1/8111/map-objects")) return Response.json([]);
      return new Response(JSON.stringify({ valid: true, map_min: [0, 0], map_max: [10, 10] }), { status: 200 });
    });
    const source = new TelemetrySource(
      "http://127.0.0.1:8878/",
      fetchImplementation,
      () => nowMs,
    );

    await expect(source.readFrame()).resolves.toMatchObject({
      sampledAtMs: 1_030,
      receivedAtMs: 1_060,
      indicatorsSampledAtMs: 1_030,
      stateSampledAtMs: 1_030,
      mapObjectsSampledAtMs: 1_030,
    });
  });

  it("keeps later map sample times bounded by the completed frame receipt", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const fetchImplementation = vi.fn<typeof fetch>(async input => {
      const path = String(input);
      if (path.endsWith("/api/v1/capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      const delay = path.endsWith("/indicators") ? 20 : path.endsWith("/state") ? 40 : path.endsWith("/map-objects") ? 60 : 0;
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return Response.json(path.endsWith("/map-objects") ? [] : { valid: true, map_min: [0, 0], map_max: [10, 10] });
    });
    try {
      const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation);
      const pending = source.readFrame();
      await vi.advanceTimersByTimeAsync(60);
      const frame = await pending;
      expect(frame).toMatchObject({ sampledAtMs: 1010, indicatorsSampledAtMs: 1010,
        stateSampledAtMs: 1020, mapObjectsSampledAtMs: 1030, receivedAtMs: 1060 });
    } finally { vi.useRealTimers(); }
  });

  it("rejects non-loopback telemetry origins", () => {
    expect(() => new TelemetrySource("https://example.test/")).toThrow(/loopback/);
  });

  it("does not request gamechat for public editions", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith("/api/v1/capabilities")) {
        return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      }
      if (path.endsWith("/api/v1/8111/map-objects")) return Response.json([]);
      return Response.json({ valid: true, map_min: [0, 0], map_max: [10, 10] });
    });
    const source = new TelemetrySource(
      "http://127.0.0.1:8878/",
      fetchImplementation,
      Date.now,
      { includeGameChat: false },
    );
    const snapshot = await source.readFrame();
    expect(snapshot.gameChat).toBeNull();
    expect(snapshot.availability.gameChat).toBe(false);
    expect(fetchImplementation.mock.calls.some(([input]) => String(input).endsWith("/api/v1/8111/gamechat"))).toBe(false);
  });

  it("invokes a browser-native fetch implementation with the global receiver", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(function (this: unknown, input: RequestInfo | URL) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      if (String(input).endsWith("/api/v1/capabilities")) return Promise.resolve(new Response(JSON.stringify({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false })));
      if (String(input).endsWith("/api/v1/8111/map-objects")) return Promise.resolve(Response.json([]));
      return Promise.resolve(new Response(JSON.stringify({
        valid: true,
        map_min: [0, 0],
        map_max: [10, 10],
      }), { status: 200 }));
    });
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation);

    await expect(source.readFrame()).resolves.toMatchObject({
      bridgeReachable: true,
      availability: { indicators: true, state: true, mapObjects: true, mapInfo: true },
    });
    expect(fetchImplementation).toHaveBeenCalledTimes(6);
    await expect(source.readFrame()).resolves.toMatchObject({ bridgeReachable: true });
    expect(fetchImplementation).toHaveBeenCalledTimes(9);
    expect(fetchImplementation.mock.calls.filter(([input]) => String(input).endsWith("/api/v1/8111/map-info"))).toHaveLength(1);
  });

  it("does not treat an unrecognized empty object as a valid complete map frame", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => String(input).endsWith("/api/v1/capabilities")
      ? Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false })
      : String(input).endsWith("/api/v1/8111/map-objects")
        ? Response.json({})
        : new Response("unavailable", { status: 503 }));
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation);

    await expect(source.readFrame()).resolves.toMatchObject({
      availability: { mapObjects: false },
      mapObjects: null,
    });
  });

  it("keeps live state with a zero-byte initial map response and recovers on the next official frame", async () => {
    // Captured in foreground SB on 2026-10-08: state/map-info valid,
    // indicators invalid, and map-objects HTTP 200 with no response body.
    let restored = false;
    const objects = [{ type: "aircraft", icon: "Player", x: 0.5, y: 0.5, dx: 1, dy: 0 }];
    const fetcher: typeof fetch = async input => {
      const path = String(input);
      if (path.endsWith("capabilities")) return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      if (path.endsWith("indicators")) return Response.json({ valid: restored });
      if (path.endsWith("state")) return Response.json({ valid: true, "IAS, km/h": 518 });
      if (path.endsWith("map-objects")) return restored ? Response.json(objects) : new Response("", { status: 200, headers: { "Content-Type": "application/json" } });
      if (path.endsWith("map-info")) return Response.json({ valid: true, map_min: [-32768, -32768], map_max: [32768, 32768] });
      return Response.json([]);
    };
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetcher);
    try {
      await expect(source.readFrame()).resolves.toMatchObject({
        bridgeReachable: true,
        indicators: { valid: false },
        state: { valid: true, "IAS, km/h": 518 },
        mapObjects: null,
        availability: { state: true, mapObjects: false },
        holdover: { mapObjects: false },
      });
      restored = true;
      await expect(source.readFrame()).resolves.toMatchObject({
        bridgeReachable: true,
        indicators: { valid: true },
        mapObjects: objects,
        availability: { state: true, mapObjects: true },
        holdover: { mapObjects: false },
      });
    } finally { source.cancelPending(); }
  });

  it("keeps Bridge reachability separate from game frame availability", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => String(input).endsWith("/api/v1/capabilities")
      ? new Response(JSON.stringify({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false }))
      : new Response("game unavailable", { status: 503 }));
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation);

    await expect(source.readFrame()).resolves.toMatchObject({
      bridgeReachable: true,
      availability: { indicators: false, state: false, mapObjects: false, mapInfo: false },
    });
  });

  it("holds the last valid game frame across a three-second 8111 transport gap", async () => {
    let nowMs = 1_000;
    let live = true;
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith("/api/v1/capabilities")) {
        return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      }
      if (!live) return new Response("transient 8111 gap", { status: 503 });
      if (path.endsWith("/api/v1/8111/indicators")) return Response.json({ valid: true, type: "f_16c_block_50", compass1: 90 });
      if (path.endsWith("/api/v1/8111/state")) return Response.json({ "IAS, km/h": 620, "TAS, km/h": 650, "H, m": 4200, "Vy, m/s": 0 });
      if (path.endsWith("/api/v1/8111/map-objects")) return Response.json([{ type: "player", x: 0.5, y: 0.5 }]);
      if (path.endsWith("/api/v1/8111/map-info")) return Response.json({ valid: true, map_min: [0, 0], map_max: [10, 10] });
      return Response.json([]);
    });
    const source = new TelemetrySource(
      "http://127.0.0.1:8878/",
      fetchImplementation,
      () => nowMs,
      { holdoverMs: 10_000 },
    );
    const first = await source.readFrame();
    live = false;
    nowMs = 3_500;
    const held = await source.readFrame();
    expect(held).toMatchObject({
      indicators: first.indicators,
      state: first.state,
      mapObjects: first.mapObjects,
      availability: { indicators: true, state: true, mapObjects: true },
      holdover: { indicators: true, state: true, mapObjects: true },
    });
    expect(held.indicatorsSampledAtMs).toBe(first.indicatorsSampledAtMs);
    expect(held.mapObjectsSampledAtMs).toBe(first.mapObjectsSampledAtMs);

    nowMs = 4_001;
    const expired = await source.readFrame();
    expect(expired).toMatchObject({
      indicators: null,
      state: null,
      mapObjects: null,
      availability: { indicators: false, state: false, mapObjects: false },
      holdover: { indicators: false, state: false, mapObjects: false },
    });
  });

  it("treats a fresh empty map frame as authoritative instead of holding an old player", async () => {
    let emptyMap = false;
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith("/api/v1/capabilities")) {
        return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      }
      if (path.endsWith("/api/v1/8111/map-objects")) {
        return Response.json(emptyMap ? [] : [{ type: "player", x: 0.5, y: 0.5 }]);
      }
      return Response.json({ valid: true, map_min: [0, 0], map_max: [10, 10] });
    });
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation);
    await source.readFrame();
    emptyMap = true;
    await expect(source.readFrame()).resolves.toMatchObject({
      mapObjects: [],
      availability: { mapObjects: true },
      holdover: { mapObjects: false },
    });
  });

  it("keeps a successful empty map authoritative when the other dynamic routes are blank", async () => {
    let nowMs = 1_000;
    let blank = false;
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const path = String(input);
      if (path.endsWith("/api/v1/capabilities")) {
        return Response.json({ schema_version: 1, bridge_protocol: 1, cache_protocol: 4, input: "official-8111-only", write_commands: false });
      }
      if (path.endsWith("/api/v1/8111/indicators")) return Response.json(blank ? {} : { valid: true, type: "f_16c_block_50", compass1: 90 });
      if (path.endsWith("/api/v1/8111/state")) return Response.json(blank ? {} : { "IAS, km/h": 620, "TAS, km/h": 650, "H, m": 4200, "Vy, m/s": 0 });
      if (path.endsWith("/api/v1/8111/map-objects")) return Response.json(blank ? [] : [{ type: "player", x: 0.5, y: 0.5 }]);
      if (path.endsWith("/api/v1/8111/map-info")) return Response.json({ valid: true, map_min: [0, 0], map_max: [10, 10] });
      return Response.json([]);
    });
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation, () => nowMs);
    await source.readFrame();
    blank = true;
    nowMs = 2_000;
    await expect(source.readFrame()).resolves.toMatchObject({
      mapObjects: [],
      availability: { mapObjects: true },
      holdover: { indicators: true, state: true, mapObjects: false },
    });
  });

  it("reports Bridge unreachable without confusing it with an unavailable game frame", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(async () => new Response("offline", { status: 503 }));
    const source = new TelemetrySource("http://127.0.0.1:8878/", fetchImplementation);

    await expect(source.readFrame()).resolves.toMatchObject({
      bridgeReachable: false,
      availability: { indicators: false, state: false, mapObjects: false, mapInfo: false },
    });
  });
});
