type CoverageVisit = {
  deleted_at: string | null;
  linked_visit_report_id: string | null;
  planned_visit_status: string;
};

const activePlannedVisitStatuses = new Set([
  "Planned",
  "Assigned",
  "Due",
  "In Progress",
  "Rescheduled"
]);

export function activePlannedVisits<T extends CoverageVisit>(visits: T[]) {
  return visits.filter(
    (visit) =>
      !visit.deleted_at &&
      !visit.linked_visit_report_id &&
      activePlannedVisitStatuses.has(visit.planned_visit_status)
  );
}

export function monitoringCategory(visits: CoverageVisit[]) {
  const recordedVisits = visits.filter((visit) => !visit.deleted_at);
  if (!recordedVisits.length) return "neverPlanned";
  return activePlannedVisits(recordedVisits).length ? "open" : "noOpen";
}
