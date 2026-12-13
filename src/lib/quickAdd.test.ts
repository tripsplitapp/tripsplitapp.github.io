import { describe, expect, it } from "vitest";
import { parseQuickAdd, wordsToDigits } from "./quickAdd";

const M = [
  { id: "alex", name: "Alex" },
  { id: "sarah", name: "Sarah Kim" },
  { id: "john", name: "John" },
  { id: "maya", name: "Maya" },
  { id: "ben", name: "Ben" },
];
const p = (s: string) => parseQuickAdd(s, M, "alex");

describe("wordsToDigits", () => {
  it("converts number words", () => {
    expect(wordsToDigits("ten bucks")).toBe("10 bucks");
    expect(wordsToDigits("twenty five dollars")).toBe("25 dollars");
    expect(wordsToDigits("a hundred and fifty")).toBe("150");
    expect(wordsToDigits("split five ways")).toBe("split 5 ways");
    expect(wordsToDigits("a pizza")).toBe("a pizza");
  });
});

describe("parseQuickAdd", () => {
  it("John owes me 10 bucks", () => {
    const r = p("jhon owes me 10 bucks");
    expect(r).toMatchObject({ kind: "expense", payer: "alex", amount_cents: 1000, shares: { john: 1000 }, split_type: "exact" });
  });
  it("owes with description and word numbers", () => {
    const r = p("Sarah owes me twenty for pizza");
    expect(r).toMatchObject({ kind: "expense", payer: "alex", shares: { sarah: 2000 }, description: "Pizza", category: "food" });
  });
  it("I owe someone", () => {
    expect(p("I owe Maya $12.50 for the uber")).toMatchObject({ payer: "maya", shares: { alex: 1250 }, category: "transport", description: "Uber" });
  });
  it("several people owe each", () => {
    const r = p("John and Ben owe me 15 each for tickets");
    expect(r).toMatchObject({ amount_cents: 3000, shares: { john: 1500, ben: 1500 } });
  });
  it("paid and split N ways = everyone", () => {
    const r = p("Sarah paid $150 for the hotel. Split it between five people.");
    expect(r).toMatchObject({ kind: "expense", payer: "sarah", amount_cents: 15000, category: "lodging", description: "Hotel", split_type: "equal" });
    if (r.kind === "expense") expect(Object.keys(r.shares)).toHaveLength(5);
  });
  it("wrong head count asks for names", () => {
    expect(p("Sarah paid 90 split 3 ways").kind).toBe("error");
  });
  it("split with names includes payer", () => {
    const r = p("I paid 60 for dinner split with Sarah and John");
    expect(r).toMatchObject({ payer: "alex", shares: { alex: 2000, sarah: 2000, john: 2000 }, description: "Dinner" });
  });
  it("between names is exactly those people", () => {
    const r = p("Maya paid 40 for gas split between John and Ben");
    expect(r).toMatchObject({ payer: "maya", shares: { john: 2000, ben: 2000 } });
  });
  it("no split phrase = everyone, payer defaults to me", () => {
    const r = p("$100 groceries");
    expect(r).toMatchObject({ payer: "alex", amount_cents: 10000, category: "groceries" });
    if (r.kind === "expense") expect(Object.values(r.shares).reduce((a, b) => a + b, 0)).toBe(10000);
  });
  it("paid for a person's thing", () => {
    expect(p("I paid 30 for John's lunch")).toMatchObject({ payer: "alex", shares: { john: 3000 }, description: "Lunch" });
  });
  it("yesterday", () => {
    expect(p("Ben paid 45 for drinks yesterday")).toMatchObject({ payer: "ben", date_offset: -1, category: "drinks", description: "Drinks" });
  });
  it("unknown person", () => {
    const r = p("Zed paid 20 for lunch");
    expect(r.kind).toBe("error");
  });
  it("no amount", () => {
    expect(p("John owes me").kind).toBe("error");
  });
  it("questions", () => {
    expect(p("who owes money?").kind).toBe("balances");
    expect(p("how much did we spend on food")).toEqual({ kind: "spend", category: "food" });
  });
});
