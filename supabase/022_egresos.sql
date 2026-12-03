-- ════════════════════════════════════════════════════════════════
--  022 — Egresos (gastos del gimnasio)
--  · Recepción registra lo que se gasta en el día (papel higiénico, limpieza,
--    agua, una cola, etc.). Los gastos pagados en EFECTIVO salen de la caja:
--    el efectivo esperado al cerrar = fondo + efectivo cobrado − gastos en efectivo.
--  · El propietario ve todos los gastos por día, mes y año, por categoría.
--  · Recepción ve y corrige solo sus gastos de hoy; el propietario, todos.
--  · Cada gasto avisa al propietario en el celular.
--  · Adelantos y pagos de sueldo quedan a nombre del trabajador, para saber cuánto
--    se le adelantó al momento de pagarle el sueldo.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

create table if not exists public.expenses (
  id          uuid primary key default gen_random_uuid(),
  day         date not null default ((now() at time zone 'America/Guayaquil')::date),
  amount      numeric(10,2) not null check (amount > 0),
  category    text not null default 'Otros',
  description text not null,
  method      text not null default 'Efectivo',     -- Efectivo (sale de la caja) · Transferencia · Tarjeta · Otro
  reference   text not null default '',             -- n.º de factura o comprobante (opcional)
  proof       text not null default '',             -- foto de la factura (data:image/jpeg;base64,...) opcional
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz
);
create index if not exists expenses_day_idx on public.expenses(day desc);

-- Adelantos y pagos de sueldo: a qué trabajador (con cuenta en el sistema, o solo su nombre)
alter table public.expenses add column if not exists employee_id   uuid references public.profiles(id) on delete set null;
alter table public.expenses add column if not exists employee_name text not null default '';
create index if not exists expenses_employee_idx on public.expenses(employee_id);
alter table public.expenses enable row level security;

-- ver: propietario/admin todo; el personal sus propios gastos
drop policy if exists expenses_select on public.expenses;
create policy expenses_select on public.expenses for select
  using (public.is_owner() or (public.is_staff() and created_by = auth.uid()));

-- registrar: personal que cobra, a su nombre. Recepción solo con fecha de hoy; el propietario cualquier día pasado
drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert
  with check (public.is_staff() and created_by = auth.uid() and length(proof) < 1500000
    and (day = (now() at time zone 'America/Guayaquil')::date
         or (public.is_owner() and day <= (now() at time zone 'America/Guayaquil')::date)));

-- corregir / borrar: propietario cualquiera; recepción solo los suyos de hoy
drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update
  using (public.is_owner() or (public.is_staff() and created_by = auth.uid() and day = (now() at time zone 'America/Guayaquil')::date))
  with check (length(proof) < 1500000 and (public.is_owner() or (created_by = auth.uid() and day = (now() at time zone 'America/Guayaquil')::date)));
drop policy if exists expenses_delete on public.expenses;
create policy expenses_delete on public.expenses for delete
  using (public.is_owner() or (public.is_staff() and created_by = auth.uid() and day = (now() at time zone 'America/Guayaquil')::date));

grant select, insert, update, delete on public.expenses to authenticated;
grant all on public.expenses to service_role;
revoke all on public.expenses from anon;

-- el cierre de caja guarda también los gastos en efectivo del día
alter table public.cash_closures add column if not exists cash_expenses numeric(10,2) not null default 0;

-- aviso al propietario por cada gasto
create or replace function public.notify_expense()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url     := 'https://jmperformancecoca.com/api/notify',
      body    := jsonb_build_object('expense_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json')
    );
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists notify_expense on public.expenses;
create trigger notify_expense after insert on public.expenses
  for each row execute function public.notify_expense();
revoke execute on function public.notify_expense() from public, anon, authenticated;

notify pgrst, 'reload schema';
