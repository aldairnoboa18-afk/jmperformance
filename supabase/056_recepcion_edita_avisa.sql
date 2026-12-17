-- ════════════════════════════════════════════════════════════════
--  056 — Recepción puede corregir clientes y pagos; Joe recibe aviso de cada cambio
--  · edit_payment / void_payment: recepción ya no se limita a "sus cobros de hoy".
--    (Los avisos "✏️ Pago corregido · … corrigió Erick" y "🚫 Pago anulado" ya existían.)
--  · guard_profile: recepción puede activar/desactivar CLIENTES (los permisos siguen siendo del dueño).
--  · edit_member: guardar la ficha del cliente + historial member_edits + aviso push a dueños/admin.
-- ════════════════════════════════════════════════════════════════

-- 1) Quitar la restricción "solo tus cobros de hoy" en corregir y anular
do $do$
declare f text; def text;
begin
  foreach f in array array['edit_payment','void_payment'] loop
    select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f;
    def := regexp_replace(def, 'if not public\.is_owner\(\) then\s+if pay\.created_by.*?end if;\s+end if;',
                          '-- (056) recepción puede corregir/anular cualquier pago; el dueño recibe aviso', '');
    if def ~ 'pay\.created_by is distinct from auth\.uid\(\)' then raise exception 'No se pudo quitar la restricción en %', f; end if;
    execute def;
  end loop;
end $do$;

-- 2) Activar/desactivar clientes: también recepción
create or replace function public.guard_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.id <> old.id or new.code <> old.code then
    raise exception 'No se puede cambiar el id ni el código';
  end if;
  if new.email is distinct from old.email
     and not (auth.uid() is null and (old.email like '%@sin-correo.jmperformancecoca.com' or old.role::text = 'cliente')) then
    raise exception 'No se puede cambiar el correo';
  end if;
  if auth.uid() is null then return new; end if;
  if auth.uid() = old.id and (new.role <> old.role or new.active <> old.active) then
    raise exception 'No puedes cambiar tu propio permiso ni desactivar tu propia cuenta';
  end if;
  if new.role <> old.role and not public.is_owner() then
    raise exception 'Solo el propietario puede cambiar permisos';
  end if;
  if new.active <> old.active and not public.is_owner()
     and not (public.is_staff() and old.role::text = 'cliente' and new.role::text = 'cliente') then
    raise exception 'Solo el propietario puede desactivar cuentas del personal';
  end if;
  if (old.role::text in ('propietario','admin') or new.role::text in ('propietario','admin'))
     and (new.role <> old.role or new.active <> old.active) and not public.is_admin() then
    raise exception 'Solo el administrador puede asignar o quitar el rol de propietario o administrador';
  end if;
  return new;
end $$;

-- 3) Historial de cambios en la ficha del cliente
create table if not exists public.member_edits (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid references public.profiles(id) on delete cascade,
  before     jsonb not null,
  after      jsonb not null,
  edited_by  uuid,
  edited_at  timestamptz not null default now()
);
create index if not exists member_edits_at_idx on public.member_edits(edited_at desc);
alter table public.member_edits enable row level security;
drop policy if exists member_edits_select on public.member_edits;
create policy member_edits_select on public.member_edits for select using (public.is_owner());
grant select on public.member_edits to authenticated;
grant all on public.member_edits to service_role;
revoke all on public.member_edits from anon;

create or replace function public.edit_member(p_member uuid, p_patch jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o public.profiles; n public.profiles; ob jsonb; nb jsonb; k text;
  bef jsonb := '{}'; aft jsonb := '{}';
  keys text[] := array['full_name','phone','cedula','plan','start_date','end_date','routine','ext_trainer_id',
                       'visits_limit','visits_from','hours_from','balance_due','balance_due_by','active'];
begin
  if not public.is_staff() then raise exception 'No tienes permiso' using errcode = 'P0001'; end if;
  select * into o from public.profiles where id = p_member for update;
  if not found then raise exception 'Ese cliente ya no existe' using errcode = 'P0001'; end if;
  if o.role::text <> 'cliente' and not public.is_owner() then
    raise exception 'Solo puedes editar clientes' using errcode = 'P0001';
  end if;
  n := jsonb_populate_record(o, coalesce(p_patch, '{}'::jsonb)
         - coalesce((select array_agg(x) from jsonb_object_keys(coalesce(p_patch, '{}'::jsonb)) x where x <> all(keys)), '{}'::text[]));
  update public.profiles set
    full_name = n.full_name, phone = n.phone, cedula = n.cedula, plan = n.plan,
    start_date = n.start_date, end_date = n.end_date, routine = n.routine, ext_trainer_id = n.ext_trainer_id,
    visits_limit = n.visits_limit, visits_from = n.visits_from, hours_from = n.hours_from,
    balance_due = n.balance_due, balance_due_by = n.balance_due_by, active = n.active
  where id = p_member
  returning * into n;
  ob := to_jsonb(o); nb := to_jsonb(n);
  foreach k in array keys loop
    if (ob -> k) is distinct from (nb -> k) then
      bef := bef || jsonb_build_object(k, ob -> k);
      aft := aft || jsonb_build_object(k, nb -> k);
    end if;
  end loop;
  if aft <> '{}'::jsonb then
    insert into public.member_edits (member_id, before, after, edited_by) values (p_member, bef, aft, auth.uid());
  end if;
  return aft;
end $$;
revoke all on function public.edit_member(uuid, jsonb) from public, anon;
grant execute on function public.edit_member(uuid, jsonb) to authenticated;

-- 4) Aviso push de cada cambio en la ficha (a dueños y admin, menos a quien lo hizo)
create or replace function public.notify_member_edit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(url := 'https://jmperformancecoca.com/api/notify',
      body := jsonb_build_object('member_edit_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json'));
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists notify_member_edit on public.member_edits;
create trigger notify_member_edit after insert on public.member_edits for each row execute function public.notify_member_edit();
revoke execute on function public.notify_member_edit() from public, anon, authenticated;

notify pgrst, 'reload schema';
