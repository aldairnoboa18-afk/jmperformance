-- ════════════════════════════════════════════════════════════════
--  024 — Registrar rostro o huella EN EL TORNIQUETE desde recepción
--  Para clientes sin celular: recepción toca "Rostro en el torniquete" o
--  "Huella en el torniquete" en la ficha; el agente del gimnasio pone el
--  terminal Hikvision en modo captura, el cliente se para frente a él (o pone
--  el dedo) y el resultado vuelve aquí:
--    pending = esperando al agente · working = el terminal está capturando
--    ok = registrado · error = no se pudo (ver message) · cancel = anulado
--  El rostro capturado también se guarda en face_photos (estado ok), así queda
--  respaldado igual que una selfie de la app.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

create table if not exists public.enroll_requests (
  id         bigint generated always as identity primary key,
  member_id  uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('face','finger')),
  finger_no  int  not null default 1 check (finger_no between 1 and 10),
  status     text not null default 'pending' check (status in ('pending','working','ok','error','cancel')),
  message    text not null default '',
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists enroll_requests_open_idx on public.enroll_requests(created_at) where status in ('pending','working');
create index if not exists enroll_requests_member_idx on public.enroll_requests(member_id, kind);
alter table public.enroll_requests enable row level security;

drop policy if exists enroll_requests_select on public.enroll_requests;
create policy enroll_requests_select on public.enroll_requests for select
  using (member_id = auth.uid() or public.is_staff());
grant select on public.enroll_requests to authenticated;
grant all on public.enroll_requests to service_role;
revoke all on public.enroll_requests from anon;

-- Pedir un registro en el torniquete (solo el personal, con la autorización del cliente).
create or replace function public.request_enroll(p_member uuid, p_kind text, p_finger int, p_consent boolean)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if not public.is_staff() then raise exception 'Sin permiso'; end if;
  if not coalesce(p_consent, false) then raise exception 'Falta la autorización del cliente'; end if;
  if p_kind not in ('face','finger') then raise exception 'Tipo no válido'; end if;
  if not exists (select 1 from public.profiles where id = p_member and code ~* '^JMP0*[0-9]+$') then raise exception 'La persona no tiene código'; end if;
  -- el terminal captura de a uno: se anulan las solicitudes abiertas de esta persona
  update public.enroll_requests set status = 'cancel', message = 'Reemplazada por una nueva', updated_at = now()
   where member_id = p_member and status in ('pending','working');
  insert into public.enroll_requests (member_id, kind, finger_no, created_by)
  values (p_member, p_kind, coalesce(p_finger, 1), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.cancel_enroll(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_staff() then raise exception 'Sin permiso'; end if;
  update public.enroll_requests set status = 'cancel', message = 'Anulada en recepción', updated_at = now()
   where id = p_id and status in ('pending','working');
end $$;

revoke execute on function public.request_enroll(uuid, text, int, boolean) from public, anon;
revoke execute on function public.cancel_enroll(bigint) from public, anon;
grant execute on function public.request_enroll(uuid, text, int, boolean) to authenticated;
grant execute on function public.cancel_enroll(bigint) to authenticated;

notify pgrst, 'reload schema';
