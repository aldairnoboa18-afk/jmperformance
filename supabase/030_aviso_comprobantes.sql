-- ════════════════════════════════════════════════════════════════
--  030 — Aviso de comprobantes nuevos
--  · Cuando un cliente envía un comprobante de transferencia desde su cuenta,
--    la base de datos avisa a la web (api/notify), que manda la notificación
--    al personal que puede aprobarlo (propietarios, administrador y empleados).
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create extension if not exists pg_net;
create or replace function public.notify_payment_request()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(
      url     := 'https://jmperformancecoca.com/api/notify',
      body    := jsonb_build_object('request_id', new.id),
      headers := jsonb_build_object('Content-Type', 'application/json')
    );
  exception when others then null;   -- un aviso que falla nunca bloquea el envío del comprobante
  end;
  return new;
end $$;
drop trigger if exists notify_payment_request on public.payment_requests;
create trigger notify_payment_request after insert on public.payment_requests
  for each row execute function public.notify_payment_request();
revoke execute on function public.notify_payment_request() from public, anon, authenticated;

-- El servidor (api/notify) necesita leer el comprobante para armar el aviso
grant select on public.payment_requests to service_role;

notify pgrst, 'reload schema';
