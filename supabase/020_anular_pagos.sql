-- ════════════════════════════════════════════════════════════════
--  020 — Anular pagos (corregir errores al cobrar)
--  · Anular un pago lo quita de la caja y los reportes, y opcionalmente deja al
--    cliente "como nuevo" (sin plan, sin fechas y sin saldo) para registrarlo bien.
--  · Si se anula un abono, el saldo vuelve a quedar pendiente.
--  · Propietario y administrador: pueden anular cualquier pago.
--    Recepción: solo los cobros que registró ella misma, el mismo día.
--  · Cada anulación queda guardada (quién, cuándo, por qué) y se avisa al propietario.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1) Historial de pagos anulados
create table if not exists public.payment_voids (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid not null,
  member_id   uuid references public.profiles(id) on delete set null,
  visitor_name text,
  amount      numeric(10,2) not null,
  plan        text,
  method      text,
  paid_on     date,
  note        text,
  created_by  uuid,                         -- quién lo había cobrado
  voided_by   uuid,                         -- quién lo anuló
  reason      text not null,
  reset_member boolean not null default false,
  debt_change numeric(10,2) not null default 0,   -- cuánto cambió el saldo del cliente (+ vuelve a deber, − se le quitó)
  voided_at   timestamptz not null default now()
);
create index if not exists payment_voids_at_idx on public.payment_voids(voided_at desc);
alter table public.payment_voids enable row level security;
drop policy if exists payment_voids_select on public.payment_voids;
create policy payment_voids_select on public.payment_voids for select using (public.is_owner());
grant select on public.payment_voids to authenticated;
grant all on public.payment_voids to service_role;
revoke all on public.payment_voids from anon;

-- 2) Anular un pago (todo junto: o se hace completo o no se hace nada)
create or replace function public.void_payment(p_payment uuid, p_reason text, p_reset boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pay record; mem record; today_ec date := (now() at time zone 'America/Guayaquil')::date;
  is_abono boolean; dchange numeric := 0; vid uuid;
begin
  if not public.is_staff() then raise exception 'No tienes permiso' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Escribe el motivo de la anulación' using errcode = 'P0001'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found then raise exception 'Ese pago ya no existe (quizá ya fue anulado)' using errcode = 'P0001'; end if;

  if not public.is_owner() then
    if pay.created_by is distinct from auth.uid() or (pay.created_at at time zone 'America/Guayaquil')::date <> today_ec then
      raise exception 'Solo puedes anular los cobros que registraste hoy. Pide al propietario que anule este.' using errcode = 'P0001';
    end if;
  end if;

  is_abono := coalesce(pay.note, '') ~ '^(Abono de saldo|Pago de saldo)';

  if pay.member_id is not null then
    select * into mem from public.profiles where id = pay.member_id for update;
    if p_reset then
      -- cliente "como nuevo": sin plan, sin fechas, sin saldo ni conteos
      dchange := - coalesce(mem.balance_due, 0);
      update public.profiles
         set plan = null, start_date = null, end_date = null,
             balance_due = 0, balance_due_by = null,
             visits_limit = null, visits_from = null, visits_used = 0, visits_last = null, hours_from = null
       where id = pay.member_id;
    elsif is_abono and pay.amount > 0 then
      -- se anula un abono: lo abonado vuelve a deberse (plazo: el que tenía, o 7 días desde hoy)
      dchange := pay.amount;
      update public.profiles
         set balance_due = coalesce(balance_due, 0) + pay.amount,
             balance_due_by = coalesce(balance_due_by, today_ec + 7)
       where id = pay.member_id;
    end if;
  end if;

  insert into public.payment_voids (payment_id, member_id, visitor_name, amount, plan, method, paid_on, note, created_by, voided_by, reason, reset_member, debt_change)
  values (pay.id, pay.member_id, pay.visitor_name, pay.amount, pay.plan, pay.method, pay.paid_on, pay.note, pay.created_by, auth.uid(), left(trim(p_reason), 200), coalesce(p_reset, false) and pay.member_id is not null, dchange)
  returning id into vid;

  delete from public.payments where id = pay.id;
  return jsonb_build_object('void_id', vid, 'amount', pay.amount, 'debt_change', dchange, 'reset', coalesce(p_reset, false) and pay.member_id is not null);
end $$;
revoke execute on function public.void_payment(uuid, text, boolean) from public, anon;
grant execute on function public.void_payment(uuid, text, boolean) to authenticated, service_role;

-- 3) Los pagos ya no se borran directamente: siempre con void_payment (queda el registro)
drop policy if exists payments_delete on public.payments;

-- 4) Avisar al propietario de cada anulación (misma vía que los cobros)
create or replace function public.notify_void()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url     := 'https://jmperformancecoca.com/api/notify',
      body    := jsonb_build_object('void_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json')
    );
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists notify_void on public.payment_voids;
create trigger notify_void after insert on public.payment_voids
  for each row execute function public.notify_void();
revoke execute on function public.notify_void() from public, anon, authenticated;

notify pgrst, 'reload schema';
