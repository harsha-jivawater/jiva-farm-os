import { expect, it } from "vitest";
import { reversedDelivery } from "@/lib/dispatches/chronology";

const legacy = { dispatch_date: "2026-09-08", delivered_date: "2026-08-28" };

it("rejects a delivery before dispatch including a change to either date", () => {
  expect(reversedDelivery(legacy)).toBe(true);
  expect(reversedDelivery({ ...legacy, delivered_date: "2026-09-07" }, legacy)).toBe(true);
  expect(reversedDelivery({ ...legacy, dispatch_date: "2026-09-09" }, legacy)).toBe(true);
});

it("allows same-day delivery, open shipments and corrections", () => {
  for (const delivered_date of ["2026-09-08", "2027-01-01", null]) {
    expect(reversedDelivery({ ...legacy, delivered_date }, legacy)).toBe(false);
  }
  expect(reversedDelivery({})).toBe(false);
  expect(reversedDelivery(legacy, legacy)).toBe(false);
});
