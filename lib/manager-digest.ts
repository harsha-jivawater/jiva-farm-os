type Staff = { id: string; email: string; reports_to_user_id: string | null };
type Task = { assignee_user_id: string | null; due_at: string | null; category: string; id: string };

// One aggregate per direct manager. Never route missing assignments to a shared list.
export function managerDigests(tasks: Task[], staff: Staff[], today: string, start: string) {
  const users = new Map(staff.map(user => [user.id, user]));
  const messages = new Map<string, { recipient: string; count: number; groups: Record<string, number> }>();
  const seen = new Set<string>();
  let unrouted = 0;
  for (const task of tasks) {
    if (!task.due_at || task.due_at < start || seen.has(task.id)) continue;
    const days = (Date.parse(today) - Date.parse(task.due_at)) / 86400000;
    if (![3, 7, 14].includes(days)) continue;
    seen.add(task.id);
    const owner = users.get(task.assignee_user_id ?? "");
    const manager = users.get(owner?.reports_to_user_id ?? "");
    if (!manager || manager.id === owner?.id || !/^[a-z0-9._+-]+@jivawater\.com$/i.test(manager.email)) {
      unrouted++;
      continue;
    }
    const message = messages.get(manager.id) ?? { recipient: manager.email, count: 0, groups: {} as Record<string, number> };
    const key = task.category + " · " + days + " days overdue";
    message.groups[key] = (message.groups[key] ?? 0) + 1;
    message.count++;
    messages.set(manager.id, message);
  }
  return { unrouted, messages: [...messages.values()].map(({ recipient, count, groups }) => ({
    recipient, subject: "Farm OS · " + count + " overdue team actions · " + today,
    text: Object.entries(groups).map(([key, value]) => key + ": " + value).join("\n") +
      "\n\nReview team actions in Farm OS\nhttps://www.jivawater.org/my-pending-work"
  })) };
}
