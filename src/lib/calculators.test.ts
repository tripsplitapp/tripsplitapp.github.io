import { describe, expect, it } from "vitest";
import { estimateTripCost, splitEven, splitItemized } from "./calculators";

describe("splitEven", () => {
  it("adds tip on the subtotal and splits to the cent", () => {
    const r = splitEven({ subtotal: 10000, tax: 800, tipPercent: 20, people: 3 });
    expect(r.tip).toBe(2000);
    expect(r.total).toBe(12800);
    expect(r.shares).toEqual([4267, 4267, 4266]);
    expect(r.collected).toBe(12800);
  });
  it("rounds each share up to whole dollars", () => {
    const r = splitEven({ subtotal: 10000, tax: 800, tipPercent: 20, people: 3, roundUp: true });
    expect(r.shares).toEqual([4300, 4300, 4300]);
    expect(r.collected).toBe(12900);
  });
});

describe("splitItemized", () => {
  it("shares tax and tip by what each person had", () => {
    const r = splitItemized({
      people: [{ name: "Sam", amount: 3000 }, { name: "Alex", amount: 1000 }],
      shared: 0, tax: 400, tipPercent: 20,
    });
    expect(r.rows.map((x) => x.tax)).toEqual([300, 100]);
    expect(r.rows.map((x) => x.tip)).toEqual([600, 200]);
    expect(r.rows.map((x) => x.total)).toEqual([3900, 1300]);
    expect(r.total).toBe(5200);
  });
  it("splits shared items evenly and always adds up", () => {
    const r = splitItemized({
      people: [{ name: "", amount: 1234 }, { name: "B", amount: 999 }, { name: "C", amount: 0 }],
      shared: 1000, tax: 317, tipPercent: 18,
    });
    expect(r.rows[0].name).toBe("Person 1");
    expect(r.rows.map((x) => x.shared)).toEqual([334, 333, 333]);
    expect(r.rows.reduce((a, x) => a + x.total, 0)).toBe(r.total);
  });
  it("handles an empty bill", () => {
    const r = splitItemized({ people: [{ name: "A", amount: 0 }, { name: "B", amount: 0 }], shared: 0, tax: 0, tipPercent: 20 });
    expect(r.total).toBe(0);
  });
});

describe("estimateTripCost", () => {
  it("adds up each category and divides per person", () => {
    const r = estimateTripCost({
      people: 4, nights: 3, lodgingPerNight: 20000, flightPerPerson: 0,
      driveMiles: 600, mpg: 30, gasPerGallon: 350, cars: 1,
      foodPerPersonPerDay: 4000, activitiesPerPerson: 5000, other: 0,
    });
    const by = Object.fromEntries(r.lines.map((l) => [l.id, l.total]));
    expect(by.lodging).toBe(60000);
    expect(by.gas).toBe(7000);
    expect(by.food).toBe(64000);
    expect(by.activities).toBe(20000);
    expect(r.total).toBe(151000);
    expect(r.perPerson).toBe(37750);
    expect(r.days).toBe(4);
  });
  it("ignores gas when mpg is missing", () => {
    const r = estimateTripCost({ people: 2, nights: 1, lodgingPerNight: 0, flightPerPerson: 0, driveMiles: 300, mpg: 0, gasPerGallon: 400, cars: 1, foodPerPersonPerDay: 0, activitiesPerPerson: 0, other: 0 });
    expect(r.total).toBe(0);
  });
});
