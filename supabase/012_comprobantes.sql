-- ════════════════════════════════════════════════════════════════
--  012 — Comprobantes guardados en el sistema
--  · Recepción puede adjuntar la captura de la transferencia / DeUna al
--    registrar un pago (cobro en recepción, renovación o nuevo cliente).
--  · Junto con los comprobantes que suben los clientes desde su cuenta
--    (payment_requests), todo queda guardado y se puede buscar en caso de reclamo.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create table if not exists public.payment_proofs (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid not null references public.payments(id) on delete cascade,
  member_id   uuid references public.profiles(id) on delete cascade,
  reference   text not null default '',                 -- n.º de comprobante (opcional)
  proof       text not null,                            -- imagen comprimida (data:image/jpeg;base64,...)
  created_by  uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists payment_proofs_payment_idx on public.payment_proofs(payment_id);
create index if not exists payment_proofs_member_idx  on public.payment_proofs(member_id);

alter table public.payment_proofs enable row level security;

-- Recepción/propietario ven todos; el cliente ve los suyos
drop policy if exists payment_proofs_select on public.payment_proofs;
create policy payment_proofs_select on public.payment_proofs for select
  using (member_id = auth.uid() or public.is_staff());

-- Solo el personal que cobra puede adjuntar, y queda a su nombre
drop policy if exists payment_proofs_insert on public.payment_proofs;
create policy payment_proofs_insert on public.payment_proofs for insert
  with check (public.is_staff() and created_by = auth.uid() and length(proof) < 1500000);

-- Borrar: solo propietario/admin (si se anula el pago se borra solo)
drop policy if exists payment_proofs_delete on public.payment_proofs;
create policy payment_proofs_delete on public.payment_proofs for delete
  using (public.is_owner());

grant select, insert, delete on public.payment_proofs to authenticated;
grant all on public.payment_proofs to service_role;
revoke all on public.payment_proofs from anon;

notify pgrst, 'reload schema';
