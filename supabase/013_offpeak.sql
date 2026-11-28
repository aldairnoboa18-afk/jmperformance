-- ════════════════════════════════════════════════════════════════
--  013 — Membresía OFF-PEAK ($25/mes, acceso lunes a sábado de 10:00 a 14:00)
--  · El horario se controla de verdad: la base de datos rechaza ingresos fuera
--    de horario (QR, manual y biométrico) y el terminal usa su propio horario.
--  · Si el cliente tenía una membresía regular vigente, el OFF-PEAK (y su
--    restricción de horario) empieza al día siguiente de que venza: hours_from.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
--  (requiere haber ejecutado antes 011_flex60.sql)
-- ════════════════════════════════════════════════════════════════

-- 1) Desde qué día aplica el horario OFF-PEAK (vacío = sin restricción de horario)
alter table public.profiles add column if not exists hours_from date;

-- Si el plan deja de ser OFF-PEAK, se quita la restricción automáticamente
create or replace function public.offpeak_profile_clean()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.plan is distinct from 'o1' then new.hours_from := null; end if;
  return new;
end $$;
drop trigger if exists offpeak_profile_clean on public.profiles;
create trigger offpeak_profile_clean before insert or update on public.profiles
  for each row execute function public.offpeak_profile_clean();

-- 2) Antes de registrar una asistencia: OFF-PEAK solo entra lunes a sábado de 10:00 a 14:00 (hora de Ecuador)
create or replace function public.offpeak_attendance_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record; ts timestamp; d date;
begin
  if new.member_id is null then return new; end if;
  select plan, hours_from, end_date into p from public.profiles where id = new.member_id;
  if p.plan is distinct from 'o1' or p.hours_from is null then return new; end if;
  ts := coalesce(new.checked_at, now()) at time zone 'America/Guayaquil';
  d := ts::date;
  if d < p.hours_from or (p.end_date is not null and d > p.end_date) then return new; end if;
  if extract(isodow from ts) = 7 or ts::time < time '10:00' or ts::time >= time '14:01' then
    raise exception 'OFF-PEAK: solo puede entrar de lunes a sábado, de 10:00 a 14:00.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists offpeak_attendance_guard on public.attendance;
create trigger offpeak_attendance_guard before insert on public.attendance
  for each row execute function public.offpeak_attendance_guard();

revoke execute on function public.offpeak_profile_clean()     from public, anon, authenticated;
revoke execute on function public.offpeak_attendance_guard()  from public, anon, authenticated;

-- 3) Aprobar transferencias: también guarda desde cuándo aplica el horario OFF-PEAK
drop function if exists public.approve_payment_request(uuid, date, date, numeric);
drop function if exists public.approve_payment_request(uuid, date, date, numeric, int, date);
create or replace function public.approve_payment_request(req_id uuid, p_start date, p_end date, p_amount numeric,
                                                         p_visits_limit int default null, p_visits_from date default null,
                                                         p_hours_from date default null)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payment_requests; m public.profiles;
begin
  if not public.is_staff() then raise exception 'No tienes permiso'; end if;
  if p_end is null then raise exception 'Falta la fecha de vencimiento'; end if;
  select * into r from public.payment_requests where id = req_id for update;
  if not found then raise exception 'Solicitud no encontrada'; end if;
  if r.status <> 'pending' then raise exception 'Esta solicitud ya fue procesada'; end if;
  select * into m from public.profiles where id = r.member_id;
  insert into public.payments (member_id, amount, plan, method, note, created_by)
  values (r.member_id, coalesce(p_amount, r.amount), r.plan, r.method,
          case when m.end_date is null then 'Inscripción' else 'Renovación' end, auth.uid());
  update public.profiles
     set plan = r.plan, start_date = coalesce(p_start, start_date), end_date = p_end,
         visits_limit = p_visits_limit, visits_from = p_visits_from, hours_from = p_hours_from
   where id = r.member_id;
  update public.payment_requests
     set status = 'approved', amount = coalesce(p_amount, r.amount), reviewed_by = auth.uid(), reviewed_at = now()
   where id = req_id;
end $$;
revoke execute on function public.approve_payment_request(uuid, date, date, numeric, int, date, date) from public, anon;
grant execute on function public.approve_payment_request(uuid, date, date, numeric, int, date, date) to authenticated, service_role;

notify pgrst, 'reload schema';
