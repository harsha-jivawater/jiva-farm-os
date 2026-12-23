-- Keep the same visibility rules while evaluating request-wide checks once.
alter policy planned_pilot_visits_select_scope on public.planned_pilot_visits
using (
  (select public.is_admin())
  or (select public.is_management())
  or (select public.is_sales_head())
  or (select public.is_rd_head())
  or (select public.is_agronomist())
  or (select public.is_viewer())
  or assigned_user_id = (select public.get_current_user_id())
  or exists (
    select 1 from public.pilots p
    where p.id = planned_pilot_visits.pilot_id
      and (
        p.pilot_owner_user_id = (select public.get_current_user_id())
        or p.research_assistant_user_id = (select public.get_current_user_id())
        or p.created_by_user_id = (select public.get_current_user_id())
        or (
          (select public.is_rsm()) and (
            p.rsm_user_id = (select public.get_current_user_id())
            or p.region_id = (select public.current_region_id())
            or p.state = (select public.current_state())
          )
        )
        or (
          (select public.is_salesperson()) and exists (
            select 1 from public.farmer_leads fl
            where fl.id = p.farmer_lead_id
              and fl.owner_user_id = (select public.get_current_user_id())
          )
        )
      )
  )
);

create or replace function public.get_visible_planned_visit_counts(
  p_today date,
  p_q text default null,
  p_pilot_type text default null,
  p_pilot_status text default null,
  p_pilot_result_status text default null,
  p_crop text default null,
  p_state text default null,
  p_district text default null,
  p_pilot_owner_user_id uuid default null,
  p_research_assistant_user_id uuid default null,
  p_agronomist_user_id uuid default null,
  p_rd_head_user_id uuid default null,
  p_institution_id uuid default null,
  p_dealer_id uuid default null,
  p_scale_up_recommended boolean default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with scoped_pilots as materialized (
    select p.id
    from public.pilots p
    where p.deleted_at is null
      and (
        (select public.is_admin())
        or (select public.is_management())
        or (select public.is_sales_head())
        or (select public.is_rd_head())
        or (select public.is_viewer())
        or (
          (select public.is_research_assistant())
          and (
            p.pilot_owner_user_id = (select public.get_current_user_id())
            or p.research_assistant_user_id = (select public.get_current_user_id())
            or p.created_by_user_id = (select public.get_current_user_id())
          )
        )
        or (
          (select public.is_agronomist())
          and (
            p.pilot_owner_user_id = (select public.get_current_user_id())
            or p.agronomist_user_id = (select public.get_current_user_id())
            or p.created_by_user_id = (select public.get_current_user_id())
            or exists (
              select 1
              from public.users u
              where u.id = p.research_assistant_user_id
                and u.is_active is true
                and public.user_has_role(
                  u.id,
                  'Research Assistant'::public.user_role
                )
                and u.reports_to_user_id = (select public.get_current_user_id())
            )
          )
        )
        or (
          (select public.is_rsm())
          and (
            p.rsm_user_id = (select public.get_current_user_id())
            or p.region_id = (select public.current_region_id())
            or p.state = (select public.current_state())
            or exists (
              select 1
              from public.farmer_leads fl
              where fl.id = p.farmer_lead_id
                and (
                  fl.rsm_user_id = (select public.get_current_user_id())
                  or fl.region_id = (select public.current_region_id())
                  or fl.state = (select public.current_state())
                )
            )
          )
        )
        or (
          (select public.is_salesperson())
          and exists (
            select 1
            from public.farmer_leads fl
            where fl.id = p.farmer_lead_id
              and fl.owner_user_id = (select public.get_current_user_id())
          )
        )
      )
      and (
        nullif(trim(p_q), '') is null
        or p.pilot_code ilike '%' || trim(p_q) || '%'
        or p.pilot_name ilike '%' || trim(p_q) || '%'
        or p.farmer_name_snapshot ilike '%' || trim(p_q) || '%'
        or p.farmer_mobile_snapshot ilike '%' || trim(p_q) || '%'
        or p.village ilike '%' || trim(p_q) || '%'
        or p.location_or_cluster_name ilike '%' || trim(p_q) || '%'
      )
      and (nullif(p_pilot_type, '') is null or p.pilot_type::text = p_pilot_type)
      and (nullif(p_pilot_status, '') is null or p.pilot_status::text = p_pilot_status)
      and (
        nullif(p_pilot_result_status, '') is null
        or p.pilot_result_status::text = p_pilot_result_status
      )
      and (nullif(p_crop, '') is null or p.crop::text = p_crop)
      and (
        nullif(trim(p_state), '') is null
        or p.state ilike '%' || trim(p_state) || '%'
      )
      and (
        nullif(trim(p_district), '') is null
        or p.district ilike '%' || trim(p_district) || '%'
      )
      and (
        p_pilot_owner_user_id is null
        or p.pilot_owner_user_id = p_pilot_owner_user_id
      )
      and (
        p_research_assistant_user_id is null
        or p.research_assistant_user_id = p_research_assistant_user_id
      )
      and (
        p_agronomist_user_id is null
        or p.agronomist_user_id = p_agronomist_user_id
      )
      and (p_rd_head_user_id is null or p.rd_head_user_id = p_rd_head_user_id)
      and (p_institution_id is null or p.institution_id = p_institution_id)
      and (p_dealer_id is null or p.dealer_id = p_dealer_id)
      and (
        p_scale_up_recommended is null
        or p.scale_up_recommended = p_scale_up_recommended
      )
  ),
  scoped_visits as (
    select ppv.*
    from public.planned_pilot_visits ppv
    join scoped_pilots p on p.id = ppv.pilot_id
    where ppv.deleted_at is null
  )
  select jsonb_build_object(
    'total', count(*),
    'upcoming', count(*) filter (
      where linked_visit_report_id is null
        and planned_visit_status in (
          'Planned',
          'Assigned',
          'Due',
          'In Progress',
          'Rescheduled'
        )
        and planned_visit_date > p_today
    ),
    'dueWeek', count(*) filter (
      where linked_visit_report_id is null
        and planned_visit_status in (
          'Planned',
          'Assigned',
          'Due',
          'In Progress',
          'Rescheduled'
        )
        and planned_visit_date >= p_today
        and planned_visit_date <= p_today + 7
    ),
    'overdue', count(*) filter (
      where linked_visit_report_id is null
        and planned_visit_status in (
          'Planned',
          'Assigned',
          'Due',
          'In Progress',
          'Rescheduled'
        )
        and planned_visit_date < p_today
    ),
    'due', count(*) filter (
      where linked_visit_report_id is null
        and planned_visit_status in (
          'Planned',
          'Assigned',
          'Due',
          'In Progress',
          'Rescheduled'
        )
        and planned_visit_date <= p_today
    ),
    'pendingReport', count(*) filter (
      where linked_visit_report_id is null
        and planned_visit_status in (
          'Planned',
          'Assigned',
          'Due',
          'In Progress',
          'Rescheduled'
        )
    ),
    'completed', count(*) filter (
      where planned_visit_status = 'Completed'
    )
  )
  from scoped_visits;
$$;

-- Serialize attempts for the same submission and for the same visit.
-- Keep the insert and both links in one transaction under the caller's policies.
create or replace function public.save_pilot_visit_report(p_report jsonb, p_new_visit_type public.visit_type)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  report public.visit_reports := jsonb_populate_record(null::public.visit_reports, p_report);
  planned public.planned_pilot_visits;
  actual public.pilot_visits;
  saved public.visit_reports;
begin
  if report.id is null or report.pilot_id is null or public.get_current_user_id() is null then
    raise exception 'This report submission is unavailable.';
  end if;
  if report.report_type = 'Final Pilot Report' and report.report_status = 'Approved' then
    if not (public.is_admin() or public.is_rd_head()) then
      raise exception 'Only Admin or R&D Head can approve the final pilot report.';
    end if;
    report.reviewed_by_user_id := public.get_current_user_id();
  end if;
  if not (public.is_admin() or public.is_management() or public.is_rd_head()) then
    report.approved_for_partner_sharing := false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pilot-report:' || report.id::text, 0));

  select * into saved from public.visit_reports where id = report.id;
  if found then
    if saved.pilot_id is distinct from report.pilot_id or saved.deleted_at is not null then
      raise exception 'This report submission is unavailable.';
    end if;
    return jsonb_build_object('id', saved.id, 'code', saved.visit_report_code, 'created', false);
  end if;

  if report.planned_pilot_visit_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('planned-visit:' || report.planned_pilot_visit_id::text, 0));
    select * into planned from public.planned_pilot_visits
      where id = report.planned_pilot_visit_id and pilot_id = report.pilot_id and deleted_at is null;
    if not found then
      raise exception 'Selected planned visit was not found.';
    end if;
    if planned.linked_visit_report_id is not null then
      select * into saved from public.visit_reports
        where id = planned.linked_visit_report_id and pilot_id = report.pilot_id and deleted_at is null;
      if not found then
        raise exception 'This planned visit already has a linked visit report.';
      end if;
      return jsonb_build_object('id', saved.id, 'code', saved.visit_report_code, 'created', false);
    end if;
    if report.pilot_visit_id is null then
      insert into public.pilot_visits (
        pilot_id, visit_date, visit_number, visit_type, visit_status,
        visited_by_user_id, visit_summary, visit_report_required
      ) values (
        report.pilot_id, report.report_date, planned.visit_number, p_new_visit_type,
        'Completed', report.submitted_by_user_id, report.report_summary, true
      ) returning id into report.pilot_visit_id;
    end if;
  end if;

  if report.pilot_visit_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('actual-visit:' || report.pilot_visit_id::text, 0));
    select * into actual from public.pilot_visits
      where id = report.pilot_visit_id and pilot_id = report.pilot_id and deleted_at is null;
    if not found then
      raise exception 'Selected pilot visit was not found.';
    end if;
    if actual.visit_report_id is not null then
      select * into saved from public.visit_reports
        where id = actual.visit_report_id and pilot_id = report.pilot_id and deleted_at is null;
      if not found then
        raise exception 'This scheduled visit already has a linked visit report.';
      end if;
      return jsonb_build_object('id', saved.id, 'code', saved.visit_report_code, 'created', false);
    end if;
  end if;

  insert into public.visit_reports (
    id,
    pilot_id,
    report_date,
    report_type,
    submitted_by_user_id,
    reviewed_by_user_id,
    report_status,
    pilot_visit_id,
    planned_pilot_visit_id,
    institution_id,
    farmer_lead_id,
    installation_id,
    crop,
    other_crop,
    report_title,
    report_summary,
    farmer_feedback,
    fitment_inspection_status,
    treatment_vs_control_summary,
    crop_observation_summary,
    issue_observed,
    issue_details,
    recommendation,
    next_action,
    next_visit_date,
    report_link,
    photo_folder_link,
    data_sheet_link,
    reviewed_date,
    review_comments,
    approved_for_partner_sharing,
    parameter_observations
  ) values (
    report.id,
    report.pilot_id,
    report.report_date,
    report.report_type,
    report.submitted_by_user_id,
    report.reviewed_by_user_id,
    report.report_status,
    report.pilot_visit_id,
    report.planned_pilot_visit_id,
    report.institution_id,
    report.farmer_lead_id,
    report.installation_id,
    report.crop,
    report.other_crop,
    report.report_title,
    report.report_summary,
    report.farmer_feedback,
    report.fitment_inspection_status,
    report.treatment_vs_control_summary,
    report.crop_observation_summary,
    report.issue_observed,
    report.issue_details,
    report.recommendation,
    report.next_action,
    report.next_visit_date,
    report.report_link,
    report.photo_folder_link,
    report.data_sheet_link,
    report.reviewed_date,
    report.review_comments,
    report.approved_for_partner_sharing,
    report.parameter_observations
  ) returning * into saved;

  if report.pilot_visit_id is not null then
    update public.pilot_visits set visit_report_id = saved.id where id = report.pilot_visit_id;
    if not found then
      raise exception 'The pilot visit could not be linked.';
    end if;
  end if;
  if report.planned_pilot_visit_id is not null then
    update public.planned_pilot_visits set
      linked_pilot_visit_id = report.pilot_visit_id,
      linked_visit_report_id = saved.id,
      planned_visit_status = 'Completed'
    where id = report.planned_pilot_visit_id;
    if not found then
      raise exception 'The planned visit could not be completed.';
    end if;
  end if;

  return jsonb_build_object('id', saved.id, 'code', saved.visit_report_code, 'created', true);
end;
$$;

revoke execute on function public.save_pilot_visit_report(jsonb, public.visit_type) from public, anon;
grant execute on function public.save_pilot_visit_report(jsonb, public.visit_type) to authenticated;
