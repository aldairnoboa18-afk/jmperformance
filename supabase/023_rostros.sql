-- ════════════════════════════════════════════════════════════════
--  023 — Rostro para el torniquete (foto desde la app o desde recepción)
--  · El cliente se toma una selfie en la app (o recepción le toma la foto).
--  · Antes debe aceptar el uso de su rostro (LOPDP: dato biométrico = dato sensible).
--  · El agente del gimnasio descarga las fotos pendientes y las carga en el terminal
--    Hikvision; el terminal dice si sirve o no, y el resultado vuelve aquí:
--      pending = esperando al agente · ok = rostro listo · error = repetir la foto
--      remove  = el cliente retiró su autorización → el agente lo borra del terminal
--  · Solo el propio cliente y el personal pueden ver la foto. Nadie la cambia
--    directamente: se usa submit_face / remove_face.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

create table if not exists public.face_photos (
  member_id  uuid primary key references public.profiles(id) on delete cascade,
  photo      text not null default '',               -- data:image/jpeg;base64,... (vacío si se retiró)
  status     text not null default 'pending' check (status in ('pending','ok','error','remove')),
  error      text not null default '',               -- motivo si el terminal no aceptó la foto
  consent_at timestamptz,                            -- cuándo aceptó el uso de su rostro
  consent_by uuid references public.profiles(id) on delete set null,   -- quién tomó la foto (el cliente o recepción)
  sent_at    timestamptz,                            -- cuándo respondió el terminal
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists face_photos_status_idx on public.face_photos(status) where status in ('pending','remove');
alter table public.face_photos enable row level security;

drop policy if exists face_photos_select on public.face_photos;
create policy face_photos_select on public.face_photos for select
  using (member_id = auth.uid() or public.is_staff());
grant select on public.face_photos to authenticated;
grant all on public.face_photos to service_role;
revoke all on public.face_photos from anon;

-- Enviar (o reemplazar) la foto. El propio cliente, o el personal para cualquier persona.
create or replace function public.submit_face(p_member uuid, p_photo text, p_consent boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if p_member <> auth.uid() and not public.is_staff() then raise exception 'Sin permiso'; end if;
  if not coalesce(p_consent, false) then raise exception 'Falta la autorización para usar el rostro'; end if;
  if not exists (select 1 from public.profiles where id = p_member and code ~* '^JMP0*[0-9]+$') then raise exception 'La persona no tiene código'; end if;
  if p_photo is null or p_photo not like 'data:image/jpeg;base64,%' or length(p_photo) < 4000 or length(p_photo) > 400000 then
    raise exception 'Foto no válida (debe ser JPG de menos de 280 KB)';
  end if;
  insert into public.face_photos as f (member_id, photo, status, error, consent_at, consent_by, sent_at, updated_at)
  values (p_member, p_photo, 'pending', '', now(), auth.uid(), null, now())
  on conflict (member_id) do update set photo = excluded.photo, status = 'pending', error = '', consent_at = now(),
    consent_by = auth.uid(), sent_at = null, updated_at = now();
end $$;

-- Retirar la autorización: se borra la foto y el agente quita el rostro del terminal.
create or replace function public.remove_face(p_member uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if p_member <> auth.uid() and not public.is_staff() then raise exception 'Sin permiso'; end if;
  update public.face_photos set photo = '', status = 'remove', error = '', consent_at = null, updated_at = now()
   where member_id = p_member;
end $$;

revoke execute on function public.submit_face(uuid, text, boolean) from public, anon;
revoke execute on function public.remove_face(uuid) from public, anon;
grant execute on function public.submit_face(uuid, text, boolean) to authenticated;
grant execute on function public.remove_face(uuid) to authenticated;

notify pgrst, 'reload schema';
