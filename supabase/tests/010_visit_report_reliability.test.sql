begin;
set local search_path = public, extensions;
select plan(11);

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


insert into public.planned_pilot_visits (pilot_id, visit_number, planned_visit_date, visit_purpose, assigned_user_id, visit_type, created_by_user_id)
values ('90000000-0000-4000-8000-000000000020',2,current_date,'Second visit','90000000-0000-4000-8000-000000000001','Crop Stage Visit','90000000-0000-4000-8000-000000000001');

set local role authenticated;
set local statement_timeout = '8s';
select set_config('request.jwt.claims','{"sub":"90000000-0000-4000-8000-000000000001","email":"round-ra@jivawater.com","role":"authenticated"}',true);

select is(public.get_visible_planned_visit_counts(current_date,p_q=>'Round test pilot')->>'total','2','filtered planned visit count');
select is(public.get_visible_planned_visit_counts(current_date,p_q=>'Round test pilot')->>'pendingReport','2','both visits need reports initially');

create function pg_temp.submit_report(visit_number int, report_id uuid)
returns jsonb language sql as $$
  select public.save_pilot_visit_report(jsonb_build_object(
    'id', report_id,
    'pilot_id', '90000000-0000-4000-8000-000000000020',
    'planned_pilot_visit_id', v.id,
    'report_date', current_date,
    'report_type', 'Pilot Monitoring Visit Report',
    'report_status', 'Submitted',
    'submitted_by_user_id', '90000000-0000-4000-8000-000000000001',
    'report_title', 'Monitoring report',
    'report_summary', 'Test observation',
    'issue_observed', false,
    'approved_for_partner_sharing', false,
    'report_link', '',
    'parameter_observations', '{}'::jsonb
  ), 'Monitoring Visit')
  from public.planned_pilot_visits v
  where v.pilot_id = '90000000-0000-4000-8000-000000000020' and v.visit_number = $1;
$$;

select is(pg_temp.submit_report(1, '90000000-0000-4000-8000-000000000031')->>'id','90000000-0000-4000-8000-000000000031','first report returns its exact ID');
select is(pg_temp.submit_report(2, '90000000-0000-4000-8000-000000000032')->>'id','90000000-0000-4000-8000-000000000032','second same-day report returns its own ID');
select is(pg_temp.submit_report(2, '90000000-0000-4000-8000-000000000032')->>'created','false','replaying the same submission returns the saved report');
select is(pg_temp.submit_report(2, '90000000-0000-4000-8000-000000000033')->>'id','90000000-0000-4000-8000-000000000032','a fresh form retry for the same visit returns the saved report');
select is(public.get_visible_planned_visit_counts(current_date,p_q=>'Round test pilot')->>'completed','2','completed visits are counted after saving');
select is((select count(*) from public.pilot_visits v join public.visit_reports r on r.id=v.visit_report_id and r.pilot_visit_id=v.id where v.pilot_id='90000000-0000-4000-8000-000000000020'),2::bigint,'each visit has its own report and retry creates no extra linked visit');
reset role;
insert into public.users(id,full_name,email,role,must_change_password)
values ('90000000-0000-4000-8000-000000000004','Dispatch QA','dispatch-visit-qa@jivawater.com','Stock / Dispatch',false);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"90000000-0000-4000-8000-000000000004","email":"dispatch-visit-qa@jivawater.com","role":"authenticated"}',true);
select is((select count(*) from public.pilots where id='90000000-0000-4000-8000-000000000020'),1::bigint,'dispatch can look up an active pilot');
select is((select count(*) from public.pilot_visits where pilot_id='90000000-0000-4000-8000-000000000020'),0::bigint,'dispatch lookup does not grant visit access');
reset role;
update public.pilots set pilot_status='Closed - Inconclusive' where id='90000000-0000-4000-8000-000000000020';
set local role authenticated;
select is((select count(*) from public.pilots where id='90000000-0000-4000-8000-000000000020'),0::bigint,'dispatch cannot look up a closed pilot');
reset role;
select * from finish();
rollback;
