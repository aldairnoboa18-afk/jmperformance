-- ════════════════════════════════════════════════════════════════
--  053 — Aprobar pagos SIN N.º de comprobante
--  El N.º es opcional (045), pero al aprobar sin N.º se guardaba NULL en
--  payment_requests.reference (columna NOT NULL) → error "null value in
--  column reference". Ahora se guarda vacío.
--  Además: "Inscripción" si el cliente no tiene ningún pago antes (aunque
--  tenga fechas puestas a mano), "Renovación" si ya tenía.
-- ════════════════════════════════════════════════════════════════
CREATE OR REPLACE FUNCTION public.approve_payment_request(req_id uuid, p_start date, p_end date, p_amount numeric, p_visits_limit integer DEFAULT NULL::integer, p_visits_from date DEFAULT NULL::date, p_hours_from date DEFAULT NULL::date, p_plan text DEFAULT NULL::text, p_reference text DEFAULT NULL::text, p_shared boolean DEFAULT false, p_shared_note text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if coalesce(p_shared, false) and length(trim(coalesce(p_shared_note, ''))) < 5 then
    raise exception 'Escribe a quiénes cubre esta transferencia (ej.: cubre el pago de Ana Pérez y Luis Pérez)';
  end if;
  if not coalesce(p_shared, false) and public.ref_taken(ref, r.id, null) then
    raise exception 'El N.º de comprobante % ya está registrado en otro pago. Revisa la foto; si esa transferencia pagó a varias personas, márcalo y escribe a quiénes cubre.', ref;
  end if;
  select * into m from public.profiles where id = r.member_id;
  insert into public.payments (member_id, amount, plan, method, note, created_by)
  values (r.member_id, coalesce(p_amount, r.amount), pl, r.method,
          (case when exists (select 1 from public.payments x where x.member_id = r.member_id and x.method <> 'Cortesía') then 'Renovación' else 'Inscripción' end)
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
         reference = coalesce(ref, ''), shared_ref = coalesce(p_shared, false), shared_note = case when coalesce(p_shared, false) then left(trim(p_shared_note), 300) end,
         admin_note = case when pl <> r.plan then left(coalesce(admin_note || ' · ', '') || 'Plan corregido: eligió ' || r.plan || ', se aprobó ' || pl, 300) else admin_note end,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = req_id;
end $function$;
