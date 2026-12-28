-- Match open queue ordering so pagination does not repeatedly sort all items.
create index work_items_open_queue_order on public.work_items (due_at asc nulls last, created_at desc, id) where status='Open';

-- Agronomists already see nondeleted planned visits in can_read_work_item.
-- Evaluate membership as a set while retaining planned visit RLS.
alter policy work_items_select_read_model_shadow on public.work_items using (
 case
 when (select c.is_admin from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 when category in ('sales','pilots') and (select c.is_management from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 when category='sales' and (select c.is_sales_head from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 when category='pilots' and (select c.is_rd_head from public.current_work_item_user_context() c where c.user_id is not null limit 1) then true
 when category='pilots' and source_table='planned_pilot_visits'
   and (select c.is_agronomist from public.current_work_item_user_context() c where c.user_id is not null limit 1)
 then source_id in (select v.id from public.planned_pilot_visits v where v.deleted_at is null)
 else public.can_read_work_item(category,action_type,source_table,source_id,assignee_user_id,rsm_user_id,region_id,state)
 end
);
