-- ════════════════════════════════════════════════════════════════
--  057 — Endurecer seguridad (antes de una prueba de ataque)
--  1) Quitar permisos sobrantes (TRUNCATE / TRIGGER / REFERENCES) a anon y authenticated.
--  2) Pagos: "registró" y la hora SIEMPRE son los reales (nadie puede registrar a nombre de otro).
--  3) Cambios en clientes hechos por recepción FUERA de "Editar" (p. ej. desde la consola
--     del navegador) también quedan en el historial y avisan al dueño.
--     Los cambios que van junto a un cobro (inscribir, renovar, abono, aprobar) no avisan
--     como edición: notify.js los reconoce porque hay un pago de esa persona en ese momento.
-- ════════════════════════════════════════════════════════════════

-- 1) Permisos sobrantes
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r','p') loop
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke execute on function public.ext_trainer_guard() from public, anon, authenticated;

-- 2) Pagos: quién y cuándo, siempre los reales
create or replace function public.payment_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null then
    new.created_by := auth.uid();
    new.created_at := now();
    if new.paid_on > (now() at time zone 'America/Guayaquil')::date then
      raise exception 'La fecha del pago no puede ser futura';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists payment_stamp on public.payments;
create trigger payment_stamp before insert on public.payments for each row execute function public.payment_stamp();
revoke execute on function public.payment_stamp() from public, anon, authenticated;

-- 3) Historial también de los cambios directos
alter table public.member_edits add column if not exists source text not null default 'ficha';

create or replace function public.profile_audit()
returns trigger language plpgsql security definer set search_path = public as $$
declare ob jsonb; nb jsonb; k text; bef jsonb := '{}'; aft jsonb := '{}';
  keys text[] := array['full_name','phone','cedula','plan','start_date','end_date','active','balance_due','balance_due_by'];
begin
  if auth.uid() is null or coalesce(current_setting('jmp.edit_member', true), '') = '1' then return null; end if;
  if old.role::text <> 'cliente' or not public.is_staff() or public.is_owner() then return null; end if;
  ob := to_jsonb(old); nb := to_jsonb(new);
  foreach k in array keys loop
    if (ob -> k) is distinct from (nb -> k) then
      bef := bef || jsonb_build_object(k, ob -> k);
      aft := aft || jsonb_build_object(k, nb -> k);
    end if;
  end loop;
  if aft <> '{}'::jsonb then
    insert into public.member_edits (member_id, before, after, edited_by, source) values (new.id, bef, aft, auth.uid(), 'directo');
  end if;
  return null;
end $$;
drop trigger if exists profile_audit on public.profiles;
create trigger profile_audit after update on public.profiles for each row execute function public.profile_audit();
revoke execute on function public.profile_audit() from public, anon, authenticated;

-- edit_member marca su transacción para que el trigger no duplique el registro
do $do$
declare def text;
begin
  select pg_get_functiondef('public.edit_member(uuid,jsonb)'::regprocedure) into def;
  if def !~ 'jmp\.edit_member' then
    def := replace(def, 'update public.profiles set', 'perform set_config(''jmp.edit_member'', ''1'', true);
  update public.profiles set');
    execute def;
  end if;
end $do$;

notify pgrst, 'reload schema';
