import { beforeEach, describe, expect, it } from "vitest";
import { enqueueExpense, flushQueue, isNetworkError, readQueue } from "./offline";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
  };
});

const item = (id: string) => ({ id, trip_id: "t", label: id, args: { p_client_request_id: id } });

describe("offline queue", () => {
  it("spots network errors", () => {
    expect(isNetworkError(new Error("TypeError: Failed to fetch"))).toBe(true);
    expect(isNetworkError(new Error("Amount must be greater than zero"))).toBe(false);
  });
  it("uploads queued expenses and keeps ones the database refuses", async () => {
    enqueueExpense(item("a"));
    enqueueExpense(item("b"));
    enqueueExpense(item("a")); // same id is not queued twice
    expect(readQueue()).toHaveLength(2);
    const calls: unknown[] = [];
    const n = await flushQueue(async (_fn, args) => {
      calls.push(args.p_client_request_id);
      if (args.p_client_request_id === "b") throw new Error("This trip is not active");
      return "expense-id";
    });
    expect(n).toBe(1);
    expect(calls).toEqual(["a", "b"]);
    expect(readQueue()).toEqual([expect.objectContaining({ id: "b", error: "This trip is not active" })]);
  });
  it("stops and keeps everything when still offline", async () => {
    enqueueExpense(item("a"));
    const n = await flushQueue(async () => { throw new Error("Failed to fetch"); });
    expect(n).toBe(0);
    expect(readQueue()[0].error).toBeUndefined();
  });
});
