begin;
set local search_path = public, extensions;
select no_plan();

select has_table('public', 'supervisor_submissions', 'contact inbox exists');
select ok((select relrowsecurity from pg_class where oid = 'public.supervisor_submissions'::regclass), 'inbox has RLS');
select ok(not has_schema_privilege('anon', 'contact_submission_security', 'usage'), 'anonymous cannot access counter schema');
select ok(not has_table_privilege('authenticated', 'contact_submission_security.rate_limit', 'update'), 'internal users cannot reset limits');
select ok(not has_function_privilege('anon', 'contact_submission_security.guard_insert()', 'execute'), 'guard cannot be invoked as public RPC');

insert into public.users (id, full_name, email, role, secondary_role, is_active, must_change_password) values
('80000000-0000-4000-8000-000000000001', 'Inbox Admin', 'inbox-admin@jivawater.com', 'Admin', null, true, false),
('80000000-0000-4000-8000-000000000002', 'Inbox Viewer', 'inbox-viewer@jivawater.com', 'Viewer', null, true, false),
('80000000-0000-4000-8000-000000000003', 'Inactive Admin', 'inbox-inactive@jivawater.com', 'Admin', null, false, false),
('80000000-0000-4000-8000-000000000004', 'Secondary Admin', 'inbox-secondary@jivawater.com', 'Management', 'Admin', true, false);

set local role anon;
select lives_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('farmer', '{"Name":"Test visitor","Message":"<script>alert(1)</script>"}')$$, 'anonymous visitor can submit string fields');
select throws_ok($$select * from public.supervisor_submissions$$, '42501', null, 'anonymous cannot read inquiries');
select throws_ok($$insert into public.supervisor_submissions(id, inquiry_type, fields) values (gen_random_uuid(), 'farmer', '{"Name":"Test"}')$$, '42501', null, 'anonymous cannot supply IDs');
select throws_ok($$insert into public.supervisor_submissions(created_at, inquiry_type, fields) values (now() - interval '1 year', 'farmer', '{"Name":"Test"}')$$, '42501', null, 'anonymous cannot spoof dates');
select throws_ok($$update public.supervisor_submissions set fields = '{"Name":"Changed"}'$$, '42501', null, 'anonymous cannot edit');
select throws_ok($$delete from public.supervisor_submissions$$, '42501', null, 'anonymous cannot delete');
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('other', '{"Name":"Test"}')$$, '23514', null, 'unknown inquiry type rejected');
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('farmer', '{}')$$, '23514', null, 'empty fields rejected');
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('farmer', '{"Nested":{"value":"test"}}')$$, '23514', null, 'nested values rejected');
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('farmer', jsonb_build_object('Message', repeat('x', 16384)))$$, '23514', null, 'oversized fields rejected');
reset role;
select is((select minute_count from contact_submission_security.rate_limit), 1, 'failed transactions do not consume quota');

select set_config('request.jwt.claims', '{"sub":"80000000-0000-4000-8000-000000000001","email":"inbox-admin@jivawater.com","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.supervisor_submissions), 1::bigint, 'active Admin can read');
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('farmer', '{"Name":"Internal"}')$$, '42501', null, 'Admin inbox is not an insertion API');
select throws_ok($$update public.supervisor_submissions set fields = '{"Name":"Changed"}'$$, '42501', null, 'Admin cannot edit inquiries');
select throws_ok($$delete from public.supervisor_submissions$$, '42501', null, 'Admin cannot delete inquiries');
reset role;
select set_config('request.jwt.claims', '{"sub":"80000000-0000-4000-8000-000000000002","email":"inbox-viewer@jivawater.com","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.supervisor_submissions), 0::bigint, 'non-admin cannot read');
reset role;
select set_config('request.jwt.claims', '{"sub":"80000000-0000-4000-8000-000000000003","email":"inbox-inactive@jivawater.com","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.supervisor_submissions), 0::bigint, 'inactive Admin cannot read');
reset role;
select set_config('request.jwt.claims', '{"sub":"80000000-0000-4000-8000-000000000004","email":"inbox-secondary@jivawater.com","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*) from public.supervisor_submissions), 1::bigint, 'secondary Admin can read');
reset role;

set local role anon;
select lives_ok($$insert into public.supervisor_submissions(inquiry_type, fields) select 'industry', jsonb_build_object('Name', 'Visitor ' || n) from generate_series(1,9) n$$, 'first ten submissions accepted');
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('researcher', '{"Name":"Over limit"}')$$, 'PT429', null, 'eleventh submission is rate limited');
reset role;
select is((select count(*) from public.supervisor_submissions), 10::bigint, 'rejected insert stored no data');
update contact_submission_security.rate_limit set minute_start = clock_timestamp() - interval '2 minutes';
set local role anon;
select lives_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('researcher', '{"Name":"Next minute"}')$$, 'minute window expires');
reset role;
update contact_submission_security.rate_limit set minute_start = clock_timestamp() - interval '2 minutes', hour_count = 100;
set local role anon;
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('researcher', '{"Name":"Over hourly limit"}')$$, 'PT429', null, 'hourly limit survives minute rollover');
reset role;
update contact_submission_security.rate_limit set hour_start = clock_timestamp() - interval '2 hours';
set local role anon;
select lives_ok($$insert into public.supervisor_submissions(inquiry_type, fields) values ('researcher', '{"Name":"Next hour"}')$$, 'hour window expires');
select throws_ok($$insert into public.supervisor_submissions(inquiry_type, fields) select 'farmer', jsonb_build_object('Name', n::text) from generate_series(1,11) n$$, 'PT429', null, 'bulk requests cannot bypass limit');
reset role;
select is((select minute_count from contact_submission_security.rate_limit), 1, 'failed bulk request is atomic');

select * from finish();
rollback;
