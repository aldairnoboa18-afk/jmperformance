-- ════════════════════════════════════════════════════════════════
--  043 — Abrir el torniquete desde la app (pase diario y aperturas manuales)
--  Recepción cobra un pase diario → la app pide abrir el torniquete →
--  el agente biométrico (PC de recepción) lo recoge en 1-2 s y lo abre.
--  Cada apertura queda anotada: quién, cuándo, por qué y si el torniquete respondió.
--  El agente consulta directo a Supabase (no gasta funciones de Vercel)
--  con la misma clave del equipo (DEVICE_KEY); aquí solo se guarda su huella sha256.
-- ════════════════════════════════════════════════════════════════
create table if not exists public.door_opens (
  id           bigserial primary key,
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid() references public.profiles(id) on delete set null,
  reason       text not null,
  visitor_name text,
  payment_id   uuid,
  status       text not null default 'pending' check (status in ('pending','sent','ok','error','expired')),
  done_at      timestamptz,
  message      text
);
create index if not exists door_opens_pending on public.door_opens (created_at) where status in ('pending','sent');
alter table public.door_opens enable row level security;
grant select on public.door_opens to authenticated;
drop policy if exists door_opens_select_staff on public.door_opens;
create policy door_opens_select_staff on public.door_opens for select using (public.is_staff());

-- Claves de equipos (solo la huella sha256; nadie la puede leer desde la app)
create table if not exists public.device_secrets (name text primary key, key_sha256 text not null);
alter table public.device_secrets enable row level security;
revoke all on public.device_secrets from anon, authenticated;

create or replace function public.device_key_ok(p_key text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.device_secrets
                 where name = 'agente' and key_sha256 = encode(sha256(convert_to(coalesce(p_key,''), 'UTF8')), 'hex'));
$$;
revoke all on function public.device_key_ok(text) from public, anon, authenticated;

-- Recepción / propietario / admin: pedir que se abra el torniquete
create or replace function public.door_open(p_reason text, p_visitor text default null, p_payment uuid default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_staff() then raise exception 'Solo recepción, propietarios o admin pueden abrir el torniquete'; end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'Escribe el motivo de la apertura'; end if;
  insert into public.door_opens (reason, visitor_name, payment_id)
  values (trim(p_reason), nullif(trim(coalesce(p_visitor,'')), ''), p_payment)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.door_open(text, text, uuid) from public, anon;
grant execute on function public.door_open(text, text, uuid) to authenticated;

-- Agente: recoger las aperturas pendientes (las de más de 60 s vencen: el visitante ya no está ahí)
create or replace function public.door_take(p_key text)
returns table (id bigint, reason text, visitor_name text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.device_key_ok(p_key) then raise exception 'Clave del equipo no válida'; end if;
  update public.door_opens d set status = 'expired', done_at = now(), message = 'Venció: el agente no la recogió a tiempo (¿PC de recepción apagada?)'
   where d.status = 'pending' and d.created_at < now() - interval '60 seconds';
  return query
    update public.door_opens d set status = 'sent'
     where d.status = 'pending'
     returning d.id, d.reason, d.visitor_name;
end $$;
revoke all on function public.door_take(text) from public;
grant execute on function public.door_take(text) to anon, authenticated;

-- Agente: avisar si el torniquete se abrió
create or replace function public.door_done(p_key text, p_id bigint, p_ok boolean, p_message text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.device_key_ok(p_key) then raise exception 'Clave del equipo no válida'; end if;
  update public.door_opens set status = case when p_ok then 'ok' else 'error' end, done_at = now(),
         message = left(coalesce(p_message, ''), 300)
   where id = p_id and status = 'sent';
end $$;
revoke all on function public.door_done(text, bigint, boolean, text) from public;
grant execute on function public.door_done(text, bigint, boolean, text) to anon, authenticated;

-- La clave del agente (sha256 de DEVICE_KEY) se carga aparte, fuera del repositorio:
--   insert into public.device_secrets values ('agente', '<sha256 hex>') on conflict (name) do update set key_sha256 = excluded.key_sha256;

notify pgrst, 'reload schema';
