alter table public.pilots add column round_one_pilot_id uuid;
alter table public.pilots add constraint pilots_id_farmer_key unique (id, farmer_lead_id);
alter table public.pilots add constraint pilots_round_one_farmer_fk
  foreign key (round_one_pilot_id, farmer_lead_id) references public.pilots (id, farmer_lead_id);

create unique index pilots_one_live_round_two
  on public.pilots (round_one_pilot_id)
  where round_one_pilot_id is not null and deleted_at is null;

create function public.guard_pilot_round_link()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  parent public.pilots%rowtype;
  actor uuid := public.get_current_user_id();
begin
  if tg_op = 'UPDATE' then
    if new.round_one_pilot_id is distinct from old.round_one_pilot_id then
      raise exception 'The original pilot link cannot be changed.';
    end if;
    return new;
  end if;

  if new.round_one_pilot_id is null then return new; end if;

  select * into parent from public.pilots
    where id = new.round_one_pilot_id and deleted_at is null
    for share;
  if not found or parent.round_one_pilot_id is not null or parent.id = new.id
    or parent.pilot_status not in ('Closed - Successful', 'Closed - Failed', 'Closed - Inconclusive') then
    raise exception 'Select a closed Round 1 pilot.';
  end if;
  if actor is null or new.created_by_user_id is distinct from actor or not coalesce((
    public.is_rd_head() or
    (public.is_research_assistant() and (actor = parent.pilot_owner_user_id or actor = parent.research_assistant_user_id or actor = parent.created_by_user_id)) or
    (public.is_agronomist() and (actor = parent.pilot_owner_user_id or actor = parent.agronomist_user_id or actor = parent.created_by_user_id or coalesce(public.research_assistant_reports_to_current_user(parent.research_assistant_user_id), false)))
  ), false) then
    raise exception 'You do not have permission to start Round 2 for this pilot.';
  end if;
  if new.pilot_status <> 'Planned' then raise exception 'Round 2 must start as Planned.'; end if;
  return new;
end;
$$;

revoke all on function public.guard_pilot_round_link() from public, anon, authenticated;
create trigger guard_pilot_round_link before insert or update of round_one_pilot_id
  on public.pilots for each row execute function public.guard_pilot_round_link();

create function public.start_pilot_round_two(parent_id uuid)
returns uuid language plpgsql security invoker set search_path = ''
as $$
declare
  parent public.pilots%rowtype;
  actor uuid := public.get_current_user_id();
  child_id uuid := gen_random_uuid();
begin
  select * into parent from public.pilots where id = parent_id and deleted_at is null;
  if not found then raise exception 'Pilot not found.'; end if;
  insert into public.pilots (
    id, round_one_pilot_id, pilot_name, pilot_type, pilot_objective, created_by_user_id,
    pilot_owner_user_id, research_assistant_user_id, agronomist_user_id, rd_head_user_id,
    rsm_user_id, region_id, institution_id, dealer_id, farmer_lead_id,
    farmer_name_snapshot, farmer_mobile_snapshot, state, district, taluk, village,
    location_or_cluster_name, gps_latitude, gps_longitude, crop, other_crop,
    pilot_area_acres, control_area_acres, irrigation_type, water_source, soil_type,
    treatment_plot_description, control_plot_description, control_available,
    control_farmer_same, control_crop_same, control_irrigation_same, comparison_method,
    product_model, monitoring_frequency, business_sector
  ) values (
    child_id, parent.id, parent.pilot_name || ' (Round 2)', parent.pilot_type, parent.pilot_objective, actor,
    actor, parent.research_assistant_user_id, parent.agronomist_user_id, parent.rd_head_user_id,
    parent.rsm_user_id, parent.region_id, parent.institution_id, parent.dealer_id, parent.farmer_lead_id,
    parent.farmer_name_snapshot, parent.farmer_mobile_snapshot, parent.state, parent.district, parent.taluk, parent.village,
    parent.location_or_cluster_name, parent.gps_latitude, parent.gps_longitude, parent.crop, parent.other_crop,
    parent.pilot_area_acres, parent.control_area_acres, parent.irrigation_type, parent.water_source, parent.soil_type,
    parent.treatment_plot_description, parent.control_plot_description, parent.control_available,
    parent.control_farmer_same, parent.control_crop_same, parent.control_irrigation_same, parent.comparison_method,
    parent.product_model, parent.monitoring_frequency, parent.business_sector
  );
  return child_id;
end;
$$;
revoke all on function public.start_pilot_round_two(uuid) from public, anon;
grant execute on function public.start_pilot_round_two(uuid) to authenticated;
