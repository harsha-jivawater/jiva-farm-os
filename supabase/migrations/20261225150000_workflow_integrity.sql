-- Existing lead triggers handle edits. A date rollover does not fire them.
create extension if not exists pg_cron;
create or replace function private.refresh_due_lead_tasks() returns void
language plpgsql security invoker set search_path = '' as $$
declare lead_id uuid;
begin
  for lead_id in
    select l.id from public.farmer_leads l
    where l.deleted_at is null and l.next_action_date <= current_date
      and l.lead_status::text not in ('Won','Lost','Parked')
      and l.funnel_stage::text not in ('Won','Lost','Parked')
      and not exists (select from public.work_items w where w.business_key =
        concat('farmer-lead:',l.id,':follow-up') and w.status='Open')
    order by l.id for update of l
  loop
    perform public.project_farmer_lead_work_items(lead_id);
  end loop;
end $$;
revoke all on function private.refresh_due_lead_tasks() from public, anon, authenticated;
select private.refresh_due_lead_tasks();
select cron.schedule('farm-due-lead-tasks','5 0 * * *','select private.refresh_due_lead_tasks()');

-- Use the assigned team, never stamp the reviewer before an actual review.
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
    and vr.deleted_at is null
    and p.deleted_at is null
    and vr.report_status = 'Submitted';
$$;
select public.project_visit_report_review_work_items(id) from public.visit_reports
where deleted_at is null and report_status='Submitted';

-- Reassign open work when pilot supervision changes.
create function private.refresh_pilot_review_team() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.project_visit_report_review_work_items(r.id) from public.visit_reports r
  where r.pilot_id=new.id and r.deleted_at is null and r.report_status='Submitted';
  return new;
end $$;
revoke all on function private.refresh_pilot_review_team() from public, anon, authenticated;
create trigger refresh_pilot_review_team after update of rd_head_user_id,agronomist_user_id on public.pilots
for each row when (old.rd_head_user_id is distinct from new.rd_head_user_id or old.agronomist_user_id is distinct from new.agronomist_user_id)
execute function private.refresh_pilot_review_team();

