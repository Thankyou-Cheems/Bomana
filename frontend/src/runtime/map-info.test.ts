import { describe, expect, it } from "vitest";
import { normalizeOfficialMapInfo } from "./map-info";

describe("official 8111 map info", () => {
  it("accepts the live map_info shape without a synthetic valid flag", () => {
    expect(normalizeOfficialMapInfo({
      map_min: [-53513.3671875, -20713.5],
      map_max: [28122.765625, 10320.00390625],
    })).toEqual({
      minimum: [-53513.3671875, -20713.5],
      maximum: [28122.765625, 10320.00390625],
    });
  });

  it("rejects explicitly invalid or degenerate bounds", () => {
    expect(normalizeOfficialMapInfo({ valid: false, map_min: [0, 0], map_max: [1, 1] })).toBeNull();
    expect(normalizeOfficialMapInfo({ map_min: [1, 0], map_max: [1, 1] })).toBeNull();
  });
});
