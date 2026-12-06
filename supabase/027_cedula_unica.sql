-- ════════════════════════════════════════════════════════════════
--  027 — Una cédula = una sola cuenta (evita clientes repetidos)
--  · Al registrarse en la app, si la cédula ya existe, no se crea otra cuenta:
--    se le dice que ya está inscrito y que pida en recepción el acceso a la app
--    (recepción usa "Dar acceso a la app" en su ficha, con su correo).
--  · Respaldo en la base: nadie (app, recepción, edición) puede guardar una
--    cédula que ya tiene otra cuenta. Los duplicados viejos no se tocan.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

create or replace function public.norm_cedula(t text) returns text
language sql immutable set search_path = public as $$
  select nullif(regexp_replace(coalesce(t, ''), '\D', '', 'g'), '')
$$;

-- ¿La cédula ya tiene cuenta?  null = libre · 'recepcion' = la inscribieron en el gimnasio · 'app' = ya tiene cuenta con correo
-- (no revela nombre ni datos: solo si existe)
create or replace function public.cedula_taken(p_cedula text) returns text
language sql stable security definer set search_path = public as $$
  select case
    when length(coalesce(public.norm_cedula(p_cedula), '')) < 10 then null
    when exists (select 1 from public.profiles where public.norm_cedula(cedula) = public.norm_cedula(p_cedula)
                 and email not like '%@sin-correo.jmperformancecoca.com') then 'app'
    when exists (select 1 from public.profiles where public.norm_cedula(cedula) = public.norm_cedula(p_cedula)) then 'recepcion'
    else null end
$$;
revoke execute on function public.cedula_taken(text) from public;
grant execute on function public.cedula_taken(text) to anon, authenticated;

create or replace function public.cedula_unique_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if length(coalesce(public.norm_cedula(new.cedula), '')) >= 10
     and (tg_op = 'INSERT' or public.norm_cedula(new.cedula) is distinct from public.norm_cedula(old.cedula))
     and exists (select 1 from public.profiles p where p.id <> new.id and public.norm_cedula(p.cedula) = public.norm_cedula(new.cedula)) then
    raise exception 'Ya existe una cuenta con la cédula %. No se pueden repetir clientes: usa la cuenta que ya existe.', public.norm_cedula(new.cedula)
      using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.cedula_unique_guard() from public, anon, authenticated;

drop trigger if exists cedula_unique_guard on public.profiles;
create trigger cedula_unique_guard before insert or update of cedula on public.profiles
  for each row execute function public.cedula_unique_guard();

notify pgrst, 'reload schema';
