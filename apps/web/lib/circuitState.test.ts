import { describe, expect, it } from "vitest";
import { decodeShareId, emptyDraft, encodeShareId, toStored } from "./circuitState";

describe("share ids", () => {
  it("round-trips a circuit through the URL encoding", () => {
    const d = { ...emptyDraft(), name: "Ring – Bengaluru", waypoints: [[77.59, 12.97], [77.6, 12.98], [77.61, 12.97]] as [number, number][], closed: true };
    const s = toStored(d, { lengthM: 4000, turns: 12, score: 71.5, subscores: { racing: 60 }, grade: "B", verdict: "Plausible" });
    const id = encodeShareId(s);
    expect(id.startsWith("u.")).toBe(true);
    const back = decodeShareId(id)!;
    expect(back.name).toBe("Ring – Bengaluru");
    expect(back.waypoints).toEqual(d.waypoints);
    expect(back.result?.score).toBe(71.5);
  });
  it("rejects garbage", () => {
    expect(decodeShareId("u.@@@")).toBeNull();
    expect(decodeShareId("abc")).toBeNull();
  });
});
