-- ════════════════════════════════════════════════════════════════
--  031 — "Usa la app": último ingreso de cada cliente a la app
--  Solo el personal (recepción, propietario, admin) puede consultarlo.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create or replace function public.staff_app_usage()
returns table(member_id uuid, last_sign_in timestamptz, push boolean)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  return query
    select p.id, u.last_sign_in_at,
           exists (select 1 from public.push_subscriptions s where s.user_id = p.id)
      from public.profiles p
      join auth.users u on u.id = p.id
     where p.email not like '%@sin-correo.jmperformancecoca.com'
       and u.last_sign_in_at is not null;
end $$;
revoke execute on function public.staff_app_usage() from public, anon;
grant execute on function public.staff_app_usage() to authenticated;
notify pgrst, 'reload schema';
