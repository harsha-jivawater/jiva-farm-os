import { expect, it, vi, afterEach } from "vitest";
import { observedFetch } from "@/lib/supabase/observed-fetch";
import { createFarmerLeadAction } from "@/app/(app)/farmer-leads/actions";
import { canWriteModule, canViewModule, type UserRole, type ModuleKey } from "@/lib/users/permissions";
import { readFileSync } from "node:fs";

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({auth:{getUser:async () => ({data:{user:null}})}})
}));
vi.mock("next/navigation", () => ({redirect:(url:string) => {throw new Error(url)}}));
afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals()});

it("rejects a lead form with expired session before processing attachments", async () => {
  const data = new FormData();
  data.append("farmer_document_link",new Blob(["example"]),"test.pdf");
  await expect(createFarmerLeadAction(data)).rejects.toThrow(/login.*session.*expired.*next=%2Ffarmer-leads%2Fnew/);
});

it("records backend failures without logging filter data",async () => {
  const warn = vi.spyOn(console,"warn").mockImplementation(()=>{});
  vi.stubGlobal("fetch",async()=>new Response(null,{status:503}));
  expect((await observedFetch("https://example.org/rest/v1/pilots?name=private")).status).toBe(503);
  expect(JSON.parse(warn.mock.calls[0][0])).toMatchObject({status:503,resource:"pilots"});
  expect(JSON.stringify(warn.mock.calls)).not.toContain("private");
});

it("requires view access wherever a role can write",()=>{
  const source=readFileSync("lib/users/permissions.ts","utf8");
  const values=(name:string)=>Array.from(source.split("export type "+name+" =")[1].split(";")[0].matchAll(/"([^"]+)"/g),m=>m[1]);
  const roles=values("UserRole") as UserRole[];
  const modules=values("ModuleKey") as ModuleKey[];
  expect(roles.length*modules.length).toBeGreaterThanOrEqual(336);
  for(const role of roles) for(const key of modules){
    const user={role,secondary_role:null};
    if(canWriteModule(user,key)) expect(canViewModule(user,key),role+" "+key).toBe(true);
  }
});
vi.mock("server-only",()=>({}));
