-- ════════════════════════════════════════════════════════════════
--  019 — Notificaciones
--  · Cada celular o computadora que activa las notificaciones queda guardado aquí.
--  · Al registrarse CUALQUIER pago (recepción, transferencia aprobada, abono,
--    tarjeta, cortesía), la base de datos avisa a la web (api/notify), que manda
--    la notificación al propietario y al administrador.
--  · El aviso de vencimiento (7 días antes) lo manda la web cada mañana.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1) Dispositivos que aceptaron notificaciones
create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  ua         text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;

-- Cada persona maneja solo sus propios dispositivos
drop policy if exists push_subs_select on public.push_subscriptions;
create policy push_subs_select on public.push_subscriptions for select using (user_id = auth.uid());
drop policy if exists push_subs_insert on public.push_subscriptions;
create policy push_subs_insert on public.push_subscriptions for insert with check (user_id = auth.uid());
drop policy if exists push_subs_update on public.push_subscriptions;
create policy push_subs_update on public.push_subscriptions for update using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists push_subs_delete on public.push_subscriptions;
create policy push_subs_delete on public.push_subscriptions for delete using (user_id = auth.uid());
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;
revoke all on public.push_subscriptions from anon;

-- 2) Registro de avisos ya enviados (para no repetir). Solo lo usa el servidor.
create table if not exists public.notify_log (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null,          -- 'pago' | 'venc7'
  ref        text not null,          -- id del pago | cliente + fecha de vencimiento
  detail     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (kind, ref)
);
alter table public.notify_log enable row level security;   -- sin políticas: nadie desde la web
grant all on public.notify_log to service_role;
revoke all on public.notify_log from anon, authenticated;

-- 3) Al entrar un pago, avisar a la web (sin esperar: el pago se guarda igual aunque el aviso falle)
create extension if not exists pg_net;
create or replace function public.notify_payment()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url     := 'https://jmperformancecoca.com/api/notify',
      body    := jsonb_build_object('payment_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json')
    );
  exception when others then null;   -- un aviso que falla nunca bloquea el cobro
  end;
  return new;
end $$;
drop trigger if exists notify_payment on public.payments;
create trigger notify_payment after insert on public.payments
  for each row execute function public.notify_payment();
revoke execute on function public.notify_payment() from public, anon, authenticated;

notify pgrst, 'reload schema';
