import { describe, expect, it } from "vitest";
import { PublicRuntime } from "./public-runtime";
import { editionPolicy } from "./edition-policy";
import { publicFlight } from "./public-runtime-fixture";
import { MemorySortieRecoveryStore } from "./sortie-recovery";
import type { Official8111Frame } from "./telemetry-source";

// Deliberately synthetic compatibility cases; no threshold identifies a game action.
function ground(at: number, present = true, aircraft = "saab_jas39c"): Official8111Frame {
  const frame = publicFlight(at);
  return { ...frame, indicatorsSampledAtMs: at, stateSampledAtMs: at, mapObjectsSampledAtMs: at,
    indicators: { ...frame.indicators, valid: true, type: aircraft },
    state: { ...frame.state, valid: true, "IAS, km/h": 0, "TAS, km/h": 0, "Vy, m/s": 0, "gear, %": 100 },
    mapObjects: present ? frame.mapObjects : [{ type: "bombing_point", x: .5, y: .3 }] };
}
async function active(options: { now?: () => number; sortieRecoveryStore?: MemorySortieRecoveryStore } = {}) {
  const runtime = new PublicRuntime({ edition: editionPolicy("Standard"), now: () => 5_000, ...options });
  await runtime.ingest(ground(0)); await runtime.ingest(ground(1_000)); await runtime.ingest(ground(1_500));
  return runtime;
}
async function missing(runtime: PublicRuntime, from = 1_750, until = 4_750) {
  for (let at = from; at <= until; at += 250) await runtime.ingest(ground(at, false));
  return runtime.snapshot();
}

