import { expect, it } from "vitest";
import { managerDigests } from "@/lib/manager-digest";

it("isolates managers, consolidates milestones and skips past backlog, retries and unassigned staff", () => {
  const users = ["m","n","a","b"].map((id,i) => ({ id, email:id+"@jivawater.com",reports_to_user_id:[null,null,"m","n"][i] }));
  const tasks = [3,7,14,1,30,3].map((days,i) => ({ id:String(i), due_at:"2026-12-"+(31-days).toString().padStart(2,"0"),
    category:"sales",assignee_user_id:i===5?null:i===2?"b":"a" }));
  const result = managerDigests([...tasks,...tasks], users,"2026-12-31","2026-12-02");
  expect(result.unrouted).toBe(1);
  expect(result.messages.map(m=>m.recipient)).toEqual(["m@jivawater.com","n@jivawater.com"]);
  expect(result.messages[0].text).not.toContain("14 days");
  expect(result.messages[1].text).toContain("14 days");
  expect(managerDigests(tasks,users,"2026-12-31","2026-12-31").messages).toEqual([]);
});
