-- 036 — Intentos de pago con tarjeta (PayPhone) sin terminar: visibles para recepción
-- Recepción ve las órdenes para escribirle al cliente de inmediato y cobrarle por otro medio.
-- No activa nada por sí sola: si PayPhone no confirmó, el cobro no existe (PayPhone lo reversa a los 5 min).

drop policy if exists orders_select_staff on public.orders;
create policy orders_select_staff on public.orders for select to authenticated using (public.is_staff());

-- Descartar (ya se le atendió / fue una prueba / pagó por otro medio)
create or replace function public.order_dismiss(p_id text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  select full_name into who from profiles where id = auth.uid();
  update orders
     set status = 'canceled',
         error = left('Atendido por ' || coalesce(who, 'recepción') || coalesce(': ' || nullif(trim(p_note), ''), ''), 300)
   where id = p_id
     and (status in ('pending', 'error') or (status = 'processing' and created_at < now() - interval '15 minutes'));
  if not found then raise exception 'La orden ya no está pendiente'; end if;
end $$;
revoke all on function public.order_dismiss(text, text) from public, anon;
grant execute on function public.order_dismiss(text, text) to authenticated;
