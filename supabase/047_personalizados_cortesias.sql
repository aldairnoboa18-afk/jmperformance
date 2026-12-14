-- ════════════════════════════════════════════════════════════════
--  047 — Entrenamiento personalizado + apartado de Cortesías
--
--  PERSONALIZADOS: paquetes de sesiones con un coach.
--   · Recepción / propietario venden el paquete (queda como pago en caja: plan 'pt').
--   · El coach (o recepción) marca cada sesión hecha; se descuenta del paquete.
--   · El cliente ve en su app cuántas sesiones le quedan.
--
--  CORTESÍAS: cada cortesía guarda el periodo regalado y cómo estaba la membresía
--  antes (para poder anularla y dejar todo como estaba). Editar / anular queda anotado.
-- ════════════════════════════════════════════════════════════════

-- ─── PERSONALIZADOS ───
create table if not exists public.pt_packages (
  id             uuid primary key default gen_random_uuid(),
  member_id      uuid not null references public.profiles(id) on delete cascade,
  trainer_id     uuid references public.profiles(id) on delete set null,
  sessions_total int  not null check (sessions_total between 1 and 300),
  sessions_used  int  not null default 0,
  price          numeric(10,2) not null check (price >= 0),
  start_date     date not null,
  end_date       date not null,
  status         text not null default 'active' check (status in ('active','done','void')),
  note           text,
  payment_id     uuid,
  created_by     uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  void_reason    text,
  voided_by      uuid references public.profiles(id) on delete set null,
  voided_at      timestamptz
);
create index if not exists pt_packages_member on public.pt_packages(member_id);
create index if not exists pt_packages_trainer on public.pt_packages(trainer_id);

create table if not exists public.pt_sessions (
  id          bigserial primary key,
  package_id  uuid not null references public.pt_packages(id) on delete cascade,
  member_id   uuid not null references public.profiles(id) on delete cascade,
  trainer_id  uuid references public.profiles(id) on delete set null,
  done_at     timestamptz not null default now(),
  note        text,
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null
);
create index if not exists pt_sessions_pkg on public.pt_sessions(package_id);

alter table public.pt_packages enable row level security;
alter table public.pt_sessions enable row level security;
grant select on public.pt_packages, public.pt_sessions to authenticated;
drop policy if exists pt_packages_select on public.pt_packages;
create policy pt_packages_select on public.pt_packages for select
  using (public.is_staff() or public.is_accounting() or trainer_id = auth.uid() or member_id = auth.uid());
drop policy if exists pt_sessions_select on public.pt_sessions;
create policy pt_sessions_select on public.pt_sessions for select
  using (public.is_staff() or trainer_id = auth.uid() or member_id = auth.uid());

