-- ════════════════════════════════════════════════════════════════
--  011 — Membresía FLEX 60 (25 visitas en 60 días)
--  · Una visita = un DÍA con asistencia (hora de Ecuador): entrar y salir
--    varias veces el mismo día cuenta como 1.
--  · La membresía termina al usar las visitas o al llegar la fecha de fin,
--    lo que pase primero.
--  · El conteo y el bloqueo viven en la base de datos, así valen igual para
--    QR, ingreso manual y biométrico.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1) Campos de visitas en el perfil (vacíos = membresía sin límite de visitas)
alter table public.profiles add column if not exists visits_limit int;            -- visitas compradas (25, o más si se sumaron restantes)
alter table public.profiles add column if not exists visits_from  date;           -- desde qué día cuentan las visitas
alter table public.profiles add column if not exists visits_used  int not null default 0;
alter table public.profiles add column if not exists visits_last  date;           -- último día con visita (permite volver a entrar ese mismo día)

-- 2) Días distintos con asistencia de un cliente entre dos fechas (hora de Ecuador)
create or replace function public.flex_visit_days(p_member uuid, p_from date, p_to date)
returns table(n int, last_day date)
language sql stable security definer set search_path = public as $$
  select count(distinct (a.checked_at at time zone 'America/Guayaquil')::date)::int,
         max((a.checked_at at time zone 'America/Guayaquil')::date)
    from attendance a
   where a.member_id = p_member
     and (a.checked_at at time zone 'America/Guayaquil')::date between p_from and p_to
$$;

-- 3) Al cambiar el periodo FLEX (renovación, edición) se recalcula lo usado
create or replace function public.flex_profile_recount()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  if new.visits_limit is null or new.visits_from is null or new.end_date is null then
    new.visits_used := 0; new.visits_last := null;
  elsif tg_op = 'INSERT'
     or new.visits_limit is distinct from old.visits_limit
     or new.visits_from  is distinct from old.visits_from
     or new.end_date     is distinct from old.end_date then
    select * into r from public.flex_visit_days(new.id, new.visits_from, new.end_date);
    new.visits_used := coalesce(r.n, 0); new.visits_last := r.last_day;
  end if;
  return new;
end $$;
drop trigger if exists flex_profile_recount on public.profiles;
create trigger flex_profile_recount before insert or update on public.profiles
  for each row execute function public.flex_profile_recount();

-- 4) Antes de registrar una asistencia: bloquear si ya no le quedan visitas
--    (si ya vino HOY, puede volver a entrar sin gastar otra visita)
create or replace function public.flex_attendance_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record; d date;
begin
  if new.member_id is null then return new; end if;
  select visits_limit, visits_from, visits_used, visits_last, end_date into p from public.profiles where id = new.member_id;
  if p.visits_limit is null then return new; end if;
  d := (coalesce(new.checked_at, now()) at time zone 'America/Guayaquil')::date;
  if d < p.visits_from or d > p.end_date then return new; end if;     -- fuera del periodo FLEX: lo deciden las fechas
  if p.visits_last = d then return new; end if;                        -- ya vino hoy: no gasta otra visita
  if p.visits_used >= p.visits_limit then
    raise exception 'FLEX 60: ya usó sus % visitas. Debe renovar.', p.visits_limit using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists flex_attendance_guard on public.attendance;
create trigger flex_attendance_guard before insert on public.attendance
  for each row execute function public.flex_attendance_guard();

-- 5) Después de registrar o borrar una asistencia: actualizar el contador
create or replace function public.flex_attendance_count()
returns trigger language plpgsql security definer set search_path = public as $$
declare mid uuid := coalesce(new.member_id, old.member_id); r record;
begin
  if mid is null then return null; end if;
  if exists (select 1 from public.profiles where id = mid and visits_limit is not null and visits_from is not null and end_date is not null) then
    select f.* into r from public.profiles p, public.flex_visit_days(p.id, p.visits_from, p.end_date) f where p.id = mid;
    update public.profiles set visits_used = coalesce(r.n, 0), visits_last = r.last_day where id = mid;
  end if;
  return null;
end $$;
drop trigger if exists flex_attendance_count on public.attendance;
create trigger flex_attendance_count after insert or delete on public.attendance
  for each row execute function public.flex_attendance_count();

-- Estas funciones solo las usa la base de datos (no se llaman desde la web)
revoke execute on function public.flex_visit_days(uuid, date, date) from public, anon, authenticated;
revoke execute on function public.flex_profile_recount()  from public, anon, authenticated;
revoke execute on function public.flex_attendance_guard() from public, anon, authenticated;
revoke execute on function public.flex_attendance_count() from public, anon, authenticated;

-- 6) Aprobar transferencias: ahora también guarda las visitas del plan FLEX
drop function if exists public.approve_payment_request(uuid, date, date, numeric);
create or replace function public.approve_payment_request(req_id uuid, p_start date, p_end date, p_amount numeric,
                                                         p_visits_limit int default null, p_visits_from date default null)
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
         visits_limit = p_visits_limit, visits_from = p_visits_from
   where id = r.member_id;
  update public.payment_requests
     set status = 'approved', amount = coalesce(p_amount, r.amount), reviewed_by = auth.uid(), reviewed_at = now()
   where id = req_id;
end $$;
revoke execute on function public.approve_payment_request(uuid, date, date, numeric, int, date) from public, anon;
grant execute on function public.approve_payment_request(uuid, date, date, numeric, int, date) to authenticated, service_role;

notify pgrst, 'reload schema';
