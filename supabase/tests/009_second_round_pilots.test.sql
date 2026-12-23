begin;
set local search_path = public, extensions;
select plan(10);

insert into public.users(id, full_name, email, role, must_change_password)
values
 ('90000000-0000-4000-8000-000000000001','Round test RA','round-ra@jivawater.com','Research Assistant',false),
 ('90000000-0000-4000-8000-000000000002','Round test Agronomist','round-agro@jivawater.com','Agronomist',false),
 ('90000000-0000-4000-8000-000000000003','Round test RD','round-rd@jivawater.com','R&D Head',false);
insert into public.regions (id, region_name, state, fy_start_date, fy_end_date)
values ('90000000-0000-4000-8000-000000000011','Round test region','Tamil Nadu','2026-04-01','2027-03-31');
insert into public.farmer_leads(rsm_user_id,region_id,id,lead_source,created_by_user_id,owner_user_id,farmer_name,mobile_number,state,district,village,primary_crop,irrigation_type,next_action_date)
values ('90000000-0000-4000-8000-000000000003','90000000-0000-4000-8000-000000000011','90000000-0000-4000-8000-000000000010','Website','90000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000001','Round test farmer','9876543289','Tamil Nadu','Test','Test','Coconut','Drip',current_date);
insert into public.pilots(id,pilot_name,pilot_type,pilot_objective,created_by_user_id,pilot_owner_user_id,research_assistant_user_id,farmer_lead_id,farmer_name_snapshot,farmer_mobile_snapshot,state,district,village,crop,pilot_area_acres,control_area_acres,irrigation_type,treatment_plot_description,control_plot_description,comparison_method,product_model)
values ('90000000-0000-4000-8000-000000000020','Round test pilot','Farmer Validation Pilot','Test','90000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000001','90000000-0000-4000-8000-000000000010','Round test farmer','9876543289','Tamil Nadu','Test','Test','Coconut',1,1,'Drip','Treatment','Control','Historical Baseline','Vipasa');

insert into public.planned_pilot_visits (pilot_id, visit_number, planned_visit_date, visit_purpose, assigned_user_id, visit_type, created_by_user_id)
values ('90000000-0000-4000-8000-000000000020',1,current_date,'Round 1 visit','90000000-0000-4000-8000-000000000001','Crop Stage Visit','90000000-0000-4000-8000-000000000001');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"90000000-0000-4000-8000-000000000001","email":"round-ra@jivawater.com","role":"authenticated"}',true);
select throws_ok($$select public.start_pilot_round_two('90000000-0000-4000-8000-000000000020')$$,'P0001','Select a closed Round 1 pilot.','open pilots cannot start a second round');
reset role;
update public.pilots set pilot_status='Closed - Inconclusive' where id='90000000-0000-4000-8000-000000000020';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"90000000-0000-4000-8000-000000000002","email":"round-agro@jivawater.com","role":"authenticated"}',true);
select throws_ok($$select public.start_pilot_round_two('90000000-0000-4000-8000-000000000020')$$,'P0001','You do not have permission to start Round 2 for this pilot.','unassigned Agronomist cannot create Round 2');
select set_config('request.jwt.claims','{"sub":"90000000-0000-4000-8000-000000000001","email":"round-ra@jivawater.com","role":"authenticated"}',true);
select lives_ok($$select public.start_pilot_round_two('90000000-0000-4000-8000-000000000020')$$,'assigned RA can create Round 2');
select is((select farmer_lead_id::text from public.pilots where round_one_pilot_id='90000000-0000-4000-8000-000000000020'),'90000000-0000-4000-8000-000000000010','rounds share the same farmer');
select is((select pilot_status::text from public.pilots where round_one_pilot_id='90000000-0000-4000-8000-000000000020'),'Planned','new round starts planned');
select throws_ok($$select public.start_pilot_round_two('90000000-0000-4000-8000-000000000020')$$,'23505',null,'duplicate Round 2 is rejected');
select is((select count(*) from public.planned_pilot_visits v join public.pilots p on p.id=v.pilot_id where p.round_one_pilot_id='90000000-0000-4000-8000-000000000020'),0::bigint,'Round 2 starts with no planned visits');
reset role;
select is((select count(*) from public.planned_pilot_visits where pilot_id='90000000-0000-4000-8000-000000000020'),1::bigint,'Round 1 keeps its original visit');
delete from public.pilots where round_one_pilot_id='90000000-0000-4000-8000-000000000020';
update public.pilots set agronomist_user_id='90000000-0000-4000-8000-000000000002' where id='90000000-0000-4000-8000-000000000020';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"90000000-0000-4000-8000-000000000002","email":"round-agro@jivawater.com","role":"authenticated"}',true);
select lives_ok($$select public.start_pilot_round_two('90000000-0000-4000-8000-000000000020')$$,'assigned Agronomist can create Round 2');
reset role;
delete from public.pilots where round_one_pilot_id='90000000-0000-4000-8000-000000000020';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"90000000-0000-4000-8000-000000000003","email":"round-rd@jivawater.com","role":"authenticated"}',true);
select lives_ok($$select public.start_pilot_round_two('90000000-0000-4000-8000-000000000020')$$,'R&D Head can create Round 2');
reset role;
select * from finish();
rollback;
