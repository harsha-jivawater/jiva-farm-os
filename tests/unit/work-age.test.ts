import { expect, it } from "vitest";
import { workAge } from "@/lib/work-age";

it("only flags escalation for visible team items at the review thresholds", () => {
  const today = "2026-12-25";
  expect(workAge(null, today)).toBeNull();
  expect(workAge("2026-12-26", today)).toBeNull();
  expect(workAge(today, today)).toBe("Due today");
  expect(workAge("2026-12-24", today, true)).toBe("1 day overdue");
  expect(workAge("2026-12-22", today, true)).toContain("Manager review");
  expect(workAge("2026-12-18", today, true)).toContain("Department head");
  expect(workAge("2026-12-11", today, true)).toContain("Management review");
  expect(workAge("2026-12-11", today)).toBe("14 days overdue");
});
