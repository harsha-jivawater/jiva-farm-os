-- Preserve all row-dependent predicates. Evaluate stable identity helpers once.
alter policy pilots_select_agronomist_all on public.pilots using ((select public.is_agronomist()));
alter policy pilots_select_agronomist_secondary_ra on public.pilots using (((select public.is_agronomist()) AND research_assistant_reports_to_current_user(research_assistant_user_id)));
alter policy pilots_select_phase2_scope on public.pilots using (((select public.is_admin()) OR (select public.is_management()) OR (select public.is_sales_head()) OR (select public.is_rd_head()) OR (pilot_owner_user_id = (select public.get_current_user_id())) OR (research_assistant_user_id = (select public.get_current_user_id())) OR (agronomist_user_id = (select public.get_current_user_id())) OR (rsm_user_id = (select public.get_current_user_id())) OR ((select public.is_rsm()) AND ((rsm_user_id = (select public.get_current_user_id())) OR (region_id = (select public.current_region_id())) OR (state = (select public.current_state())) OR (EXISTS ( SELECT 1
   FROM farmer_leads fl
  WHERE ((fl.id = pilots.farmer_lead_id) AND (fl.deleted_at IS NULL) AND ((fl.rsm_user_id = (select public.get_current_user_id())) OR (fl.region_id = (select public.current_region_id())) OR (fl.state = (select public.current_state())))))))) OR ((select public.is_salesperson()) AND (EXISTS ( SELECT 1
   FROM farmer_leads fl
  WHERE ((fl.id = pilots.farmer_lead_id) AND (fl.deleted_at IS NULL) AND (fl.owner_user_id = (select public.get_current_user_id())))))) OR ((select public.is_research_assistant()) AND (research_assistant_user_id = (select public.get_current_user_id()))) OR ((select public.is_agronomist()) AND ((agronomist_user_id = (select public.get_current_user_id())) OR (EXISTS ( SELECT 1
   FROM users u
  WHERE ((u.id = pilots.research_assistant_user_id) AND (u.role = 'Research Assistant'::user_role) AND (u.reports_to_user_id = (select public.get_current_user_id())) AND (u.is_active IS TRUE))))))));
alter policy pilots_select_stock_dispatch_dispatch_lookup on public.pilots using (((select public.is_stock_dispatch()) AND (deleted_at IS NULL) AND (COALESCE((pilot_status)::text, ''::text) <> ALL (ARRAY['Cancelled'::text, 'Closed - Successful'::text, 'Closed - Failed'::text, 'Closed - Inconclusive'::text]))));
alter policy viewer_select_pilots_read_only on public.pilots using ((select public.is_viewer()));

-- Same first three branches as can_read_work_item, with its full fallback.
alter policy work_items_select_read_model_shadow on public.work_items using (
 case
 when (select c.is_admin from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 when category in ('sales','pilots') and (select c.is_management from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 when category='sales' and (select c.is_sales_head from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 when category='pilots' and (select c.is_rd_head from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 else public.can_read_work_item(category,action_type,source_table,source_id,assignee_user_id,rsm_user_id,region_id,state)
 end
);

-- Keep existing KPI filters, including the correlated staff lookup.
do $migration$
declare
  definition text;
  helper text;
  fields text := '';
begin
  select pg_get_functiondef(p.oid) into strict definition
  from pg_proc p where p.pronamespace = 'public'::regnamespace
    and p.proname = 'get_pilots_page_kpis';
  foreach helper in array array['is_admin','is_management','is_sales_head','is_rd_head',
    'is_viewer','is_research_assistant','is_agronomist','is_rsm','is_salesperson',
    'get_current_user_id','current_region_id','current_state']
  loop
    fields := fields || 'public.' || helper || '() as ' || helper || ',';
    definition := replace(definition, 'public.' || helper || '()', 'staff.' || helper);

  end loop;
  if definition not like '%with scoped as (%from public.pilots p%' then
    raise exception 'Unexpected Pilots KPI structure';
  end if;
  definition := replace(definition, 'with scoped as (',
    'with staff_context as materialized (select ' || rtrim(fields, ',') || '), scoped as (');
  execute replace(definition, 'from public.pilots p', 'from public.pilots p cross join staff_context staff');
end
$migration$;