create function public.reverse_dealer_installation(p_id uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare
  i public.installations%rowtype;
  d public.devices%rowtype;
  dealer public.dealers%rowtype;
  actor uuid := public.get_current_user_id();
begin
  if actor is null or public.is_admin() is not true then raise exception 'Only Admin can reverse a dealer installation.'; end if;
  if coalesce(length(trim(p_reason)),0) not between 1 and 500 then raise exception 'Enter a reversal reason of up to 500 characters.'; end if;
  select * into i from public.installations where id=p_id and deleted_at is null
    and installation_type='Dealer Farmer Installation' for update;
  if not found then raise exception 'Dealer installation unavailable.'; end if;
  if i.installation_status='Cancelled' then return; end if;
  select * into d from public.devices where id=i.device_id and deleted_at is null for update;
  if not found or d.current_holder_type <> 'Farmer' or d.current_holder_id is distinct from i.farmer_lead_id
    or d.linked_installation_id is distinct from i.id or d.device_status <> 'Installed at Farmer Site'
    or i.institution_sale_order_line_id is not null then
    raise exception 'Device custody changed or is incomplete. Review its movement history first.';
  end if;
  select * into dealer from public.dealers where id=i.dealer_id and deleted_at is null for share;
  if not found or not exists(select from public.secondary_sales where installation_id=i.id
    and sale_status='Confirmed' and dealer_id=i.dealer_id and device_id=i.device_id and original_dispatch_id=i.dispatch_id)
    or not exists(select from public.device_movements where installation_id=i.id and device_id=i.device_id
      and movement_type='Installed' and from_holder_type='Dealer' and from_holder_id=i.dealer_id and movement_status='Completed')
    then raise exception 'The original dealer movement and confirmed sale must match.'; end if;
  perform 1 from public.dispatches where id=i.dispatch_id and deleted_at is null and device_id=i.device_id
    and dispatch_status <> 'Cancelled' and coalesce(linked_dealer_id,destination_dealer_id)=i.dealer_id
    and (linked_installation_id is null or linked_installation_id=i.id) for update;
  if not found then raise exception 'Check the original dealer dispatch before reversing.'; end if;
  perform set_config('farm.reversing_installation', i.id::text, true);
  update public.installations set installation_status='Cancelled' where id=i.id;
  update public.secondary_sales set reversal_reason=trim(p_reason) where installation_id=i.id and sale_status='Reversed';
  if not found then raise exception 'Sale reversal failed.'; end if;
  update public.devices set device_status='With Dealer', current_holder_type='Dealer',current_holder_id=dealer.id,
    current_holder_name_snapshot=coalesce(dealer.firm_name,dealer.dealer_name),linked_dealer_id=dealer.id,
    linked_installation_id=null,linked_farmer_lead_id=null,installation_date=null,last_movement_date=current_date,
    current_location_text=concat_ws(', ',dealer.district,dealer.state),current_state=dealer.state,current_district=dealer.district
    where id=d.id;
  insert into public.device_movements(device_id,serial_number_snapshot,movement_date,movement_type,movement_status,
    created_by_user_id,from_holder_type,from_holder_id,from_holder_name_snapshot,to_holder_type,to_holder_id,
    to_holder_name_snapshot,installation_id,dealer_id,farmer_lead_id,reason)
  values(d.id,d.serial_number,current_date,'Returned','Completed',actor,'Farmer',i.farmer_lead_id,i.farmer_name_snapshot,
    'Dealer',dealer.id,coalesce(dealer.firm_name,dealer.dealer_name),i.id,dealer.id,i.farmer_lead_id,trim(p_reason));
  update public.dispatches set linked_installation_id=null where id=i.dispatch_id and linked_installation_id=i.id;
  update public.followups set followup_status='Cancelled' where installation_id=i.id and deleted_at is null
    and followup_status not in ('Completed','Cancelled');
  update public.farmer_leads set linked_installation_id=null,installation_completed=false,
    followup_required=false,followup_due_date=null,followup_owner_user_id=null,
    funnel_stage=case when funnel_stage='Device Installed' then 'Follow-up Active' else funnel_stage end
    where id=i.farmer_lead_id and linked_installation_id=i.id
    and not exists(select from public.installations other where other.farmer_lead_id=i.farmer_lead_id
      and other.deleted_at is null and other.installation_status not in ('Planned','Cancelled'));
end $$;
revoke all on function public.reverse_dealer_installation(uuid,text) from public,anon;
grant execute on function public.reverse_dealer_installation(uuid,text) to authenticated;

-- Direct edits cannot bypass the audited reversal or revive reversed sales.
create function private.guard_confirmed_dealer_installation() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.installation_type='Dealer Farmer Installation' and old.installation_status <> 'Planned' then
    if old.installation_status='Cancelled' then
      if new.installation_status <> 'Cancelled' then raise exception 'Create a new installation for a new sale.'; end if;
    elsif new.installation_type is distinct from old.installation_type
      or new.device_id is distinct from old.device_id or new.dispatch_id is distinct from old.dispatch_id
      or new.farmer_lead_id is distinct from old.farmer_lead_id or new.dealer_id is distinct from old.dealer_id
      or new.deleted_at is distinct from old.deleted_at or new.installation_status='Planned'
      or (new.installation_status='Cancelled' and
        (current_user <> 'postgres' or current_setting('farm.reversing_installation',true) is distinct from old.id::text))
      then raise exception 'Use the Admin dealer sale reversal before changing this transaction.'; end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_confirmed_dealer_installation() from public,anon,authenticated;
create trigger guard_confirmed_dealer_installation before update on public.installations
for each row execute function private.guard_confirmed_dealer_installation();
