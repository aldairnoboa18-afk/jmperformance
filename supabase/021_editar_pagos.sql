-- ════════════════════════════════════════════════════════════════
--  021 — Editar pagos (corregir monto, método, plan, fecha y comprobante)
--  · Si cambia el monto, el saldo pendiente del cliente se puede ajustar solo
--    con la diferencia (pagó más → debe menos; pagó menos → debe más).
--  · El comprobante (captura) se puede agregar, cambiar o quitar.
--  · Propietario y administrador: cualquier pago. Recepción: los que cobró hoy.
--  · Cada corrección queda guardada (antes / después, quién y por qué) y se avisa al propietario.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1) Historial de correcciones
create table if not exists public.payment_edits (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid not null,
  member_id   uuid references public.profiles(id) on delete set null,
  before      jsonb not null,
  after       jsonb not null,
  debt_change numeric(10,2) not null default 0,   -- + debe más · − debe menos
  proof       text not null default '',           -- '' sin cambio · 'nuevo' · 'quitado' · 'referencia'
  reason      text not null,
  edited_by   uuid,
  edited_at   timestamptz not null default now()
);
create index if not exists payment_edits_at_idx on public.payment_edits(edited_at desc);
alter table public.payment_edits enable row level security;
drop policy if exists payment_edits_select on public.payment_edits;
create policy payment_edits_select on public.payment_edits for select using (public.is_owner());
grant select on public.payment_edits to authenticated;
grant all on public.payment_edits to service_role;
revoke all on public.payment_edits from anon;

-- 2) Corregir un pago (todo junto)
create or replace function public.edit_payment(
  p_payment uuid, p_amount numeric, p_method text, p_plan text, p_paid_on date, p_reason text,
  p_adjust_debt boolean default false,
  p_proof text default null,          -- nueva captura (data:image/...) o null = no cambiar
  p_reference text default null,      -- n.º de comprobante o null = no cambiar
  p_remove_proof boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pay record; mem record; today_ec date := (now() at time zone 'America/Guayaquil')::date;
  new_amount numeric; new_method text; diff numeric; dchange numeric := 0; new_bal numeric;
  proof_act text := ''; eid uuid; had_proof boolean;
begin
  if not public.is_staff() then raise exception 'No tienes permiso' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Escribe el motivo de la corrección' using errcode = 'P0001'; end if;
  select * into pay from public.payments where id = p_payment for update;
  if not found then raise exception 'Ese pago ya no existe (quizá fue anulado)' using errcode = 'P0001'; end if;
  if not public.is_owner() then
    if pay.created_by is distinct from auth.uid() or (pay.created_at at time zone 'America/Guayaquil')::date <> today_ec then
      raise exception 'Solo puedes corregir los cobros que registraste hoy. Pide al propietario que corrija este.' using errcode = 'P0001';
    end if;
  end if;

  new_method := coalesce(nullif(trim(p_method), ''), pay.method);
  if pay.method = 'Cortesía' then new_method := 'Cortesía'; end if;                       -- una cortesía sigue siendo cortesía
  if new_method = 'Cortesía' and pay.method <> 'Cortesía' then
    raise exception 'Para regalar una membresía usa el botón de cortesía' using errcode = 'P0001';
  end if;
  new_amount := case when new_method = 'Cortesía' then 0 else round(coalesce(p_amount, pay.amount), 2) end;
  if new_amount < 0 then raise exception 'Monto no válido' using errcode = 'P0001'; end if;
  if p_paid_on is not null and p_paid_on > today_ec then raise exception 'La fecha del pago no puede ser futura' using errcode = 'P0001'; end if;
  if p_proof is not null and length(p_proof) >= 1500000 then raise exception 'La captura es muy pesada' using errcode = 'P0001'; end if;

  -- saldo: la diferencia del monto se descuenta (o se suma) a lo que debe
  diff := new_amount - pay.amount;
  if p_adjust_debt and pay.member_id is not null and diff <> 0 then
    select * into mem from public.profiles where id = pay.member_id for update;
    new_bal := greatest(coalesce(mem.balance_due, 0) - diff, 0);
    dchange := new_bal - coalesce(mem.balance_due, 0);
    if dchange <> 0 then
      update public.profiles
         set balance_due = new_bal,
             balance_due_by = case when new_bal = 0 then null else coalesce(balance_due_by, today_ec + 7) end
       where id = pay.member_id;
    end if;
  end if;

  update public.payments
     set amount = new_amount, method = new_method,
         plan = coalesce(nullif(trim(p_plan), ''), plan),
         paid_on = coalesce(p_paid_on, paid_on)
   where id = pay.id;

  -- comprobante
  select exists(select 1 from public.payment_proofs where payment_id = pay.id) into had_proof;
  if p_remove_proof then
    delete from public.payment_proofs where payment_id = pay.id;
    if had_proof then proof_act := 'quitado'; end if;
  elsif p_proof is not null then
    delete from public.payment_proofs where payment_id = pay.id;
    insert into public.payment_proofs (payment_id, member_id, reference, proof, created_by)
    values (pay.id, pay.member_id, left(coalesce(trim(p_reference), ''), 80), p_proof, auth.uid());
    proof_act := 'nuevo';
  elsif p_reference is not null and had_proof then
    update public.payment_proofs set reference = left(trim(p_reference), 80) where payment_id = pay.id;
    proof_act := 'referencia';
  end if;

  insert into public.payment_edits (payment_id, member_id, before, after, debt_change, proof, reason, edited_by)
  values (pay.id, pay.member_id,
    jsonb_build_object('amount', pay.amount, 'method', pay.method, 'plan', pay.plan, 'paid_on', pay.paid_on),
    (select jsonb_build_object('amount', amount, 'method', method, 'plan', plan, 'paid_on', paid_on) from public.payments where id = pay.id),
    dchange, proof_act, left(trim(p_reason), 200), auth.uid())
  returning id into eid;

  return jsonb_build_object('edit_id', eid, 'amount', new_amount, 'debt_change', dchange, 'proof', proof_act);
end $$;
revoke execute on function public.edit_payment(uuid, numeric, text, text, date, text, boolean, text, text, boolean) from public, anon;
grant execute on function public.edit_payment(uuid, numeric, text, text, date, text, boolean, text, text, boolean) to authenticated, service_role;

-- 3) Avisar al propietario de cada corrección
create or replace function public.notify_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url     := 'https://jmperformancecoca.com/api/notify',
      body    := jsonb_build_object('edit_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json')
    );
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists notify_edit on public.payment_edits;
create trigger notify_edit after insert on public.payment_edits
  for each row execute function public.notify_edit();
revoke execute on function public.notify_edit() from public, anon, authenticated;

notify pgrst, 'reload schema';
