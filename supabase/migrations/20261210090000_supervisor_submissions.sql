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
  on public.supervisor_submissions for insert to anon
  with check (true);

create policy "Active admins can read contact submissions"
  on public.supervisor_submissions for select to authenticated
  using ((select public.is_admin()));
