import { describe, expect, it } from "vitest";
import { budgetLevel } from "./BudgetAlert";

describe("budgetLevel", () => {
  it("warns from 90% and flags going over", () => {
    expect(budgetLevel(8999, 10000)).toBe("ok");
    expect(budgetLevel(9000, 10000)).toBe("close");
    expect(budgetLevel(10000, 10000)).toBe("close");
    expect(budgetLevel(10001, 10000)).toBe("over");
    expect(budgetLevel(50000, null)).toBe("ok");
  });
});
