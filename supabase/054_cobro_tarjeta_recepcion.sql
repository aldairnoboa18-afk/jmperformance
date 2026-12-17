-- ════════════════════════════════════════════════════════════════
--  054 — Cobro con tarjeta desde recepción (PayPhone, sin datáfono)
--  Recepción escribe un monto (p. ej. la mitad del plan) → se genera un
--  link/QR de PayPhone → el cliente paga en su celular → la orden queda
--  'paid'. NO toca la membresía ni registra el pago sola: recepción guarda
--  el cobro (pago en 2 formas) y la orden se enlaza a ese pago.
-- ════════════════════════════════════════════════════════════════
alter table public.orders add column if not exists kind text not null default 'plan';
alter table public.orders add column if not exists created_by uuid references public.profiles(id) on delete set null;
alter table public.orders add column if not exists payment_id uuid references public.payments(id) on delete set null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_kind_check') then
    alter table public.orders add constraint orders_kind_check check (kind in ('plan', 'cobro'));
  end if;
end $$;

-- Enlazar el cobro aprobado con el pago que registró recepción (queda revisado)
create or replace function public.link_cobro(p_order text, p_payment uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then raise exception 'Sin permiso' using errcode = 'P0001'; end if;
  update orders set payment_id = p_payment, reviewed_by = auth.uid(), reviewed_at = now(),
         review_note = 'Cobro de recepción registrado'
   where id = p_order and kind = 'cobro' and status = 'paid' and payment_id is null;
end $$;
revoke execute on function public.link_cobro(text, uuid) from public, anon;
grant execute on function public.link_cobro(text, uuid) to authenticated;
notify pgrst, 'reload schema';
