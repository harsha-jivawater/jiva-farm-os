insert into public.users (id, full_name, email, role, must_change_password) values ('b0000000-0000-4000-8000-000000000001','Test 1','performance-1@jivawater.com','Admin',false),('b0000000-0000-4000-8000-000000000002','Test 2','performance-2@jivawater.com','Sales Head',false),('b0000000-0000-4000-8000-000000000003','Test 3','performance-3@jivawater.com','Management',false),('b0000000-0000-4000-8000-000000000004','Test 4','performance-4@jivawater.com','Accounts',false),('b0000000-0000-4000-8000-000000000005','Test 5','performance-5@jivawater.com','Stock / Dispatch',false),('b0000000-0000-4000-8000-000000000006','Test 6','performance-6@jivawater.com','R&D Head',false),('b0000000-0000-4000-8000-000000000007','Test 7','performance-7@jivawater.com','Agronomist',false),('b0000000-0000-4000-8000-000000000008','Test 8','performance-8@jivawater.com','RSM',false),('b0000000-0000-4000-8000-000000000009','Test 9','performance-9@jivawater.com','Salesperson',false),('b0000000-0000-4000-8000-000000000010','Test 10','performance-10@jivawater.com','Research Assistant',false),('b0000000-0000-4000-8000-000000000011','Test 11','performance-11@jivawater.com','Viewer',false),('b0000000-0000-4000-8000-000000000012','Test 12','performance-12@jivawater.com','Designer',false),('b0000000-0000-4000-8000-000000000013','Test 13','performance-13@jivawater.com','RSM',false),('b0000000-0000-4000-8000-000000000014','Test 14','performance-14@jivawater.com','Salesperson',false),('b0000000-0000-4000-8000-000000000015','Test 15','performance-15@jivawater.com','Research Assistant',false),('b0000000-0000-4000-8000-000000000016','Test 16','performance-16@jivawater.com','Designer',false),('b0000000-0000-4000-8000-000000000017','Test 17','performance-17@jivawater.com','Research Assistant',false),('b0000000-0000-4000-8000-000000000018','Test 18','performance-18@jivawater.com','Salesperson',false),('b0000000-0000-4000-8000-000000000019','Test 19','performance-19@jivawater.com','Admin',false),('b0000000-0000-4000-8000-000000000020','Test 20','performance-20@jivawater.com','HR & Legal',false);
insert into public.regions (id, region_name, state, rsm_user_id, fy_start_date, fy_end_date) values
  ('b0000000-0000-4000-8000-000000000100', 'Performance Tamil Nadu', 'Tamil Nadu', 'b0000000-0000-4000-8000-000000000008', '2026-04-01', '2027-03-31'),
  ('b0000000-0000-4000-8000-000000000101', 'Performance Karnataka', 'Karnataka', 'b0000000-0000-4000-8000-000000000013', '2026-04-01', '2027-03-31');
update public.users set state = 'Tamil Nadu', region_id = 'b0000000-0000-4000-8000-000000000100'
  where email like 'performance-%@jivawater.com';
update public.users set state = 'Karnataka', region_id = 'b0000000-0000-4000-8000-000000000101'
  where id in ('b0000000-0000-4000-8000-000000000013', 'b0000000-0000-4000-8000-000000000014', 'b0000000-0000-4000-8000-000000000015');
update public.users set reports_to_user_id = 'b0000000-0000-4000-8000-000000000007' where id = 'b0000000-0000-4000-8000-000000000010';
update public.users set secondary_role = 'Viewer' where id = 'b0000000-0000-4000-8000-000000000016';
update public.users set secondary_role = 'Agronomist' where id = 'b0000000-0000-4000-8000-000000000017';
update public.users set secondary_role = 'Research Assistant' where id = 'b0000000-0000-4000-8000-000000000018';
update public.users set is_active = false where id = 'b0000000-0000-4000-8000-000000000019';
insert into public.farmer_leads (lead_code, lead_source, created_by_user_id, owner_user_id,
  region_id, rsm_user_id, farmer_name, mobile_number, state, district, village,
  primary_crop, irrigation_type, next_action_date)
select 'PERF-' || g, 'Website',
  case when g <= 500 then 'b0000000-0000-4000-8000-000000000010'::uuid else 'b0000000-0000-4000-8000-000000000015'::uuid end,
  case when g <= 500 then 'b0000000-0000-4000-8000-000000000009'::uuid else 'b0000000-0000-4000-8000-000000000014'::uuid end,
  case when g <= 500 then 'b0000000-0000-4000-8000-000000000100'::uuid else 'b0000000-0000-4000-8000-000000000101'::uuid end,
  case when g <= 500 then 'b0000000-0000-4000-8000-000000000008'::uuid else 'b0000000-0000-4000-8000-000000000013'::uuid end,
  'Performance Farmer ' || g, '99999' || lpad(g::text, 5, '0'),
  case when g <= 500 then 'Tamil Nadu' else 'Karnataka' end,
  'Test district', 'Test village', 'Coconut', 'Drip', current_date
from generate_series(1, 2000) g;
insert into public.pilots (pilot_name, pilot_type, pilot_objective,
  created_by_user_id, pilot_owner_user_id, research_assistant_user_id, agronomist_user_id,
  farmer_lead_id, farmer_name_snapshot, farmer_mobile_snapshot, state, district, village,
  crop, pilot_area_acres, control_area_acres, irrigation_type,
  treatment_plot_description, control_plot_description, comparison_method, product_model)
select 'Performance pilot ' || lead_code, 'Farmer Validation Pilot', 'Local performance test',
  created_by_user_id, created_by_user_id, created_by_user_id,
  case when state = 'Tamil Nadu' then 'b0000000-0000-4000-8000-000000000007'::uuid else null end,
  id, farmer_name, mobile_number, state, district, village,
  'Coconut', 1, 1, 'Drip', 'Test treatment', 'Test control', 'Historical Baseline', 'Vipasa'
from public.farmer_leads where lead_code like 'PERF-%';
update public.farmer_leads fl set linked_pilot_id = p.id
  from public.pilots p where p.farmer_lead_id = fl.id and p.pilot_name like 'Performance pilot%';
insert into public.planned_pilot_visits (pilot_id, visit_number, planned_visit_date,
  visit_purpose, assigned_user_id, visit_type, created_by_user_id)
select id, g, current_date + g - 2, 'Test visit', research_assistant_user_id,
  'Crop Stage Visit', created_by_user_id
from public.pilots cross join generate_series(1, 3) g where pilot_name like 'Performance pilot%';
insert into public.dealers(dealer_name,contact_number,dealer_type,created_by_user_id,dealer_owner_user_id,rsm_user_id,region_id,state,district,next_action_date)
select 'Test '||g, (8765400000+g)::text,'Distributor',rsm_user_id,rsm_user_id,rsm_user_id,id,state,'Test district',current_date
from regions cross join generate_series(1,5000) g where region_name='Performance Tamil Nadu';
