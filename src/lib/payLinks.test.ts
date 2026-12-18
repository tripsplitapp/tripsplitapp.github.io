import { describe, expect, it } from "vitest";
import { cleanHandle, handleError, payLinks } from "./payLinks";

describe("payLinks", () => {
  it("builds links with the amount filled in", () => {
    const l = payLinks({ venmo: "sam-k", cashapp: "samk", paypal: "samk" }, 4250, "USD", "Miami trip");
    expect(l.map((x) => x.app)).toEqual(["venmo", "cashapp", "paypal"]);
    expect(l[0].href).toBe("https://venmo.com/sam-k?txn=pay&amount=42.50&note=Miami%20trip");
    expect(l[1].href).toBe("https://cash.app/$samk/42.50");
    expect(l[2].href).toBe("https://paypal.me/samk/42.50USD");
  });
  it("skips Venmo and Cash App outside their currencies", () => {
    expect(payLinks({ venmo: "a", cashapp: "a", paypal: "a" }, 100, "EUR", "").map((x) => x.app)).toEqual(["paypal"]);
  });
  it("cleans and checks handles", () => {
    expect(cleanHandle("venmo", " @sam ")).toBe("sam");
    expect(cleanHandle("cashapp", "$sam")).toBe("sam");
    expect(cleanHandle("paypal", "https://www.paypal.me/Sam123")).toBe("Sam123");
    expect(handleError("cashapp", "1abc")).not.toBeNull();
    expect(handleError("venmo", "ok_name-1")).toBeNull();
  });
});

import { cleanZelle, formatZelle, zelleError } from "./payLinks";
describe("zelle", () => {
  it("cleans and checks", () => {
    expect(cleanZelle(" (555) 123-4567 ")).toBe("5551234567");
    expect(formatZelle("5551234567")).toBe("(555) 123-4567");
    expect(cleanZelle("Me@Mail.com")).toBe("me@mail.com");
    expect(zelleError("me@mail.com")).toBeNull();
    expect(zelleError("hello")).not.toBeNull();
  });
});

import { mailHref, reminderMessage, smsHref } from "./payLinks";
describe("reminderMessage", () => {
  it("includes the amount, pay links and Zelle", () => {
    const m = reminderMessage({ debtor: "Sam Lee", me: { venmo: "me-v", zelle: "5551234567" }, cents: 4210, currency: "USD", tripName: "Tahoe", tripUrl: "https://trackmybuck.com/trips/1/payments" });
    expect(m.body).toContain("Hi Sam!");
    expect(m.body).toContain("$42.10");
    expect(m.body).toContain("https://venmo.com/me-v?txn=pay&amount=42.10");
    expect(m.body).toContain("Zelle: (555) 123-4567");
    expect(m.subject).toBe("Tahoe: $42.10 reminder");
    expect(smsHref("a b")).toBe("sms:?&body=a%20b");
    expect(mailHref("s", "b")).toBe("mailto:?subject=s&body=b");
  });
  it("works without any pay apps", () => {
    const m = reminderMessage({ debtor: "", me: {}, cents: 100, currency: "EUR", tripName: "Rome", tripUrl: "u" });
    expect(m.body).not.toContain("pay me here");
    expect(m.body).toContain("Hi there!");
  });
});
