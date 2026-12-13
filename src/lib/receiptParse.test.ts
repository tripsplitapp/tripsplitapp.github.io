import { describe, expect, it } from "vitest";
import { parseReceipt } from "./receiptParse";

describe("parseReceipt", () => {
  it("finds items, tax, tip and total", () => {
    const r = parseReceipt(`JOE'S DINER
Table 12  Server: Amy
2 Burger          24.00
Caesar Salad      $11.50
Fries              4.25 T
Subtotal          39.75
Tax                2.78
Tip                7.00
TOTAL             49.53
VISA ****1234     49.53`);
    expect(r.items).toEqual([
      { name: "2 Burger", price_cents: 2400 },
      { name: "Caesar Salad", price_cents: 1150 },
      { name: "Fries", price_cents: 425 },
    ]);
    expect(r.subtotal_cents).toBe(3975);
    expect(r.tax_cents).toBe(278);
    expect(r.tip_cents).toBe(700);
    expect(r.total_cents).toBe(4953);
  });
  it("handles comma decimals and thousands", () => {
    const r = parseReceipt("Pizza 12,50\nHotel 1,234.00\nTotal 1.246,50");
    expect(r.items.map((i) => i.price_cents)).toEqual([1250, 123400]);
    expect(r.total_cents).toBe(124650);
  });
});
