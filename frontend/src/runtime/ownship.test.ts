import { expect, it } from "vitest";
import { ownshipProfile } from "./ownship";

it("uses hangar proportions, engine counts and aliases without inventing an unknown airframe", () => {
  expect(ownshipProfile("F-16C Block 50")).toEqual(ownshipProfile("f_16c_block_50"));
  expect(ownshipProfile("f_16c_block_50")).toMatchObject({ shape: "single", length: 15.1, span: 9.44 });
  expect(ownshipProfile("F-4EJ Phantom II ADTW · 航空开发实验集团")).toEqual(ownshipProfile("f-4ej_adtw"));
  expect(ownshipProfile("B-17G")).toMatchObject({ shape: "prop", engines: 4 });
  expect(ownshipProfile("AH-64D")).toMatchObject({ shape: "heli", length: 0 });
  expect(ownshipProfile("saab_jas39c").shape).toBe("canard");
  expect(ownshipProfile("saab_j35a").shape).toBe("delta");
  expect(ownshipProfile("j_35").shape).toBe("falcon");
  expect(ownshipProfile("unknown")).toMatchObject({ shape: "unknown" });
});
