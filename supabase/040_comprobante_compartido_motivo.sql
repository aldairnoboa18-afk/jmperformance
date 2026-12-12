-- 040 — Si una transferencia paga a 2 o más personas: cada una tiene su perfil y su pago con la misma foto,
-- y es obligatorio escribir a quiénes cubre (para reclamos). Recrea approve_payment_request con p_shared_note.
alter table public.payment_requests add column if not exists shared_note text;
alter table public.payment_proofs  add column if not exists shared_note text;

create or replace function public.payment_proofs_ref_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.shared_ref and length(trim(coalesce(new.shared_note, ''))) < 5 then
    raise exception 'Escribe a quiénes cubre esta transferencia (ej.: cubre el pago de Ana Pérez y Luis Pérez)';
  end if;
  if not new.shared_ref and public.ref_taken(new.reference, null, new.payment_id) then
    raise exception 'El N.º de comprobante % ya está registrado en otro pago. Si esa transferencia pagó a varias personas, márcalo y escribe a quiénes cubre.', new.reference;
  end if;
  return new;
end $$;

drop function if exists public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text, text, boolean);
create or replace function public.approve_payment_request(req_id uuid, p_start date, p_end date, p_amount numeric,
  p_visits_limit integer default null, p_visits_from date default null, p_hours_from date default null, p_plan text default null,
  p_reference text default null, p_shared boolean default false, p_shared_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payment_requests; m public.profiles; pl text; ref text; pay uuid;
begin
  if not public.is_staff() then raise exception 'No tienes permiso'; end if;
  if p_end is null then raise exception 'Falta la fecha de vencimiento'; end if;
  select * into r from public.payment_requests where id = req_id for update;
  if not found then raise exception 'Solicitud no encontrada'; end if;
  if r.status <> 'pending' then raise exception 'Esta solicitud ya fue procesada'; end if;
  pl := coalesce(nullif(trim(p_plan), ''), r.plan);
  if pl !~ '^[a-z0-9]{1,8}$' then raise exception 'Plan no válido'; end if;
  ref := coalesce(nullif(trim(p_reference), ''), nullif(trim(r.reference), ''));
  if coalesce(r.method, 'Transferencia') in ('Transferencia', 'DeUna') and length(public.ref_norm(ref)) < 4 then
    raise exception 'Escribe el N.º de comprobante tal como aparece en la foto';
  end if;
  if coalesce(p_shared, false) and length(trim(coalesce(p_shared_note, ''))) < 5 then
    raise exception 'Escribe a quiénes cubre esta transferencia (ej.: cubre el pago de Ana Pérez y Luis Pérez)';
  end if;
  if not coalesce(p_shared, false) and public.ref_taken(ref, r.id, null) then
    raise exception 'El N.º de comprobante % ya está registrado en otro pago. Revisa la foto; si esa transferencia pagó a varias personas, márcalo y escribe a quiénes cubre.', ref;
  end if;
  select * into m from public.profiles where id = r.member_id;
  insert into public.payments (member_id, amount, plan, method, note, created_by)
  values (r.member_id, coalesce(p_amount, r.amount), pl, r.method,
          (case when m.end_date is null then 'Inscripción' else 'Renovación' end)
          || case when pl <> r.plan then ' · plan corregido al revisar (eligió ' || r.plan || ')' else '' end
          || case when coalesce(p_shared, false) then ' · comprobante compartido: ' || left(trim(p_shared_note), 200) else '' end, auth.uid())
  returning id into pay;
  update public.profiles
     set plan = pl, start_date = coalesce(p_start, start_date), end_date = p_end,
         visits_limit = p_visits_limit, visits_from = p_visits_from, hours_from = p_hours_from
   where id = r.member_id;
  update public.payment_requests
     set status = 'approved', amount = coalesce(p_amount, r.amount), plan = pl, payment_id = pay,
         declared_reference = case when public.ref_norm(ref) <> public.ref_norm(r.reference) then r.reference else declared_reference end,
         reference = ref, shared_ref = coalesce(p_shared, false), shared_note = case when coalesce(p_shared, false) then left(trim(p_shared_note), 300) end,
         admin_note = case when pl <> r.plan then left(coalesce(admin_note || ' · ', '') || 'Plan corregido: eligió ' || r.plan || ', se aprobó ' || pl, 300) else admin_note end,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = req_id;
end $$;
revoke all on function public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text, text, boolean, text) from public, anon;
grant execute on function public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text, text, boolean, text) to authenticated;
