// Math for the free public calculators (bill splitter and trip cost estimator).
// Everything is integer cents and shares always add up exactly to the total.
import { splitEqual } from "@shared/money.ts";
import { splitWeighted } from "./split";

export interface EvenSplitInput { subtotal: number; tax: number; tipPercent: number; people: number; roundUp?: boolean }
export interface EvenSplitResult { tip: number; total: number; shares: number[]; perPerson: number; collected: number }

/** Split a bill evenly. Tip is worked out on the subtotal (before tax), the usual US custom. */
export function splitEven({ subtotal, tax, tipPercent, people, roundUp }: EvenSplitInput): EvenSplitResult {
  const tip = Math.round((subtotal * Math.max(0, tipPercent)) / 100);
  const total = subtotal + tax + tip;
  const n = Math.max(1, Math.floor(people));
  const shares = roundUp ? Array(n).fill(Math.ceil(total / n / 100) * 100) : splitEqual(total, n);
  return { tip, total, shares, perPerson: Math.max(...shares), collected: shares.reduce((a, b) => a + b, 0) };
}

export interface PersonItems { name: string; amount: number }
export interface ItemizedInput { people: PersonItems[]; shared: number; tax: number; tipPercent: number }
export interface ItemizedRow { name: string; food: number; shared: number; tax: number; tip: number; total: number }
export interface ItemizedResult { rows: ItemizedRow[]; subtotal: number; tax: number; tip: number; total: number }

/**
 * Split a bill where everyone ordered different things. Shared items (like appetizers) are split evenly,
 * then tax and tip are shared in proportion to what each person had, so the person who had a salad pays less tax.
 */
export function splitItemized({ people, shared, tax, tipPercent }: ItemizedInput): ItemizedResult {
  if (!people.length) return { rows: [], subtotal: 0, tax: 0, tip: 0, total: 0 };
  const sharedParts = splitEqual(shared, people.length);
  const bases = people.map((p, i) => p.amount + sharedParts[i]);
  const subtotal = bases.reduce((a, b) => a + b, 0);
  const tip = Math.round((subtotal * Math.max(0, tipPercent)) / 100);
  const weights = subtotal > 0 ? bases : bases.map(() => 1);
  const taxParts = splitWeighted(tax, weights);
  const tipParts = splitWeighted(tip, weights);
  const rows = people.map((p, i) => ({
    name: p.name.trim() || `Person ${i + 1}`,
    food: p.amount, shared: sharedParts[i], tax: taxParts[i], tip: tipParts[i],
    total: bases[i] + taxParts[i] + tipParts[i],
  }));
  return { rows, subtotal, tax, tip, total: subtotal + tax + tip };
}

export interface TripCostInput {
  people: number;
  nights: number;
  lodgingPerNight: number;        // whole group, cents
  flightPerPerson: number;        // cents
  driveMiles: number;             // round trip
  mpg: number;
  gasPerGallon: number;           // cents
  cars: number;
  foodPerPersonPerDay: number;    // cents
  activitiesPerPerson: number;    // cents
  other: number;                  // whole group, cents
}

export interface TripCostLine { id: string; label: string; total: number }
export interface TripCostResult { lines: TripCostLine[]; total: number; perPerson: number; perPersonPerDay: number; days: number }

export function estimateTripCost(i: TripCostInput): TripCostResult {
  const people = Math.max(1, Math.floor(i.people || 1));
  const nights = Math.max(0, Math.floor(i.nights || 0));
  const days = nights + 1;
  const gas = i.mpg > 0 ? Math.round((i.driveMiles / i.mpg) * i.gasPerGallon * Math.max(0, Math.floor(i.cars))) : 0;
  const lines: TripCostLine[] = [
    { id: "lodging", label: "Lodging", total: i.lodgingPerNight * nights },
    { id: "flights", label: "Flights & tickets", total: i.flightPerPerson * people },
    { id: "gas", label: "Gas", total: gas },
    { id: "food", label: "Food & drinks", total: i.foodPerPersonPerDay * people * days },
    { id: "activities", label: "Activities", total: i.activitiesPerPerson * people },
    { id: "other", label: "Other", total: i.other },
  ];
  const total = lines.reduce((a, l) => a + l.total, 0);
  const perPerson = Math.ceil(total / people);
  return { lines, total, perPerson, perPersonPerDay: Math.ceil(perPerson / days), days };
}