-- Vender un paquete (recepción / propietario / admin). Devuelve {package, payment}.
create or replace function public.pt_sell(p_member uuid, p_trainer uuid, p_sessions int, p_price numeric,
                                          p_start date, p_end date, p_method text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_pkg uuid; v_pay uuid; v_tr text; v_mem record;
begin
  if not public.is_staff() then raise exception 'Solo recepción, propietarios o admin pueden vender personalizados' using errcode = 'P0001'; end if;
  select * into v_mem from public.profiles where id = p_member;
  if not found then raise exception 'Cliente no encontrado' using errcode = 'P0001'; end if;
  select full_name into v_tr from public.profiles where id = p_trainer and role::text in ('entrenador','propietario','admin') and active;
  if v_tr is null then raise exception 'Elige el coach del entrenamiento' using errcode = 'P0001'; end if;
  if coalesce(p_sessions, 0) < 1 then raise exception 'Número de sesiones no válido' using errcode = 'P0001'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'Fechas no válidas' using errcode = 'P0001'; end if;
  if coalesce(p_price, -1) < 0 then raise exception 'Precio no válido' using errcode = 'P0001'; end if;
  if p_price = 0 and not public.is_owner() then raise exception 'Solo el propietario puede regalar un personalizado ($0)' using errcode = 'P0001'; end if;
  if p_price > 0 then
    if coalesce(trim(p_method), '') = '' then raise exception 'Elige el método de pago' using errcode = 'P0001'; end if;
    insert into public.payments (member_id, amount, plan, method, note, created_by)
    values (p_member, p_price, 'pt', p_method,
            'Entrenamiento personalizado · ' || p_sessions || ' sesiones con ' || v_tr || coalesce(' · ' || nullif(left(trim(p_note), 120), ''), ''), auth.uid())
    returning id into v_pay;
  end if;
  insert into public.pt_packages (member_id, trainer_id, sessions_total, price, start_date, end_date, note, payment_id)
  values (p_member, p_trainer, p_sessions, p_price, p_start, p_end, nullif(left(trim(coalesce(p_note, '')), 300), ''), v_pay)
  returning id into v_pkg;
  return jsonb_build_object('package', v_pkg, 'payment', v_pay);
end $$;

-- Marcar una sesión hecha (el coach del paquete, recepción, propietario o admin)
create or replace function public.pt_mark(p_package uuid, p_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare k public.pt_packages; today_ec date := (now() at time zone 'America/Guayaquil')::date;
begin
  select * into k from public.pt_packages where id = p_package for update;
  if not found then raise exception 'Paquete no encontrado' using errcode = 'P0001'; end if;
  if not (public.is_staff() or k.trainer_id = auth.uid()) then raise exception 'Solo el coach de este cliente o recepción pueden marcar la sesión' using errcode = 'P0001'; end if;
  if k.status = 'void' then raise exception 'Este paquete fue anulado' using errcode = 'P0001'; end if;
  if k.sessions_used >= k.sessions_total then raise exception 'Ya usó todas las sesiones del paquete' using errcode = 'P0001'; end if;
  if today_ec > k.end_date then raise exception 'El paquete venció el %', to_char(k.end_date, 'DD/MM/YYYY') using errcode = 'P0001'; end if;
  if today_ec < k.start_date then raise exception 'El paquete empieza el %', to_char(k.start_date, 'DD/MM/YYYY') using errcode = 'P0001'; end if;
  insert into public.pt_sessions (package_id, member_id, trainer_id, note) values (k.id, k.member_id, k.trainer_id, nullif(left(trim(coalesce(p_note, '')), 200), ''));
  update public.pt_packages set sessions_used = sessions_used + 1,
         status = case when sessions_used + 1 >= sessions_total then 'done' else 'active' end
   where id = k.id;
  return k.sessions_total - k.sessions_used - 1;
end $$;

-- Deshacer una sesión marcada por error (el mismo día; el propietario siempre)
create or replace function public.pt_unmark(p_session bigint)
returns void language plpgsql security definer set search_path = public as $$
declare s public.pt_sessions;
begin
  select * into s from public.pt_sessions where id = p_session for update;
  if not found then raise exception 'Sesión no encontrada' using errcode = 'P0001'; end if;
  if not (public.is_owner() or ((s.created_by = auth.uid() or public.is_staff())
          and (s.done_at at time zone 'America/Guayaquil')::date = (now() at time zone 'America/Guayaquil')::date)) then
    raise exception 'Solo se puede deshacer el mismo día. Pide al propietario que la quite.' using errcode = 'P0001';
  end if;
  delete from public.pt_sessions where id = s.id;
  update public.pt_packages set sessions_used = greatest(0, sessions_used - 1), status = case when status = 'void' then 'void' else 'active' end
   where id = s.package_id;
end $$;

-- Cambiar coach / vencimiento / nota (recepción, propietario, admin)
create or replace function public.pt_update(p_package uuid, p_trainer uuid, p_end date, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare k public.pt_packages;
begin
  if not public.is_staff() then raise exception 'No tienes permiso' using errcode = 'P0001'; end if;
  select * into k from public.pt_packages where id = p_package for update;
  if not found then raise exception 'Paquete no encontrado' using errcode = 'P0001'; end if;
  if p_end is null or p_end < k.start_date then raise exception 'Fecha de vencimiento no válida' using errcode = 'P0001'; end if;
  if p_trainer is not null and not exists (select 1 from public.profiles where id = p_trainer and role::text in ('entrenador','propietario','admin') and active) then
    raise exception 'Coach no válido' using errcode = 'P0001';
  end if;
  update public.pt_packages set trainer_id = coalesce(p_trainer, trainer_id), end_date = p_end,
         note = nullif(left(trim(coalesce(p_note, '')), 300), '')
   where id = k.id;
end $$;

-- Anular un paquete (solo propietario / admin). p_refund: también anula el pago (devolvió el dinero).
create or replace function public.pt_void(p_package uuid, p_reason text, p_refund boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare k public.pt_packages;
begin
  if not public.is_owner() then raise exception 'Solo el propietario o el admin pueden anular un personalizado' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Escribe el motivo' using errcode = 'P0001'; end if;
  select * into k from public.pt_packages where id = p_package for update;
  if not found then raise exception 'Paquete no encontrado' using errcode = 'P0001'; end if;
  update public.pt_packages set status = 'void', void_reason = left(trim(p_reason), 200), voided_by = auth.uid(), voided_at = now() where id = k.id;
  if p_refund and k.payment_id is not null and exists (select 1 from public.payments where id = k.payment_id) then
    perform public.void_payment(k.payment_id, 'Personalizado anulado: ' || left(trim(p_reason), 180), false);
  end if;
end $$;

revoke all on function public.pt_sell(uuid, uuid, int, numeric, date, date, text, text) from public, anon;
revoke all on function public.pt_mark(uuid, text) from public, anon;
revoke all on function public.pt_unmark(bigint) from public, anon;
revoke all on function public.pt_update(uuid, uuid, date, text) from public, anon;
revoke all on function public.pt_void(uuid, text, boolean) from public, anon;
grant execute on function public.pt_sell(uuid, uuid, int, numeric, date, date, text, text), public.pt_mark(uuid, text),
  public.pt_unmark(bigint), public.pt_update(uuid, uuid, date, text), public.pt_void(uuid, text, boolean) to authenticated;

-- ─── CORTESÍAS ───
alter table public.payments add column if not exists period_start date;
alter table public.payments add column if not exists period_end   date;
alter table public.payments add column if not exists prev_state   jsonb;   -- membresía antes de la cortesía

create table if not exists public.gift_changes (
  id          bigserial primary key,
  payment_id  uuid,
  member_id   uuid references public.profiles(id) on delete cascade,
  action      text not null check (action in ('dar','editar','anular')),
  detail      text,
  changed_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  changed_at  timestamptz not null default now()
);
alter table public.gift_changes enable row level security;
grant select on public.gift_changes to authenticated;
drop policy if exists gift_changes_select on public.gift_changes;
create policy gift_changes_select on public.gift_changes for select using (public.is_owner());

-- Dar cortesía: ahora guarda el periodo regalado y la membresía anterior
create or replace function public.gift_membership(p_member uuid, p_plan text, p_start date, p_end date, p_reason text,
                                                  p_visits_limit int default null, p_visits_from date default null,
                                                  p_hours_from date default null)
returns void language plpgsql security definer set search_path = public as $$
declare m public.profiles; v_pay uuid;
begin
  if not public.is_owner() then raise exception 'Solo el propietario o el administrador pueden obsequiar membresías.' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Escribe el motivo de la cortesía.' using errcode = 'P0001'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'Fechas no válidas.' using errcode = 'P0001'; end if;
  select * into m from public.profiles where id = p_member for update;
  if not found then raise exception 'Persona no encontrada.' using errcode = 'P0001'; end if;
  insert into public.payments (member_id, amount, plan, method, note, created_by, period_start, period_end, prev_state)
  values (p_member, 0, p_plan, 'Cortesía', 'Obsequio · ' || left(trim(p_reason), 160), auth.uid(), p_start, p_end,
          jsonb_build_object('plan', m.plan, 'start_date', m.start_date, 'end_date', m.end_date, 'visits_limit', m.visits_limit,
                             'visits_from', m.visits_from, 'hours_from', m.hours_from))
  returning id into v_pay;
  update public.profiles
     set plan = p_plan, start_date = case when m.end_date is not null and m.end_date >= p_start - 1 and m.start_date is not null then m.start_date else p_start end,
         end_date = p_end, visits_limit = p_visits_limit, visits_from = p_visits_from, hours_from = p_hours_from
   where id = p_member;
  insert into public.gift_changes (payment_id, member_id, action, detail)
  values (v_pay, p_member, 'dar', p_plan || ' del ' || to_char(p_start, 'DD/MM/YYYY') || ' al ' || to_char(p_end, 'DD/MM/YYYY') || ' · ' || left(trim(p_reason), 160));
end $$;

-- Editar / extender una cortesía (solo propietario / admin)
create or replace function public.gift_edit(p_payment uuid, p_plan text, p_start date, p_end date, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare g public.payments; m public.profiles; later boolean; det text;
begin
  if not public.is_owner() then raise exception 'Solo el propietario o el administrador pueden editar cortesías.' using errcode = 'P0001'; end if;
  select * into g from public.payments where id = p_payment and method = 'Cortesía' for update;
  if not found then raise exception 'Cortesía no encontrada' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Escribe el motivo de la cortesía.' using errcode = 'P0001'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'Fechas no válidas.' using errcode = 'P0001'; end if;
  if p_plan !~ '^c[0-9]{1,2}$' then raise exception 'Para FLEX u OFF-PEAK anula la cortesía y vuelve a darla.' using errcode = 'P0001'; end if;
  later := exists (select 1 from public.payments x where x.member_id = g.member_id and x.created_at > g.created_at);
  if later and (p_start is distinct from g.period_start or p_end is distinct from g.period_end) then
    raise exception 'Esta persona tiene pagos después de la cortesía: cambia sus fechas desde Editar en su ficha.' using errcode = 'P0001';
  end if;
  det := concat_ws(' · ',
    case when p_plan is distinct from g.plan then 'plan ' || coalesce(g.plan, '—') || ' → ' || p_plan end,
    case when p_start is distinct from g.period_start or p_end is distinct from g.period_end
         then 'fechas ' || coalesce(to_char(g.period_start, 'DD/MM/YYYY'), '?') || '–' || coalesce(to_char(g.period_end, 'DD/MM/YYYY'), '?')
              || ' → ' || to_char(p_start, 'DD/MM/YYYY') || '–' || to_char(p_end, 'DD/MM/YYYY') end,
    case when 'Obsequio · ' || left(trim(p_reason), 160) is distinct from g.note then 'motivo: ' || left(trim(p_reason), 120) end);
  if det = '' then return; end if;
  update public.payments set plan = p_plan, note = 'Obsequio · ' || left(trim(p_reason), 160), period_start = p_start, period_end = p_end
   where id = g.id;
  if not later then
    select * into m from public.profiles where id = g.member_id for update;
    update public.profiles set plan = p_plan,
           start_date = case when (g.prev_state->>'end_date') is not null and (g.prev_state->>'end_date')::date >= p_start - 1 and (g.prev_state->>'start_date') is not null
                             then (g.prev_state->>'start_date')::date else p_start end,
           end_date = p_end, visits_limit = null, visits_from = null, hours_from = null
     where id = g.member_id;
  end if;
  insert into public.gift_changes (payment_id, member_id, action, detail) values (g.id, g.member_id, 'editar', det);
end $$;

-- Anular una cortesía (solo propietario / admin).
--  p_mode: 'restore' = la membresía vuelve a como estaba antes del regalo
--          'end'     = la membresía termina ayer (ya no entra)
--          'keep'    = solo se borra el registro, las fechas no cambian
create or replace function public.gift_void(p_payment uuid, p_reason text, p_mode text default 'restore')
returns void language plpgsql security definer set search_path = public as $$
declare g public.payments; later boolean; y date := (now() at time zone 'America/Guayaquil')::date - 1;
begin
  if not public.is_owner() then raise exception 'Solo el propietario o el administrador pueden anular cortesías.' using errcode = 'P0001'; end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then raise exception 'Escribe el motivo de la anulación' using errcode = 'P0001'; end if;
  if p_mode not in ('restore', 'end', 'keep') then raise exception 'Opción no válida' using errcode = 'P0001'; end if;
  select * into g from public.payments where id = p_payment and method = 'Cortesía' for update;
  if not found then raise exception 'Cortesía no encontrada (quizá ya fue anulada)' using errcode = 'P0001'; end if;
  later := exists (select 1 from public.payments x where x.member_id = g.member_id and x.created_at > g.created_at);
  if later and p_mode <> 'keep' then
    raise exception 'Esta persona tiene pagos después de la cortesía: anúlala con "solo borrar el registro" y ajusta las fechas desde Editar.' using errcode = 'P0001';
  end if;
  if p_mode = 'restore' then
    if g.prev_state is null then raise exception 'No se sabe cómo estaba la membresía antes de esta cortesía: elige "terminar la membresía" o "solo borrar el registro".' using errcode = 'P0001'; end if;
    update public.profiles set plan = g.prev_state->>'plan', start_date = (g.prev_state->>'start_date')::date, end_date = (g.prev_state->>'end_date')::date,
           visits_limit = (g.prev_state->>'visits_limit')::int, visits_from = (g.prev_state->>'visits_from')::date, hours_from = (g.prev_state->>'hours_from')::date
     where id = g.member_id;
  elsif p_mode = 'end' then
    update public.profiles set end_date = least(coalesce(end_date, y), y), start_date = least(coalesce(start_date, y), y) where id = g.member_id;
  end if;
  insert into public.gift_changes (payment_id, member_id, action, detail)
  values (g.id, g.member_id, 'anular', case p_mode when 'restore' then 'membresía vuelve a como estaba' when 'end' then 'membresía terminada' else 'solo se borró el registro' end
          || ' · ' || left(trim(p_reason), 160));
  perform public.void_payment(g.id, 'Cortesía anulada: ' || left(trim(p_reason), 180), false);
end $$;

revoke all on function public.gift_edit(uuid, text, date, date, text) from public, anon;
revoke all on function public.gift_void(uuid, text, text) from public, anon;
grant execute on function public.gift_edit(uuid, text, date, date, text), public.gift_void(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
