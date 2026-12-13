-- 042 — Ingresar el N.º de comprobante a un pago que no lo tiene (propietario/admin)
-- Sirve tanto para pagos aprobados desde la app como para los registrados en recepción con foto.
-- No cambia montos. No permite un N.º ya usado, salvo que se indique a quiénes cubre la transferencia.
create or replace function public.payment_set_reference(p_payment uuid, p_ref text, p_shared_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare rq uuid; n int; shared boolean := length(trim(coalesce(p_shared_note, ''))) >= 5;
begin
  if not public.is_owner() then raise exception 'Solo el propietario puede ingresar el N.º de comprobante'; end if;
  if length(public.ref_norm(p_ref)) < 4 then raise exception 'Escribe el N.º de comprobante tal como aparece en la foto o en el banco'; end if;
  select id into rq from payment_requests where payment_id = p_payment limit 1;
  if not shared and public.ref_taken(p_ref, rq, p_payment) then
    raise exception 'El N.º % ya está registrado en otro pago. Si esa transferencia pagó a varias personas, escribe a quiénes cubre.', p_ref;
  end if;
  if rq is not null then
    update payment_requests
       set declared_reference = coalesce(declared_reference, nullif(reference, '')), reference = trim(p_ref),
           shared_ref = shared_ref or shared, shared_note = case when shared then left(trim(p_shared_note), 300) else shared_note end
     where id = rq;
  else
    update payment_proofs set reference = trim(p_ref),
           shared_ref = shared_ref or shared, shared_note = case when shared then left(trim(p_shared_note), 300) else shared_note end
     where payment_id = p_payment;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Este pago no tiene foto: primero sube la captura en "Ver / corregir" (ahí mismo escribes el N.º)'; end if;
  end if;
end $$;
revoke all on function public.payment_set_reference(uuid, text, text) from public, anon;
grant execute on function public.payment_set_reference(uuid, text, text) to authenticated;
