-- Cache caller roles once while retaining the row-dependent ownership checks.
alter policy farmer_leads_select_authorized_scope on public.farmer_leads
using (
  (select public.is_agronomist() or public.is_viewer()
    or public.is_admin() or public.is_management() or public.is_sales_head()
    or public.is_rd_head() or public.is_accounts() or public.is_stock_dispatch())
  or (
    (select public.get_current_user_role() = 'Research Assistant')
    and deleted_at is null
    and coalesce(lead_status::text, '') <> all (array['Lost', 'Dropped', 'Parked']::text[])
    and coalesce(funnel_stage::text, '') <> all (array['Lost', 'Dropped', 'Parked']::text[])
    and (
      region_id = public.current_region_id()
      or lower(coalesce(state, '')) = lower(coalesce(public.current_state(), ''))
    )
  )
  or (
    (select public.is_rsm())
    and (
      rsm_user_id = public.get_current_user_id()
      or region_id = public.current_region_id()
      or state = public.current_state()
    )
  )
  or ((select public.is_salesperson()) and owner_user_id = public.get_current_user_id())
  or ((select public.is_research_assistant()) and created_by_user_id = public.get_current_user_id())

);
