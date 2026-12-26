import { describe, expect, it } from "vitest";
import { headingTapeTargetMarkers } from "./heading-tape";

describe("heading tape overlap and affiliation", () => {
  it("retains a friendly airport when six closer-to-centre mission markers compete", () => {
    const markers = headingTapeTargetMarkers([
      ...Array.from({length:6}, (_, i) => ({id:`zone_${i}`,kind:"zone" as const,label:`战区 ${i}`,relativeDeg:i,distanceKm:5,isTarget:i===0})),
      {id:"home",kind:"airfield",label:"机场 1",relativeDeg:12,distanceKm:20,isTarget:false,friendly:true},
    ]);
    expect(markers.some(marker => marker.id === "home")).toBe(true);
  });

  it.each([-75, 75])("retains an off-axis friendly airport at %d degrees as an edge cue", relativeDeg => {
    expect(headingTapeTargetMarkers([
      {id:"home",kind:"airfield",label:"机场 1",relativeDeg,distanceKm:20,isTarget:false,friendly:true},
    ])).toContainEqual(expect.objectContaining({id:"home",overflow:true,deltaDeg:Math.sign(relativeDeg)*29}));
  });

  it("marks a POI that overlaps a zone while preserving friendly and hostile airfields", () => {
    const markers = headingTapeTargetMarkers([
      { id: "zone_1", kind: "zone", label: "战区 1", relativeDeg: 4, distanceKm: 12, isTarget: true },
      { id: "poi_1", kind: "poi", label: "兴趣点", relativeDeg: 4.4, distanceKm: 12.2, isTarget: false },
      { id: "airfield_1", kind: "airfield", label: "机场 1", relativeDeg: -8, distanceKm: 18, isTarget: false, friendly: true, hostile: false },
      { id: "airfield_2", kind: "airfield", label: "机场 2", relativeDeg: 9, distanceKm: 20, isTarget: false, friendly: false, hostile: true },
    ]);
    expect(markers.find((marker) => marker.id === "zone_1")).toBeUndefined();
    expect(markers.find((marker) => marker.id === "poi_1")).toMatchObject({ overlapsZone: true, isTarget: true });
    expect(markers.find((marker) => marker.id === "airfield_1")).toMatchObject({ friendly: true, hostile: false });
    expect(markers.find((marker) => marker.id === "airfield_2")).toMatchObject({ friendly: false, hostile: true });
  });
});
