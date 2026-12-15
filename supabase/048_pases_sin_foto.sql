-- ════════════════════════════════════════════════════════════════
--  048 — Los pases diarios no llevan foto del comprobante
--  "Para revisar" (flagged_payments) ya no muestra los pases diarios
--  (plan 'dia') aunque se hayan cobrado por transferencia o DeUna.
-- ════════════════════════════════════════════════════════════════
create or replace function public.flagged_payments()
 returns table(payment_id uuid, member_id uuid, paid_on date, amount numeric, method text, plan text, ref text, reasons text[], others text)
 language sql stable security definer set search_path to 'public'
as $function$
  with t as (
    select p.id, p.member_id, p.paid_on, p.amount, p.method, p.plan,
           coalesce((select r.reference from payment_requests r where r.payment_id = p.id),
                    (select max(pp.reference) from payment_proofs pp where pp.payment_id = p.id)) as ref,
           (exists (select 1 from payment_requests r where r.payment_id = p.id)
            or exists (select 1 from payment_proofs pp where pp.payment_id = p.id)) as foto,
           (exists (select 1 from payment_requests r where r.payment_id = p.id and r.shared_note is not null)
            or exists (select 1 from payment_proofs pp where pp.payment_id = p.id and pp.shared_note is not null)) as shared
      from payments p
     where p.method in ('Transferencia', 'DeUna')
       and coalesce(p.plan, '') <> 'dia'                       -- pases diarios: sin foto
       and not exists (select 1 from payment_checks c where c.payment_id = p.id)
  ), d as (
    select t.*, (select string_agg(pr.full_name || ' (' || pr.code || ')', ', ')
                   from t t2 join profiles pr on pr.id = t2.member_id
                  where t2.id <> t.id and length(public.ref_norm(t.ref)) >= 4 and public.ref_norm(t2.ref) = public.ref_norm(t.ref)) as others
      from t
  )
  select id, member_id, paid_on, amount, method, plan, ref,
         array_remove(array[
           case when not foto then 'Sin foto del comprobante' end,
           case when others is not null and not shared then 'N.º repetido en otro pago' end], null),
         others
    from d
   where (public.is_staff() or public.is_accounting())
     and (not foto or (others is not null and not shared))
   order by paid_on desc
$function$;
notify pgrst, 'reload schema';
