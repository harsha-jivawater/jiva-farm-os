-- Evaluate stable, zero-argument identity helpers once per statement.
-- Keep every row-dependent predicate, policy role and write rule unchanged.
set local lock_timeout = '3s';
alter policy dealers_select_accounts_dispatch_destination_lookup on public.dealers using (((select public.is_accounts()) AND (deleted_at IS NULL)));
alter policy dealers_select_agronomist_secondary_ra_leads on public.dealers using (((select public.is_agronomist()) AND (EXISTS ( SELECT 1
   FROM farmer_leads fl
  WHERE ((fl.linked_dealer_id = dealers.id) AND (fl.deleted_at IS NULL) AND research_assistant_reports_to_current_user(fl.created_by_user_id))))));
alter policy dealers_select_hr_legal on public.dealers using ((select public.is_hr_legal()));
alter policy dealers_select_internal_scope on public.dealers using (((select public.is_admin()) OR (select public.is_management()) OR (select public.is_sales_head()) OR (select public.is_rd_head()) OR ((select public.is_rsm()) AND ((rsm_user_id = (select public.get_current_user_id())) OR (region_id = (select public.current_region_id())) OR (state = (select public.current_state())))) OR ((select public.is_salesperson()) AND (region_id = (select public.current_region_id()))) OR ((select public.is_agronomist()) AND (EXISTS ( SELECT 1
   FROM (farmer_leads fl
     JOIN users u ON ((u.id = fl.created_by_user_id)))
  WHERE ((fl.linked_dealer_id = dealers.id) AND (fl.deleted_at IS NULL) AND (u.role = 'Research Assistant'::user_role) AND (u.reports_to_user_id = (select public.get_current_user_id())) AND (u.is_active IS TRUE)))))));
alter policy dealers_select_stock_dispatch_destination_lookup on public.dealers using (((select public.is_stock_dispatch()) AND (deleted_at IS NULL)));
alter policy devices_select_agronomist_all on public.devices using ((select public.is_agronomist()));
alter policy devices_select_agronomist_secondary_ra_links on public.devices using (((select public.is_agronomist()) AND ((EXISTS ( SELECT 1
   FROM farmer_leads fl
  WHERE ((fl.id = devices.linked_farmer_lead_id) AND (fl.deleted_at IS NULL) AND research_assistant_reports_to_current_user(fl.created_by_user_id)))) OR (EXISTS ( SELECT 1
   FROM (installations i
     JOIN farmer_leads fl ON ((fl.id = i.farmer_lead_id)))
  WHERE (((i.id = devices.linked_installation_id) OR (i.device_id = devices.id)) AND (i.deleted_at IS NULL) AND (fl.deleted_at IS NULL) AND research_assistant_reports_to_current_user(fl.created_by_user_id)))))));
alter policy devices_select_internal_scope on public.devices using (((select public.is_admin()) OR (select public.is_management()) OR (select public.is_sales_head()) OR (select public.is_rd_head()) OR (select public.is_accounts()) OR (select public.is_stock_dispatch()) OR ((select public.is_rsm()) AND ((EXISTS ( SELECT 1
   FROM farmer_leads fl
  WHERE ((fl.id = devices.linked_farmer_lead_id) AND ((fl.rsm_user_id = (select public.get_current_user_id())) OR (fl.region_id = (select public.current_region_id())) OR (fl.state = (select public.current_state())))))) OR (EXISTS ( SELECT 1
   FROM dealers d
  WHERE ((d.id = devices.linked_dealer_id) AND ((d.rsm_user_id = (select public.get_current_user_id())) OR (d.region_id = (select public.current_region_id())) OR (d.state = (select public.current_state())))))) OR (EXISTS ( SELECT 1
   FROM installations i
  WHERE ((i.device_id = devices.id) AND ((i.rsm_user_id = (select public.get_current_user_id())) OR (i.region_id = (select public.current_region_id())) OR (i.state = (select public.current_state())))))) OR (EXISTS ( SELECT 1
   FROM dispatches dp
  WHERE ((dp.device_id = devices.id) AND (dp.destination_state = (select public.current_state()))))) OR (EXISTS ( SELECT 1
   FROM dispatches dp
  WHERE ((dp.id = devices.linked_dispatch_id) AND (dp.destination_state = (select public.current_state()))))) OR ((device_status = ANY (ARRAY['In Warehouse'::device_status, 'Reserved'::device_status])) AND (current_holder_type = 'Warehouse'::holder_type) AND (linked_installation_id IS NULL) AND ((current_state = (select public.current_state())) OR (current_state IS NULL))))) OR ((select public.is_agronomist()) AND ((EXISTS ( SELECT 1
   FROM (farmer_leads fl
     JOIN users u ON ((u.id = fl.created_by_user_id)))
  WHERE ((fl.id = devices.linked_farmer_lead_id) AND (fl.deleted_at IS NULL) AND (u.role = 'Research Assistant'::user_role) AND (u.reports_to_user_id = (select public.get_current_user_id())) AND (u.is_active IS TRUE)))) OR (EXISTS ( SELECT 1
   FROM ((installations i
     JOIN farmer_leads fl ON ((fl.id = i.farmer_lead_id)))
     JOIN users u ON ((u.id = fl.created_by_user_id)))
  WHERE (((i.id = devices.linked_installation_id) OR (i.device_id = devices.id)) AND (i.deleted_at IS NULL) AND (fl.deleted_at IS NULL) AND (u.role = 'Research Assistant'::user_role) AND (u.reports_to_user_id = (select public.get_current_user_id())) AND (u.is_active IS TRUE))))))));
alter policy viewer_select_dealers_read_only on public.dealers using ((select public.is_viewer()));
alter policy viewer_select_devices_read_only on public.devices using ((select public.is_viewer()));
