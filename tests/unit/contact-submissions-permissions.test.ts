import { describe, expect, it } from "vitest";
import { canViewModule, type UserRole } from "@/lib/users/permissions";

describe("Contact Submissions access", () => {
  it.each<UserRole>(["Management", "Sales Head", "RSM", "Salesperson", "Research Assistant", "Viewer", "HR & Legal"])("denies %s without Admin", (role) => {
    expect(canViewModule({ role }, "contact-submissions")).toBe(false);
  });
  it("accepts primary and secondary Admin", () => {
    expect(canViewModule({ role: "Admin" }, "contact-submissions")).toBe(true);
    expect(canViewModule({ role: "Management", secondary_role: "Admin" }, "contact-submissions")).toBe(true);
  });
});
