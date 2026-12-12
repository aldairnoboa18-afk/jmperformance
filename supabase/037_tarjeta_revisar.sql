-- 037 — Pagos con tarjeta (PayPhone) "por revisar"
-- El pago ya se registró solo y la membresía ya está activa; recepción solo confirma que lo vio en el panel de PayPhone.
alter table public.orders add column if not exists reviewed_by uuid references public.profiles(id) on delete set null;
alter table public.orders add column if not exists reviewed_at timestamptz;
alter table public.orders add column if not exists review_note text;

create or replace function public.order_ack(p_id text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  update orders set reviewed_by = auth.uid(), reviewed_at = now(), review_note = left(nullif(trim(p_note), ''), 300)
   where id = p_id and status = 'paid' and reviewed_at is null;
  if not found then raise exception 'Este pago ya fue revisado'; end if;
end $$;
revoke all on function public.order_ack(text, text) from public, anon;
grant execute on function public.order_ack(text, text) to authenticated;

-- la prueba de Joe del 29/11 (su pago ya se había borrado) no queda por revisar
update public.orders set reviewed_at = now(), review_note = 'Prueba de Joe (pago borrado)' where id = 'JMX2G7JP7B2SU' and reviewed_at is null;
