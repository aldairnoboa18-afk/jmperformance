-- ════════════════════════════════════════════════════════════════
--  058 — Reparar edit_payment y void_payment
--  El reemplazo por expresión regular de 056 borró de más (en Postgres el '.*?' se volvió
--  codicioso): edit_payment quedó sin calcular monto/método (error 'null value in column amount')
--  y void_payment dejó de reiniciar al cliente y de devolver la deuda de un abono anulado.
--  Se reponen completas (020/021) SIN la restricción 'solo tus cobros de hoy' (decisión de 056).
-- ════════════════════════════════════════════════════════════════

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

  -- (056/058) recepción puede corregir/anular cualquier pago; el dueño recibe aviso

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
  -- (056/058) recepción puede corregir/anular cualquier pago; el dueño recibe aviso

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
