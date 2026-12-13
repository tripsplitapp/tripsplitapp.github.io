import { describe, expect, it } from "vitest";
import { splitWeighted, tripNights } from "./split";

describe("splitWeighted", () => {
  it("splits by nights and adds up exactly", () => {
    expect(splitWeighted(100000, [4, 4, 2])).toEqual([40000, 40000, 20000]);
    const s = splitWeighted(1000, [3, 3, 1]);
    expect(s.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(s).toEqual([429, 428, 143]);
  });
  it("zero nights pays nothing", () => {
    expect(splitWeighted(900, [3, 0, 6])).toEqual([300, 0, 600]);
  });
  it("rejects no nights", () => {
    expect(() => splitWeighted(900, [0, 0])).toThrow();
  });
  it("counts nights", () => {
    expect(tripNights("2026-12-10", "2026-12-14")).toBe(4);
    expect(tripNights("2026-12-10", "2026-12-10")).toBe(1);
  });
});
