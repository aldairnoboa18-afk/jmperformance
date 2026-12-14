-- ════════════════════════════════════════════════════════════════
--  044 — Corregir el correo mal escrito de un cliente
--  Recepción / propietario / admin, desde la ficha del cliente → "Cambiar correo".
--  El cambio lo hace SOLO el servidor (api/set-email con {change:true}); nunca cuentas del personal.
--  Cada cambio queda anotado (correo anterior, nuevo, quién y cuándo) para cualquier reclamo.
-- ════════════════════════════════════════════════════════════════
create table if not exists public.email_changes (
  id          bigserial primary key,
  member_id   uuid not null references public.profiles(id) on delete cascade,
  old_email   text not null,
  new_email   text not null,
  changed_by  uuid references public.profiles(id) on delete set null,
  changed_at  timestamptz not null default now()
);
alter table public.email_changes enable row level security;
grant select on public.email_changes to authenticated;
drop policy if exists email_changes_select_staff on public.email_changes;
create policy email_changes_select_staff on public.email_changes for select using (public.is_staff());

create or replace function public.guard_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.id <> old.id or new.code <> old.code then
    raise exception 'No se puede cambiar el id ni el código';
  end if;
  -- correo: solo el servidor (sin sesión de usuario), y solo de clientes o de usuarios internos "@sin-correo"
  if new.email is distinct from old.email
     and not (auth.uid() is null and (old.email like '%@sin-correo.jmperformancecoca.com' or old.role::text = 'cliente')) then
    raise exception 'No se puede cambiar el correo';
  end if;
  if auth.uid() is null then return new; end if;  -- servidor / SQL Editor de Supabase
  if auth.uid() = old.id and (new.role <> old.role or new.active <> old.active) then
    raise exception 'No puedes cambiar tu propio permiso ni desactivar tu propia cuenta';
  end if;
  if (new.role <> old.role or new.active <> old.active) and not public.is_owner() then
    raise exception 'Solo el propietario puede cambiar permisos o desactivar cuentas';
  end if;
  if (old.role::text in ('propietario','admin') or new.role::text in ('propietario','admin'))
     and (new.role <> old.role or new.active <> old.active) and not public.is_admin() then
    raise exception 'Solo el administrador puede asignar o quitar el rol de propietario o administrador';
  end if;
  return new;
end $$;
revoke execute on function public.guard_profile() from public, anon, authenticated;

notify pgrst, 'reload schema';
