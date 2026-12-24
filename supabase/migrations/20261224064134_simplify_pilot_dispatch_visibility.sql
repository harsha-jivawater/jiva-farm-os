-- The two permissive authenticated SELECT policies were A AND EXISTS(d)
-- and A AND NOT EXISTS(d). Their union is A. Avoid expanding dispatch
-- policies repeatedly when planning nested pilot/visit permission checks.
alter policy pilots_select_stock_dispatch_dispatch_lookup on public.pilots
using (
  public.is_stock_dispatch()
  and deleted_at is null
  and coalesce(pilot_status::text, '') not in (
    'Cancelled', 'Closed - Successful', 'Closed - Failed', 'Closed - Inconclusive'
  )
);
comment on policy pilots_select_stock_dispatch_dispatch_lookup on public.pilots is
  'Stock / Dispatch can look up active pilot destinations for creation and editing, with or without an existing dispatch.';
drop policy pilots_select_stock_dispatch_attached_dispatch_lookup on public.pilots;
