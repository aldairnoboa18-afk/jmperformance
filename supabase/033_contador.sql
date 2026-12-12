-- ════════════════════════════════════════════════════════════════
--  033 — Rol "contador" + apartado Contabilidad
--  El contador SOLO puede LEER lo contable: pagos, egresos, cierres y
--  aperturas de caja, anulaciones, correcciones y comprobantes, más los
--  datos básicos de los clientes (nombre/cédula) para los libros.
--  No puede cobrar, editar, ver el torniquete ni las asistencias.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
alter type public.user_role add value if not exists 'contador';

-- propietario/admin/contador (activos): pueden leer la contabilidad
create or replace function public.is_accounting()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role()::text in ('contador','propietario','admin'), false)
$$;
revoke execute on function public.is_accounting() from public, anon;
grant execute on function public.is_accounting() to authenticated;

drop policy if exists payments_select_contab        on public.payments;
drop policy if exists expenses_select_contab        on public.expenses;
drop policy if exists cash_closures_select_contab   on public.cash_closures;
drop policy if exists cash_openings_select_contab   on public.cash_openings;
drop policy if exists payment_voids_select_contab   on public.payment_voids;
drop policy if exists payment_edits_select_contab   on public.payment_edits;
drop policy if exists payment_proofs_select_contab  on public.payment_proofs;
drop policy if exists profiles_select_contab        on public.profiles;

create policy payments_select_contab       on public.payments       for select using (public.is_accounting());
create policy expenses_select_contab       on public.expenses       for select using (public.is_accounting());
create policy cash_closures_select_contab  on public.cash_closures  for select using (public.is_accounting());
create policy cash_openings_select_contab  on public.cash_openings  for select using (public.is_accounting());
create policy payment_voids_select_contab  on public.payment_voids  for select using (public.is_accounting());
create policy payment_edits_select_contab  on public.payment_edits  for select using (public.is_accounting());
create policy payment_proofs_select_contab on public.payment_proofs for select using (public.is_accounting());
create policy profiles_select_contab       on public.profiles       for select using (public.is_accounting());

notify pgrst, 'reload schema';
