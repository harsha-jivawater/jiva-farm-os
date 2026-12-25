// Calendar days, independent of server timezone and daylight saving changes.
export function workAge(due: string | null | undefined, today: string, team = false) {
  if (!due) return null;
  const days = (Date.parse(today) - Date.parse(due.slice(0, 10))) / 86400000;
  if (!Number.isInteger(days) || days < 0) return null;
  if (!days) return "Due today";
  const age = days === 1 ? "1 day overdue" : `${days} days overdue`;
  if (!team || days < 3) return age;
  const review = days >= 14 ? "Management" : days >= 7 ? "Department head" : "Manager";
  return `${age} · ${review} review`;
}
