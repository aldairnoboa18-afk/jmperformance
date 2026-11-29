-- ════════════════════════════════════════════════════════════════
--  017 — Dar acceso a la app a clientes registrados sin correo
--  Antes no se podía cambiar el correo de ningún perfil. Ahora se permite UN caso:
--  reemplazar el usuario interno "@sin-correo.jmperformancecoca.com" por el correo
--  real del cliente, y solo desde el servidor (api/set-email). Nadie puede cambiar
--  el correo real de una cuenta.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create or replace function public.guard_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.id <> old.id or new.code <> old.code then
    raise exception 'No se puede cambiar el id ni el código';
  end if;
  if new.email is distinct from old.email
     and not (auth.uid() is null and old.email like '%@sin-correo.jmperformancecoca.com') then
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