describe("grounded missing-Player compatibility", () => {
  it.each(["saab_jas39c", "other_aircraft"])("resets sustained valid ground absence once before %s returns", async aircraft => {
    const runtime = await active();
    expect(await missing(runtime, 1_750, 4_500)).toMatchObject({ phase: "alive", timer: { lifeIndex: 1, remainingSec: 895.5 } });
    const reset = await runtime.ingest(ground(4_750, false));
    expect(reset).toMatchObject({ phase: "wait-next", timer: { remainingSec: null },
      sortieContinuity: { resetUndo: { reason: "ground-absence", expiresAtMs: 34_750 } } });
    expect((await missing(runtime, 5_000, 7_000)).sortieContinuity.resetUndo).toEqual(reset.sortieContinuity.resetUndo);
    await runtime.ingest(ground(7_250, true, aircraft));
    expect(await runtime.ingest(ground(8_250, true, aircraft))).toMatchObject({
      phase: "alive", timer: { lifeIndex: 2, remainingSec: 899 }, sortieContinuity: { resetUndo: null } });
  });

  it.each([250, 1_000, 2_999])("preserves an ambiguous same-aircraft return after %i ms", async duration => {
    const runtime = await active();
    await missing(runtime, 1_750, 1_750 + duration - 1);
    expect(await runtime.ingest(ground(1_750 + duration))).toMatchObject({ phase: "alive",
      timer: { lifeIndex: 1, remainingSec: 900 - (1_750 + duration) / 1_000 }, sortieContinuity: { resetUndo: null } });
  });

  it("keeps instant refit with Player and a large fuel refill continuous", async () => {
    const runtime = await active();
    for (const at of [2_000, 20_000, 60_000]) {
      const frame = ground(at);
      expect(await runtime.ingest({ ...frame, state: { ...frame.state, "Mfuel, kg": 1_256 } })).toMatchObject({
        timer: { lifeIndex: 1, remainingSec: 900 - at / 1_000 }, sortieContinuity: { resetUndo: null } });
    }
  });

  it.each(["indicators", "state", "mapObjects"] as const)("does not count held or cached %s reads as sustained exit", async route => {
    const runtime = await active();
    await missing(runtime, 1_750, 3_750);
    const timestamp = `${route}SampledAtMs`;
    for (const at of [4_000, 4_250, 4_500, 4_750]) {
      const frame = { ...ground(at, false), [timestamp]: 3_750 };
      expect((await runtime.ingest(frame)).timer.remainingSec).not.toBeNull();
    }
    const held = ground(5_000, false);
    expect((await runtime.ingest({ ...held, holdover: { indicators: false, state: false, mapObjects: false, [route]: true } })).timer.remainingSec).not.toBeNull();
    await missing(runtime, 5_250, 8_000);
    expect(runtime.snapshot().timer.remainingSec).not.toBeNull();
    expect((await runtime.ingest(ground(8_250, false))).sortieContinuity.resetUndo?.reason).toBe("ground-absence");
  });

  it("does not turn an unobserved interval or disconnect into three seconds of exit evidence", async () => {
    const runtime = await active();
    await missing(runtime, 1_750, 3_750);
    expect(await runtime.ingest({ ...ground(4_000, false), bridgeReachable: false })).toMatchObject({
      phase: "alive", timer: { remainingSec: 896 },
      sortieContinuity: { state: "no-data-grace", graceExpiresAtMs: 16_000, resetUndo: null },
    });
    expect((await runtime.ingest(ground(10_000, false))).timer.remainingSec).not.toBeNull();
    await missing(runtime, 10_250, 12_750);
    expect(runtime.snapshot().timer.remainingSec).not.toBeNull();
    expect((await runtime.ingest(ground(13_000, false))).sortieContinuity.resetUndo?.reason).toBe("ground-absence");
  });

  it.each([4_000, 13_750])("retains grounded context across a full outage then recovers absent Player at %i ms", async resumedAt => {
    const runtime = await active();
    await runtime.ingest({ ...ground(1_750, false), bridgeReachable: false,
      indicators: null, state: null, mapObjects: null,
      availability: { indicators: false, state: false, mapObjects: false, mapInfo: true } });
    const recovered = await runtime.ingest(ground(resumedAt, false));
    if (resumedAt === 13_750) {
      expect(recovered.sortieContinuity.resetUndo?.reason).toBe("telemetry-timeout");
    } else {
      expect(recovered.timer.remainingSec).toBe(896);
      expect((await missing(runtime, resumedAt + 250, resumedAt + 2_750)).timer.remainingSec).not.toBeNull();
      expect((await runtime.ingest(ground(resumedAt + 3_000, false))).sortieContinuity.resetUndo?.reason).toBe("ground-absence");
    }
  });

  it("does not let repeated explicit-invalid source timestamps confirm a grounded exit", async () => {
    const runtime = await active();
    for (const at of [1_750, 2_000, 2_750]) {
      const invalid = { ...ground(at, false), indicatorsSampledAtMs: 1_750, indicators: { valid: false } };
      expect((await runtime.ingest(invalid)).timer.remainingSec).not.toBeNull();
    }
    expect((await runtime.ingest(ground(3_000))).timer.remainingSec).toBe(897);
  });

  it("requires a full three-second interval on every source despite route midpoint skew", async () => {
    const runtime = await active();
    const skewed = (at: number) => ({ ...ground(at, false), stateSampledAtMs: at + 200, mapObjectsSampledAtMs: at + 400 });
    for (let at = 1_750; at <= 5_000; at += 250) {
      expect((await runtime.ingest(skewed(at))).timer.remainingSec).not.toBeNull();
    }
    expect((await runtime.ingest(skewed(5_250))).sortieContinuity.resetUndo?.reason).toBe("ground-absence");
  });

  it("uses recent ground evidence when the first absent-Player frame also loses its state route", async () => {
    const runtime = await active();
    const outage = (at: number) => ({ ...ground(at, false), state: null,
      availability: { ...ground(at).availability, state: false } });
    expect(await runtime.ingest(outage(1_750))).toMatchObject({ phase: "alive",
      sortieContinuity: { state: "no-data-grace", resetUndo: null, graceExpiresAtMs: 13_750 } });
    expect((await runtime.ingest(outage(13_750))).sortieContinuity.resetUndo?.reason).toBe("telemetry-timeout");
  });

  it("retains the new spawn's own grounded evidence for its first subsequent marker gap", async () => {
    const runtime = new PublicRuntime({ edition: editionPolicy("Standard"), now: () => 5_000 });
    await runtime.ingest(ground(0)); await runtime.ingest(ground(1_000));
    expect(await missing(runtime, 1_750, 4_500)).toMatchObject({ phase: "alive", timer: { lifeIndex: 1 } });
    expect((await runtime.ingest(ground(4_750, false))).sortieContinuity.resetUndo?.reason).toBe("ground-absence");
  });

  it("uses telemetry-timeout for a ground-state outage instead of confirming an exit", async () => {
    const runtime = await active();
    await missing(runtime, 1_750, 2_500);
    const outage = (at: number) => ({ ...ground(at, false), state: null,
      availability: { ...ground(at).availability, state: false } });
    expect((await runtime.ingest(outage(2_750))).timer.remainingSec).not.toBeNull();
    expect((await runtime.ingest(outage(14_750))).sortieContinuity.resetUndo?.reason).toBe("telemetry-timeout");
  });

  it("ignores older asynchronous frames and does not clear undo suppression using a stale Player", async () => {
    let now = 4_800;
    const runtime = await active({ now: () => now });
    await missing(runtime);
    const restored = await runtime.command({ type: "sortie.undo-reset" });
    expect(restored.timer.remainingSec).toBe(895.2);
    expect(await runtime.ingest(ground(3_000))).toBe(restored);
    await missing(runtime, 5_000, 8_000);
    expect(runtime.snapshot()).toMatchObject({ phase: "alive", timer: { lifeIndex: 1, remainingSec: 892 },
      sortieContinuity: { state: "reset-cancelled", resetUndo: null } });
    now = 8_250;
    await runtime.ingest(ground(now));
    expect((await missing(runtime, 8_500, 11_500)).sortieContinuity.resetUndo?.reason).toBe("ground-absence");
  });

  it("does not accept older Player route data inside a newer aggregate after undo", async () => {
    let now = 4_800;
    const runtime = await active({ now: () => now });
    await missing(runtime);
    await runtime.command({ type: "sortie.undo-reset" });
    const stalePlayer = { ...ground(5_000), mapObjectsSampledAtMs: 4_250 };
    expect(await runtime.ingest(stalePlayer)).toMatchObject({ phase: "alive",
      sortieContinuity: { state: "reset-cancelled", resetUndo: null } });
    await missing(runtime, 5_250, 8_250);
    expect(runtime.snapshot()).toMatchObject({ phase: "alive", timer: { lifeIndex: 1 },
      sortieContinuity: { state: "reset-cancelled", resetUndo: null } });
    now = 8_500;
    await runtime.ingest(ground(now));
    expect((await missing(runtime, 8_750, 11_750)).sortieContinuity.resetUndo?.reason).toBe("ground-absence");
  });

  it("retains the ground-absence undo point across page reopen", async () => {
    let now = 5_000;
    const store = new MemorySortieRecoveryStore();
    const runtime = await active({ now: () => now, sortieRecoveryStore: store });
    await missing(runtime);
    const reopened = new PublicRuntime({ edition: editionPolicy("Standard"), now: () => now, sortieRecoveryStore: store });
    expect(reopened.snapshot().sortieContinuity.resetUndo?.reason).toBe("ground-absence");
    expect((await reopened.command({ type: "sortie.undo-reset" })).timer.remainingSec).toBe(895);
    now = 8_000;
    expect((await missing(reopened, 5_000, now)).timer.remainingSec).toBe(892);
  });

  it("does not carry an absence candidate through a manual reset or changed map", async () => {
    let now = 4_000;
    const runtime = await active({ now: () => now });
    await missing(runtime, 1_750, 3_750);
    const manual = await runtime.command({ type: "timer.reset" });
    expect(manual.sortieContinuity.resetUndo?.reason).toBe("aircraft-loss");
    expect((await runtime.command({ type: "sortie.undo-reset" })).timer.remainingSec).toBe(900);
    expect((await missing(runtime, 4_000, 7_000)).timer.remainingSec).toBe(897);
    const changed = (at: number) => ({ ...ground(at), mapInfo: { valid: true, map_min: [0, 0], map_max: [10_000, 10_000] } });
    now = 7_250;
    expect((await runtime.ingest(changed(now))).sortieContinuity.resetUndo).toBeNull();
    expect((await runtime.ingest(changed(8_250))).timer.remainingSec).toBe(899);
    await expect(runtime.command({ type: "sortie.undo-reset" })).rejects.toThrow(/撤销窗口已结束/);
  });
});
