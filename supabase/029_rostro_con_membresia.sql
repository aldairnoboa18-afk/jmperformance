-- ════════════════════════════════════════════════════════════════
--  029 — Sin membresía no hay rostro desde la app
--  Un cliente sin membresía registrada (o vencida) no puede subir su selfie
--  para el torniquete. Recepción sí puede (por ejemplo, el día que se inscribe).
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create or replace function public.submit_face(p_member uuid, p_photo text, p_consent boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if p_member <> auth.uid() and not public.is_staff() then raise exception 'Sin permiso'; end if;
  if not coalesce(p_consent, false) then raise exception 'Falta la autorización para usar el rostro'; end if;
  if not exists (select 1 from public.profiles where id = p_member and code ~* '^JMP0*[0-9]+$') then raise exception 'La persona no tiene código'; end if;
  if p_member = auth.uid() and not public.is_staff() and exists (
       select 1 from public.profiles where id = p_member and role = 'cliente'
          and (end_date is null or end_date < (now() at time zone 'America/Guayaquil')::date)) then
    raise exception 'Activa tu membresía para registrar tu rostro';
  end if;
  if p_photo is null or p_photo not like 'data:image/jpeg;base64,%' or length(p_photo) < 4000 or length(p_photo) > 400000 then
    raise exception 'Foto no válida (debe ser JPG de menos de 280 KB)';
  end if;
  insert into public.face_photos as f (member_id, photo, status, error, consent_at, consent_by, sent_at, updated_at)
  values (p_member, p_photo, 'pending', '', now(), auth.uid(), null, now())
  on conflict (member_id) do update set photo = excluded.photo, status = 'pending', error = '', consent_at = now(),
    consent_by = auth.uid(), sent_at = null, updated_at = now();
end $$;
revoke execute on function public.submit_face(uuid, text, boolean) from public, anon;
grant execute on function public.submit_face(uuid, text, boolean) to authenticated;
notify pgrst, 'reload schema';
