import { describe, expect, it } from "vitest";
import { TapeAngle, SampledAngleMotion, sampledAtPerformanceTime, roundedHeadingDeg } from "./sampled-angle-motion";

it("keeps the rounded compass readout in 000–359 across north", () => {
  expect([359.4, 359.5, 360, -0.2, -0.6, 720.7].map(roundedHeadingDeg)).toEqual([359, 0, 0, 0, 359, 1]);
});

describe("SampledAngleMotion", () => {
  it("does not restart interpolation when a solver update republishes the same observation", () => {
    const repeated = new SampledAngleMotion(), control = new SampledAngleMotion();
    for (const motion of [repeated, control]) {
      motion.observe(0, 0); motion.step(0); motion.observe(10, 200); motion.step(200);
    }
    for (let t = 216; t <= 440; t += 16) {
      repeated.observe(10, 200);
      expect(repeated.step(t)).toBeCloseTo(control.step(t), 10);
    }
  });
  it("continues moving between 5 Hz samples instead of settling into plateaus", () => {
    const motion = new SampledAngleMotion();
    motion.observe(0, 0);
    motion.step(0);
    motion.observe(10, 200);
    const afterSample = motion.step(200);
    const betweenSamples = motion.step(300);
    const beforeNextSample = motion.step(390);
    expect(afterSample).toBeLessThan(betweenSamples);
    expect(betweenSamples).toBeLessThan(beforeNextSample);
    expect(beforeNextSample).toBeLessThanOrEqual(20);
  });

  it("uses the shortest path across north and rejects discontinuous jumps", () => {
    const motion = new SampledAngleMotion();
    motion.observe(358, 0);
    motion.step(0);
    motion.observe(2, 200);
    expect(motion.step(300)).toBeGreaterThan(358);
    motion.observe(180, 400);
    expect(motion.step(400)).toBe(180);
  });

  it("preserves official sample spacing when delivery is delayed or coalesced", () => {
    expect(sampledAtPerformanceTime(1_000, 1_300, 500)).toBe(200);
    expect(sampledAtPerformanceTime(1_100, 1_350, 550)).toBe(300);
    expect(sampledAtPerformanceTime(1_000, 5_000, 800)).toBe(-3_200);
  });
});

it("animates both angular directions across north and settles at the last observation", () => {
  const card = new TapeAngle();
  card.observe(358, 100, 30, false);
  card.observe(2, 200, 130, false);
  expect(roundedHeadingDeg(card.step(155))).toBe(359);
  card.observe(2, 200, 169, false);
  expect(roundedHeadingDeg(card.step(180))).toBe(0);
  expect(card.step(244)).toBe(2);
  expect(card.stationary).toBe(true);
  card.observe(354, 300, 246, false);
  expect(roundedHeadingDeg(card.step(296))).toBe(358);
  expect(card.step(600)).toBe(354);
  card.observe(4, 400, 650, true);
  expect(card.step(650)).toBe(4);
  card.observe(120, 500, 750, false);
  expect(card.step(750)).toBe(120);
});
