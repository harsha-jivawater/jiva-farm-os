-- Single-record saves expand nested read policies. Avoid compiling their
-- expression trees on each request. Keep invoker privileges and all RLS.
alter function public.save_pilot_visit_report(jsonb, public.visit_type) set jit = off;
-- Report and visit links are point lookups. Prefer primary-key probes to
-- building full-table membership sets for the nested visibility tests.
alter function public.save_pilot_visit_report(jsonb, public.visit_type) set enable_seqscan = off;
alter function public.save_pilot_visit_report(jsonb, public.visit_type) set plan_cache_mode = force_custom_plan;
