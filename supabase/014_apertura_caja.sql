-- ════════════════════════════════════════════════════════════════
--  014 — Apertura de caja (fondo inicial)
--  Al empezar el turno, recepción registra el efectivo con el que abre
--  (sencillo para dar cambio). Al cerrar: efectivo esperado = fondo inicial
--  + efectivo cobrado.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create table if not exists public.cash_openings (
  id         uuid primary key default gen_random_uuid(),
  day        date not null,
  opened_by  uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  amount     numeric(10,2) not null default 0 check (amount >= 0),
  note       text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (day, opened_by)                                   -- una apertura por persona y día (se puede corregir)
);
create index if not exists cash_openings_day_idx on public.cash_openings(day);

alter table public.cash_openings enable row level security;

-- Cada trabajador ve su apertura; propietario/admin ven todas
drop policy if exists cash_openings_select on public.cash_openings;
create policy cash_openings_select on public.cash_openings for select
  using (public.is_owner() or opened_by = auth.uid());

drop policy if exists cash_openings_insert on public.cash_openings;
create policy cash_openings_insert on public.cash_openings for insert
  with check (public.is_staff() and opened_by = auth.uid());

-- Corregir el fondo: solo quien abrió (o propietario/admin)
drop policy if exists cash_openings_update on public.cash_openings;
create policy cash_openings_update on public.cash_openings for update
  using (opened_by = auth.uid() or public.is_owner()) with check (opened_by = auth.uid() or public.is_owner());

drop policy if exists cash_openings_delete on public.cash_openings;
create policy cash_openings_delete on public.cash_openings for delete
  using (public.is_owner());

grant select, insert, update, delete on public.cash_openings to authenticated;
grant all on public.cash_openings to service_role;
revoke all on public.cash_openings from anon;

-- El cierre guarda con qué fondo se calculó el efectivo esperado
alter table public.cash_closures add column if not exists cash_opening numeric(10,2) not null default 0;

notify pgrst, 'reload schema';
