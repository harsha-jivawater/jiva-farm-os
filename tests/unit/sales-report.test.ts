import { describe, expect, it } from "vitest";
import { matchesRsmScope, readSalesReportFilters, summarizeSalesReport, type SalesReportRow } from "@/lib/sales/report";

function row(dispatchType: string, quantity = 1) {
  return { dispatch_type: dispatchType, quantity } as SalesReportRow;
}

describe("sales reporting", () => {
  it("sanitizes filters and uses the selected financial year", () => {
    const filters = readSalesReportFilters({ fy: "2026", q: "  AVS,(Agro)  ", state: "Karnataka" });
    expect(filters.financialYearStart).toBe(2026);
    expect(filters.query).toBe("AVS  Agro");
    expect(filters.state).toBe("Karnataka");
  });

  it("summarizes primary sales by dispatch route", () => {
    const summary = summarizeSalesReport([
      row("Dealer Stock Dispatch", 4),
      row("Farmer Sale Dispatch"),
      row("Institution Dispatch", 2),
      row("Pilot Dispatch")
    ]);
    expect(summary).toEqual({ dealer: 4, farmer: 1, institution: 2, paidPilot: 1, total: 8 });
  });
});

it("uses the same destination and linked entities for both sales views", () => {
  const scope = { dealerIds: new Set(["dealer"]), farmerLeadIds: new Set(["lead"]),
    institutionIds: new Set(["institution"]), pilotIds: new Set(["pilot"]) };
  const sale = row("Dealer Stock Dispatch");
  expect(matchesRsmScope(sale, scope)).toBe(false);
  for (const id of ["dealer", "institution", "pilot", "farmer_lead"]) {
    for (const field of ["destination", "linked"]) {
      expect(matchesRsmScope({ ...sale, [field + "_" + id + "_id"]: id === "farmer_lead" ? "lead" : id }, scope)).toBe(true);
    }
  }
});
