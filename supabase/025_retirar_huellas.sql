-- ════════════════════════════════════════════════════════════════
--  025 — "Retirar autorización" borra rostro Y huellas del torniquete
--  Antes solo funcionaba si la persona tenía foto; ahora también si solo
--  tiene huella registrada desde recepción.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create or replace function public.remove_face(p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if p_member <> auth.uid() and not public.is_staff() then raise exception 'Sin permiso'; end if;
  insert into public.face_photos as f (member_id, photo, status, error, consent_at, updated_at)
  values (p_member, '', 'remove', '', null, now())
  on conflict (member_id) do update set photo = '', status = 'remove', error = '', consent_at = null, updated_at = now();
  -- solicitudes abiertas de registro en el torniquete: se anulan
  update public.enroll_requests set status = 'cancel', message = 'Retiró la autorización', updated_at = now()
   where member_id = p_member and status in ('pending','working');
end $$;
revoke execute on function public.remove_face(uuid) from public, anon;
grant execute on function public.remove_face(uuid) to authenticated;
notify pgrst, 'reload schema';
