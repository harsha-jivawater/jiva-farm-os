import { expect, it } from "vitest";
import { monitoringCategory } from "@/lib/pilots/monitoring-coverage";

it("counts completed plans separately from pilots that were never planned", () => {
  const completed = {
    deleted_at: null,
    linked_visit_report_id: "report",
    planned_visit_status: "Completed"
  };
  const planned = { ...completed, linked_visit_report_id: null, planned_visit_status: "Planned" };
  expect(monitoringCategory([completed])).toBe("noOpen");
  expect(monitoringCategory([completed, planned])).toBe("open");
  expect(monitoringCategory([])).toBe("neverPlanned");
});
