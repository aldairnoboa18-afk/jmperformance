-- ════════════════════════════════════════════════════════════════
--  049 — Avisos de novedades de caja al propietario y al admin
--  · Al cerrar una caja → aviso (cuadra / sobra / falta).
--  · Al subir foto de comprobante a un cobro marcado como Efectivo → aviso.
--  (el "cobro sin abrir caja" y el resumen de la mañana los hace api/notify)
-- ════════════════════════════════════════════════════════════════
create extension if not exists pg_net;

create or replace function public.notify_cash_closure()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  begin
    perform net.http_post(url := 'https://jmperformancecoca.com/api/notify',
      body := jsonb_build_object('closure_id', new.id), headers := jsonb_build_object('Content-Type', 'application/json'));
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists notify_cash_closure on public.cash_closures;
create trigger notify_cash_closure after insert on public.cash_closures for each row execute function public.notify_cash_closure();
revoke execute on function public.notify_cash_closure() from public, anon, authenticated;

create or replace function public.notify_payment_proof()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.payments p where p.id = new.payment_id and p.method = 'Efectivo') then
    begin
      perform net.http_post(url := 'https://jmperformancecoca.com/api/notify',
        body := jsonb_build_object('proof_id', new.id), headers := jsonb_build_object('Content-Type', 'application/json'));
    exception when others then null;
    end;
  end if;
  return new;
end $$;
drop trigger if exists notify_payment_proof on public.payment_proofs;
create trigger notify_payment_proof after insert on public.payment_proofs for each row execute function public.notify_payment_proof();
revoke execute on function public.notify_payment_proof() from public, anon, authenticated;

notify pgrst, 'reload schema';
