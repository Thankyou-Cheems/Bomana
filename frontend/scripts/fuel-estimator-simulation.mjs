import { mkdir, writeFile } from "node:fs/promises";
import { FuelManager } from "../src/runtime/fuel-management.ts";

// Run offline: node --experimental-strip-types scripts/fuel-estimator-simulation.mjs
const scenarios = [
  { name: "fine-0.06kg-min", initial: 100, rate: .001, quantum: 0, end: 45000 },
  { name: "fine-0.006kg-min", initial: 100, rate: .0001, quantum: 0, end: 45000 },
  { name: "0.1kg-steps-0.06kg-min", initial: 100, rate: .001, quantum: .1, end: 180000 },
  { name: "1kg-steps-0.6kg-min", initial: 1000, rate: .01, quantum: 1, end: 180000 },
  { name: "unchanged-mass", initial: 1000, rate: 0, quantum: 1, end: 180000 },
  { name: "120kg-at-60kg-min", initial: 150, rate: 1, quantum: 0, end: 30000 },
];
const results = [];
for (const scenario of scenarios) {
  const manager = new FuelManager();
  let firstEstimateMs = null, firstStableMs = null, fuel;
  for (let atMs = 0; atMs <= scenario.end; atMs += 200) {
    const mass = scenario.initial - atMs / 1000 * scenario.rate;
    const fuelKg = scenario.quantum ? Math.round(mass / scenario.quantum) * scenario.quantum : mass;
    manager.observe({ atMs, aircraft: "offline-fixture", fuelKg, initialKg: scenario.initial,
      engines: [{ throttlePercent: 90, thrustKgf: 3600, powerHp: null }],
      altitudeM: 3000, tasKmh: 720, iasKmh: 700, verticalSpeedMps: 0, onGround: false, groundSpeedKmh: 720 });
    fuel = manager.view(atMs, true, { label: "Synthetic friendly airfield", distanceKm: 36 }, true);
    if (fuel.remainingMinutes !== null) firstEstimateMs ??= atMs;
    if (fuel.stable) firstStableMs ??= atMs;
  }
  results.push({ scenario: scenario.name, trueRateKgMin: scenario.rate * 60, firstEstimateMs, firstStableMs,
    rateKgMin: fuel.rateKgMin, rateUncertaintyKgMin: fuel.rateUncertaintyKgMin,
    remainingMinutes: fuel.remainingMinutes, source: fuel.source, stable: fuel.stable,
    flowState: fuel.flowState, returnStatus: fuel.returnStatus });
}
await mkdir("../.artifacts", { recursive: true });
await writeFile("../.artifacts/fuel-simulation.json", JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
