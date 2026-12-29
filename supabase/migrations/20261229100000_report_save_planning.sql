-- Single-record saves expand nested read policies. Avoid compiling their
-- expression trees on each request. Keep invoker privileges and all RLS.
alter function public.save_pilot_visit_report(jsonb, public.visit_type) set jit = off;
