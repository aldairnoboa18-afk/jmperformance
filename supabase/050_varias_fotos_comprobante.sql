-- ════════════════════════════════════════════════════════════════
--  050 — Varias fotos en el comprobante que envía el cliente desde la app
--  (p. ej. pagó desde dos cuentas distintas). La primera va en `proof`
--  y hasta 3 más en `extra_proofs`.
-- ════════════════════════════════════════════════════════════════
alter table public.payment_requests add column if not exists extra_proofs text[] not null default '{}';
alter table public.payment_requests drop constraint if exists payment_requests_extra_proofs_check;
alter table public.payment_requests add constraint payment_requests_extra_proofs_check
  check (cardinality(extra_proofs) <= 3 and length(array_to_string(extra_proofs, '')) <= 4500000);
notify pgrst, 'reload schema';
