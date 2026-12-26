import { createServiceClient } from "@/lib/supabase/service";
import { readAllRows } from "@/lib/supabase/read-all-rows";
import { managerDigests } from "@/lib/manager-digest";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.MANAGER_DIGEST_SECRET;
  if (!secret || request.headers.get("X-Jiva-Manager-Secret") !== secret) {
    return new Response(null, { status: 401 });
  }
  const start = process.env.MANAGER_DIGEST_START_DATE ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(start))) {
    return new Response(null, { status: 503 });
  }
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const db = createServiceClient();
  const [users, items] = await Promise.all([
    readAllRows(db.from("users").select("id,email,reports_to_user_id").eq("is_active", true).order("id")),
    readAllRows(db.from("work_items").select("id,assignee_user_id,due_at,category").eq("status","Open")
      .gte("due_at", start).lt("due_at", today).order("id"))
  ]);
  if (items.error || users.error) return new Response(null, { status: 503 });
  return Response.json(managerDigests(items.data ?? [], users.data ?? [], today, start),
    { headers: { "Cache-Control": "private, no-store" } });
}
