-- ════════════════════════════════════════════════════════════════
--  018 — Abonos y saldos pendientes
--  · Si el cliente paga solo una parte (puede deber como máximo el 20 % del plan), la membresía se
--    activa completa y queda un saldo pendiente con 7 días de plazo (reglas en portal.html y api/_lib.js).
--  · Vencido el plazo sin pagar, no puede entrar (QR, manual y biométrico)
--    hasta completar el pago.
--  · Cada abono es un pago normal: entra en la caja y los reportes del día en que se paga.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1) Saldo pendiente del cliente y fecha límite para pagarlo
alter table public.profiles add column if not exists balance_due    numeric(10,2) not null default 0;
alter table public.profiles add column if not exists balance_due_by date;
do $$ begin
  alter table public.profiles add constraint profiles_balance_due_check check (balance_due >= 0);
exception when duplicate_object then null; end $$;

-- 2) Antes de registrar una asistencia: saldo vencido = no entra
create or replace function public.debt_attendance_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record; d date;
begin
  if new.member_id is null then return new; end if;
  select balance_due, balance_due_by into p from public.profiles where id = new.member_id;
  if coalesce(p.balance_due, 0) <= 0 or p.balance_due_by is null then return new; end if;
  d := (coalesce(new.checked_at, now()) at time zone 'America/Guayaquil')::date;
  if d > p.balance_due_by then
    raise exception 'SALDO: debe $% desde el %. Debe completar el pago para entrar.', p.balance_due, to_char(p.balance_due_by, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists debt_attendance_guard on public.attendance;
create trigger debt_attendance_guard before insert on public.attendance
  for each row execute function public.debt_attendance_guard();
revoke execute on function public.debt_attendance_guard() from public, anon, authenticated;

-- 3) Registrar un abono al saldo: crea el pago (entra en la caja de hoy) y descuenta el saldo, todo junto
create or replace function public.pay_balance(p_member uuid, p_amount numeric, p_method text, p_note text default '')
returns uuid language plpgsql security definer set search_path = public as $$
declare p record; pid uuid; left_ numeric;
begin
  if not public.is_staff() then raise exception 'No tienes permiso' using errcode = 'P0001'; end if;
  select balance_due, plan into p from public.profiles where id = p_member for update;
  if not found then raise exception 'Cliente no encontrado' using errcode = 'P0001'; end if;
  if coalesce(p.balance_due, 0) <= 0 then raise exception 'Este cliente no tiene saldo pendiente' using errcode = 'P0001'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Monto no válido' using errcode = 'P0001'; end if;
  if p_amount > p.balance_due then raise exception 'El abono ($%) es mayor que el saldo pendiente ($%)', p_amount, p.balance_due using errcode = 'P0001'; end if;
  left_ := p.balance_due - p_amount;
  insert into public.payments (member_id, amount, plan, method, note, created_by)
  values (p_member, p_amount, p.plan, coalesce(nullif(trim(p_method), ''), 'Efectivo'),
          case when left_ = 0 then 'Pago de saldo (completo)' else 'Abono de saldo (queda $' || to_char(left_, 'FM999990.00') || ')' end
            || case when coalesce(trim(p_note), '') <> '' then ' · ' || left(trim(p_note), 120) else '' end,
          auth.uid())
  returning id into pid;
  update public.profiles
     set balance_due = left_, balance_due_by = case when left_ = 0 then null else balance_due_by end
   where id = p_member;
  return pid;
end $$;
revoke execute on function public.pay_balance(uuid, numeric, text, text) from public, anon;
grant execute on function public.pay_balance(uuid, numeric, text, text) to authenticated, service_role;

notify pgrst, 'reload schema';
