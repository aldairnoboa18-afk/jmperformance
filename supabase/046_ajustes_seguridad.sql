-- ════════════════════════════════════════════════════════════════
--  046 — Ajustes de seguridad pedidos por el revisor de Supabase (14/12/2026)
--   · La función del control de N.º repetido es interna (trigger): nadie debe poder llamarla.
--     (Los triggers siguen funcionando igual: el permiso solo se revisa al crear el trigger.)
--   · ref_norm con search_path fijo.
-- ════════════════════════════════════════════════════════════════
revoke execute on function public.payment_proofs_ref_guard() from public, anon, authenticated;
alter function public.ref_norm(text) set search_path = public;
