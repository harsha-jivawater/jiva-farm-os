-- New inbox and protection ship in one migration, with no unguarded interval.
create table public.supervisor_submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  inquiry_type text not null check (inquiry_type in ('farmer', 'industry', 'researcher')),
  fields jsonb not null check (
    jsonb_typeof(fields) = 'object' and fields <> '{}'::jsonb
    and octet_length(fields::text) <= 16384
    and not jsonb_path_exists(fields, '$.* ? (@.type() != "string")')
  )
);

create index supervisor_submissions_created_at_idx
  on public.supervisor_submissions (created_at desc, id desc);
alter table public.supervisor_submissions enable row level security;
revoke all on public.supervisor_submissions from public, anon, authenticated;
grant insert (inquiry_type, fields) on public.supervisor_submissions to anon;
grant select on public.supervisor_submissions to authenticated;
create policy "Public contact form can submit"
  on public.supervisor_submissions for insert to anon with check (true);
create policy "Active admins can read contact submissions"
  on public.supervisor_submissions for select to authenticated
  using ((select public.is_admin()));

-- Protect the existing anonymous INSERT contract at the database boundary.
-- Shared counters deliberately do not trust client-supplied IP headers.
create schema contact_submission_security;
revoke all on schema contact_submission_security from public, anon, authenticated;

create table contact_submission_security.rate_limit (
  id boolean primary key default true check (id),
  minute_start timestamptz not null,
  minute_count integer not null,
  hour_start timestamptz not null,
  hour_count integer not null
);
alter table contact_submission_security.rate_limit enable row level security;
revoke all on contact_submission_security.rate_limit from public, anon, authenticated;

create function contact_submission_security.guard_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  submission_time timestamptz := clock_timestamp();
  counts contact_submission_security.rate_limit%rowtype;
begin
  -- The single counter row serializes concurrent inserts, including bulk requests.
  -- Rolling windows begin with the first accepted request, not a wall-clock boundary.
  insert into contact_submission_security.rate_limit as limits
    (id, minute_start, minute_count, hour_start, hour_count)
  values (true, submission_time, 1, submission_time, 1)
  on conflict (id) do update set
    minute_start = case when limits.minute_start <= submission_time - interval '1 minute' then submission_time else limits.minute_start end,
    minute_count = case when limits.minute_start <= submission_time - interval '1 minute' then 1 else limits.minute_count + 1 end,
    hour_start = case when limits.hour_start <= submission_time - interval '1 hour' then submission_time else limits.hour_start end,
    hour_count = case when limits.hour_start <= submission_time - interval '1 hour' then 1 else limits.hour_count + 1 end
  returning * into counts;

  if counts.minute_count > 10 or counts.hour_count > 100 then
    raise sqlstate 'PT429' using message = 'Too many contact submissions. Please wait and try again later.';
  end if;
  return new;
end;
$$;
revoke all on function contact_submission_security.guard_insert() from public, anon, authenticated;

create trigger guard_contact_submission_insert
before insert on public.supervisor_submissions
for each row execute function contact_submission_security.guard_insert();
