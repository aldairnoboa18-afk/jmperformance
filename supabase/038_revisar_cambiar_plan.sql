-- 038 — Al revisar una transferencia se puede corregir el plan (el cliente eligió 1 mes pero pagó $60, etc.)
-- Se agrega p_plan al final (opcional): las llamadas antiguas siguen funcionando. Queda anotado el plan original.
drop function if exists public.approve_payment_request(uuid, date, date, numeric, integer, date, date);
create or replace function public.approve_payment_request(req_id uuid, p_start date, p_end date, p_amount numeric,
  p_visits_limit integer default null, p_visits_from date default null, p_hours_from date default null, p_plan text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payment_requests; m public.profiles; pl text;
begin
  if not public.is_staff() then raise exception 'No tienes permiso'; end if;
  if p_end is null then raise exception 'Falta la fecha de vencimiento'; end if;
  select * into r from public.payment_requests where id = req_id for update;
  if not found then raise exception 'Solicitud no encontrada'; end if;
  if r.status <> 'pending' then raise exception 'Esta solicitud ya fue procesada'; end if;
  pl := coalesce(nullif(trim(p_plan), ''), r.plan);
  if pl !~ '^[a-z0-9]{1,8}$' then raise exception 'Plan no válido'; end if;
  select * into m from public.profiles where id = r.member_id;
  insert into public.payments (member_id, amount, plan, method, note, created_by)
  values (r.member_id, coalesce(p_amount, r.amount), pl, r.method,
          (case when m.end_date is null then 'Inscripción' else 'Renovación' end)
          || case when pl <> r.plan then ' · plan corregido al revisar (eligió ' || r.plan || ')' else '' end, auth.uid());
  update public.profiles
     set plan = pl, start_date = coalesce(p_start, start_date), end_date = p_end,
         visits_limit = p_visits_limit, visits_from = p_visits_from, hours_from = p_hours_from
   where id = r.member_id;
  update public.payment_requests
     set status = 'approved', amount = coalesce(p_amount, r.amount), plan = pl,
         admin_note = case when pl <> r.plan then left(coalesce(admin_note || ' · ', '') || 'Plan corregido: eligió ' || r.plan || ', se aprobó ' || pl, 300) else admin_note end,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = req_id;
end $$;
revoke all on function public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text) from public, anon;
grant execute on function public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text) to authenticated;
