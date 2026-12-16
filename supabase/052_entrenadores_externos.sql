-- ════════════════════════════════════════════════════════════════
--  052 — Entrenadores externos
--  Entrenadores que NO trabajan con Joe pero traen clientes al gimnasio.
--  Si tienen 3 o más clientes activos, su membresía es gratis (cortesía)
--  y se renueva SOLA cada mes. Si bajan de 3, no se renueva (se avisa a Joe).
--   · profiles.ext_trainer     → es entrenador externo (solo propietario/admin)
--   · profiles.ext_trainer_id  → el cliente entrena con ese entrenador externo
--                                 (lo marca recepción al inscribir/renovar/editar)
-- ════════════════════════════════════════════════════════════════
alter table public.profiles add column if not exists ext_trainer boolean not null default false;
alter table public.profiles add column if not exists ext_trainer_id uuid references public.profiles(id) on delete set null;
create index if not exists profiles_ext_trainer_id_idx on public.profiles(ext_trainer_id) where ext_trainer_id is not null;

-- Reglas: solo el propietario marca entrenadores externos; el entrenador asignado debe serlo
create or replace function public.ext_trainer_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.ext_trainer is distinct from old.ext_trainer
     and auth.uid() is not null and not public.is_owner() then
    raise exception 'Solo el propietario puede marcar entrenadores externos' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' and new.ext_trainer and auth.uid() is not null and not public.is_owner() then
    new.ext_trainer := false;
  end if;
  if new.ext_trainer_id is not null and (tg_op = 'INSERT' or new.ext_trainer_id is distinct from old.ext_trainer_id) then
    if new.ext_trainer_id = new.id then raise exception 'Un entrenador no puede ser su propio cliente' using errcode = 'P0001'; end if;
    if not exists (select 1 from profiles where id = new.ext_trainer_id and ext_trainer) then
      raise exception 'Esa persona no está marcada como entrenador externo' using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ext_trainer_guard on public.profiles;
create trigger ext_trainer_guard before insert or update of ext_trainer, ext_trainer_id on public.profiles
  for each row execute function public.ext_trainer_guard();

-- Clientes activos de un entrenador externo
create or replace function public.ext_active_clients(p_trainer uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from profiles
   where ext_trainer_id = p_trainer and role = 'cliente' and active
     and end_date >= (now() at time zone 'America/Guayaquil')::date;
$$;
revoke execute on function public.ext_active_clients(uuid) from public, anon;
grant execute on function public.ext_active_clients(uuid) to authenticated;

-- Da 1 mes de cortesía (uso interno: al marcar y en la renovación automática)
create or replace function public.ext_give_month(p_trainer uuid, p_reason text)
returns date language plpgsql security definer set search_path = public as $$
declare m profiles; t date := (now() at time zone 'America/Guayaquil')::date; s date; e date; v_pay uuid;
begin
  select * into m from profiles where id = p_trainer for update;
  s := greatest(coalesce(m.end_date + 1, t), t);
  e := (s + interval '1 month')::date;   -- igual que la app: del 15/12 al 15/01
  insert into payments (member_id, amount, plan, method, note, created_by, period_start, period_end, prev_state)
  values (p_trainer, 0, 'c1', 'Cortesía', 'Obsequio · ' || p_reason, auth.uid(), s, e,
          jsonb_build_object('plan', m.plan, 'start_date', m.start_date, 'end_date', m.end_date, 'visits_limit', m.visits_limit,
                             'visits_from', m.visits_from, 'hours_from', m.hours_from))
  returning id into v_pay;
  update profiles set plan = 'c1', active = true,
         start_date = case when m.end_date is not null and m.end_date >= s - 1 and m.start_date is not null then m.start_date else s end,
         end_date = e, visits_limit = null, visits_from = null, hours_from = null
   where id = p_trainer;
  insert into gift_changes (payment_id, member_id, action, detail)
  values (v_pay, p_trainer, 'dar', 'c1 del ' || to_char(s, 'DD/MM/YYYY') || ' al ' || to_char(e, 'DD/MM/YYYY') || ' · ' || p_reason);
  return e;
end $$;
revoke execute on function public.ext_give_month(uuid, text) from public, anon, authenticated;

-- Marcar / quitar entrenador externo (propietario). Al marcarlo, si no tiene membresía vigente, recibe su primer mes.
create or replace function public.ext_set_trainer(p_member uuid, p_on boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m profiles; t date := (now() at time zone 'America/Guayaquil')::date; e date;
begin
  if not public.is_owner() then raise exception 'Solo el propietario o el administrador' using errcode = 'P0001'; end if;
  select * into m from profiles where id = p_member;
  if not found or m.role <> 'cliente' then raise exception 'Solo se puede marcar a un cliente como entrenador externo' using errcode = 'P0001'; end if;
  update profiles set ext_trainer = p_on where id = p_member;
  if p_on and not m.active then   -- cuenta desactivada: sus fechas viejas no valen, empieza hoy
    update profiles set start_date = null, end_date = null where id = p_member;
    m.end_date := null;
  end if;
  if p_on and (m.end_date is null or m.end_date < t) then
    e := public.ext_give_month(p_member, 'Entrenador externo · primer mes');
  end if;
  return jsonb_build_object('end_date', coalesce(e, m.end_date), 'clientes', public.ext_active_clients(p_member));
end $$;
revoke execute on function public.ext_set_trainer(uuid, boolean) from public, anon;
grant execute on function public.ext_set_trainer(uuid, boolean) to authenticated;

-- Renovación automática (la llama el cron diario de /api/notify con la llave de servicio)
--   vence hoy o ya venció + 3 o más clientes activos → +1 mes de cortesía
--   devuelve a todos los entrenadores externos para avisar a Joe
create or replace function public.ext_trainer_renew()
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; t date := (now() at time zone 'America/Guayaquil')::date; n int; e date; out jsonb := '[]'::jsonb;
begin
  if auth.uid() is not null and not public.is_owner() then raise exception 'Sin permiso' using errcode = 'P0001'; end if;
  for r in select id, full_name, end_date, active from profiles where ext_trainer and role = 'cliente' order by full_name loop
    n := public.ext_active_clients(r.id); e := null;
    if r.active and n >= 3 and (r.end_date is null or r.end_date <= t) then
      e := public.ext_give_month(r.id, 'Entrenador externo · renovación automática (' || n || ' clientes activos)');
    end if;
    out := out || jsonb_build_object('id', r.id, 'name', r.full_name, 'clientes', n, 'end_date', coalesce(e, r.end_date), 'renovado', e is not null, 'activo', r.active);
  end loop;
  return out;
end $$;
revoke execute on function public.ext_trainer_renew() from public, anon;
grant execute on function public.ext_trainer_renew() to authenticated, service_role;

-- Para la app del entrenador externo: sus clientes (solo nombre, código y vencimiento)
create or replace function public.my_ext_clients()
returns table (full_name text, code text, end_date date, activo boolean)
language sql stable security definer set search_path = public as $$
  select p.full_name, p.code, p.end_date, (p.active and p.end_date >= (now() at time zone 'America/Guayaquil')::date)
    from profiles p
   where p.ext_trainer_id = auth.uid() and p.role = 'cliente'
     and exists (select 1 from profiles me where me.id = auth.uid() and me.ext_trainer)
   order by 4 desc, p.full_name;
$$;
revoke execute on function public.my_ext_clients() from public, anon;
grant execute on function public.my_ext_clients() to authenticated;

notify pgrst, 'reload schema';
