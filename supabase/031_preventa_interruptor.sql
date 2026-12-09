-- ════════════════════════════════════════════════════════════════
--  031 — Interruptor de la preventa
--  · La preventa ya no termina sola por fecha: sigue activa hasta que el
--    propietario (o el administrador) la apaga desde la app (Resumen → Preventa).
--  · La web pública, la app y el pago en línea leen este interruptor.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create table if not exists public.app_settings (
  key        text primary key,
  value      jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.app_settings enable row level security;
drop policy if exists app_settings_read on public.app_settings;
create policy app_settings_read on public.app_settings for select using (key = 'preventa');
grant select on public.app_settings to anon, authenticated;
grant all on public.app_settings to service_role;

insert into public.app_settings (key, value) values ('preventa', '{"active": true}')
on conflict (key) do nothing;

-- ¿Está activa la preventa? (cualquiera puede consultarlo)
create or replace function public.preventa_active() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value->>'active')::boolean from public.app_settings where key = 'preventa'), true)
$$;
grant execute on function public.preventa_active() to anon, authenticated, service_role;

-- Encender / apagar la preventa: solo propietario o administrador
create or replace function public.set_preventa(p_active boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Solo el propietario puede cambiar la preventa'; end if;
  insert into public.app_settings (key, value, updated_by, updated_at)
  values ('preventa', jsonb_build_object('active', p_active, 'changed_at', now()), auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  return p_active;
end $$;
revoke execute on function public.set_preventa(boolean) from public, anon;
grant execute on function public.set_preventa(boolean) to authenticated;

notify pgrst, 'reload schema';
