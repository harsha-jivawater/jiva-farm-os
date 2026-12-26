alter table public.visit_reports add column superseded_by uuid references public.visit_reports(id);
create index visit_report_history_idx on public.visit_reports(superseded_by) where superseded_by is not null;
CREATE OR REPLACE FUNCTION "public"."visit_report_review_work_item_candidates"("p_visit_report_id" "uuid") RETURNS TABLE("source_table" "text", "source_id" "uuid", "action_type" "text", "business_key" "text", "status" "text", "category" "text", "assignee_user_id" "uuid", "rsm_user_id" "uuid", "region_id" "uuid", "state" "text", "due_at" "date", "ui_payload" "jsonb")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select
    'visit_reports'::text,
    vr.id,
    'visit_report_review'::text,
    concat('visit-report:', vr.id, ':review'),
    'Open'::text,
    'pilots'::text,
    coalesce((select u.id from public.users u
     where u.is_active and (
       (u.id=p.rd_head_user_id and 'R&D Head' in (u.role::text,u.secondary_role::text))
       or (vr.report_type::text <> 'Final Pilot Report' and u.id=p.agronomist_user_id
         and 'Agronomist' in (u.role::text,u.secondary_role::text)))
     order by (u.id=p.agronomist_user_id) desc nulls last limit 1),
     (select (array_agg(u.id))[1] from public.users u where u.is_active
       and 'R&D Head' in (u.role::text,u.secondary_role::text) having count(*)=1)),
    p.rsm_user_id,
    p.region_id,
    p.state,
    vr.report_date,
    jsonb_strip_nulls(jsonb_build_object(
      'pilot_id', p.id,
      'pilot_code', p.pilot_code,
      'pilot_name', p.pilot_name,
      'visit_report_code', vr.visit_report_code,
      'report_title', vr.report_title,
      'report_status', vr.report_status
    ))
  from public.visit_reports vr
  left join public.planned_pilot_visits ppv
    on ppv.id = vr.planned_pilot_visit_id
  join public.pilots p
    on p.id = coalesce(vr.pilot_id, ppv.pilot_id)
  where vr.id = p_visit_report_id
    and vr.deleted_at is null and vr.superseded_by is null
    and p.deleted_at is null
    and vr.report_status = 'Submitted';
$$;

-- Only the audited pairs, with unchanged planned-visit links and no approvals.
with pairs(earlier,current_code) as (values
 ('0100','0101'),('0104','0114'),('0122','0123'),('0146','0197'),
 ('0159','0160'),('0175','0177'),('0182','0197'),('0183','0187'),
 ('0185','0186'),('0138','0139'))
update public.visit_reports a set superseded_by=b.id
from pairs x, public.visit_reports b
where a.visit_report_code='VR-2026-'||x.earlier and b.visit_report_code='VR-2026-'||x.current_code
 and a.pilot_id=b.pilot_id and a.report_type=b.report_type and a.deleted_at is null and b.deleted_at is null
 and a.report_status in ('Draft','Submitted') and a.reviewed_by_user_id is null
 and b.report_status in ('Draft','Submitted') and a.planned_pilot_visit_id is not distinct from b.planned_pilot_visit_id
 and ((x.earlier='0138' and a.report_type='Final Pilot Report' and a.report_status='Draft' and b.report_status='Submitted')
 or exists(select from public.planned_pilot_visits v where v.id=a.planned_pilot_visit_id and v.linked_visit_report_id=b.id));
select public.project_visit_report_review_work_items(id) from public.visit_reports where superseded_by is not null;

update public.pilots p set pilot_status='Final Report Pending'
where ((pilot_code='PILOT-2026-0011' and pilot_status='Final Report Reviewed') or
 (pilot_code='PILOT-2026-0035' and pilot_status='Final Report Submitted'))
 and deleted_at is null and not exists(select from public.visit_reports r where r.pilot_id=p.id
 and r.deleted_at is null and r.report_type='Final Pilot Report');

create function private.protect_report_history() returns trigger language plpgsql set search_path='' as $$
begin
 if new.superseded_by is not null or (tg_op='UPDATE' and old.superseded_by is not null) then
   raise exception 'Earlier report versions are read-only. Open the current report.';
 end if;
 return new;
end $$;
revoke all on function private.protect_report_history() from public,anon,authenticated;
create trigger protect_report_history before insert or update on public.visit_reports
for each row execute function private.protect_report_history();
