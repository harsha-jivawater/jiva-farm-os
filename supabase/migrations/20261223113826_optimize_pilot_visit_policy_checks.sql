-- Short, indexed report saves do not benefit from compiling nested policy queries.
alter function public.save_pilot_visit_report(jsonb, public.visit_type) set jit = off;
