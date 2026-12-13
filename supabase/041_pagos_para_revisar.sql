-- 041 — Pagos con algo raro quedan "para revisar" hasta que el propietario los revise y deje una nota.
-- Raro = transferencia/DeUna sin N.º de comprobante, sin foto, o con un N.º repetido en otro pago sin explicar a quiénes cubre.
-- No modifica pagos: solo guarda la revisión.
create table if not exists public.payment_checks (
  payment_id  uuid primary key references public.payments(id) on delete cascade,
  note        text not null,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz not null default now()
);
alter table public.payment_checks enable row level security;
drop policy if exists payment_checks_select on public.payment_checks;
create policy payment_checks_select on public.payment_checks for select to authenticated using (public.is_staff() or public.is_accounting());
grant select on public.payment_checks to authenticated;

create or replace function public.flagged_payments()
returns table(payment_id uuid, member_id uuid, paid_on date, amount numeric, method text, plan text, ref text, reasons text[], others text)
language sql stable security definer set search_path = public as $$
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
       and not exists (select 1 from payment_checks c where c.payment_id = p.id)
  ), d as (
    select t.*, (select string_agg(pr.full_name || ' (' || pr.code || ')', ', ')
                   from t t2 join profiles pr on pr.id = t2.member_id
                  where t2.id <> t.id and length(public.ref_norm(t.ref)) >= 4 and public.ref_norm(t2.ref) = public.ref_norm(t.ref)) as others
      from t
  )
  select id, member_id, paid_on, amount, method, plan, ref,
         array_remove(array[
           case when length(public.ref_norm(ref)) < 4 then 'Sin N.º de comprobante' end,
           case when not foto then 'Sin foto del comprobante' end,
           case when others is not null and not shared then 'N.º repetido en otro pago' end], null),
         others
    from d
   where (public.is_staff() or public.is_accounting())
     and (length(public.ref_norm(ref)) < 4 or not foto or (others is not null and not shared))
   order by paid_on desc
$$;
revoke all on function public.flagged_payments() from public, anon;
grant execute on function public.flagged_payments() to authenticated;

-- solo propietario/admin dejan la revisión
create or replace function public.payment_check(p_payment uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Solo el propietario puede marcar un pago como revisado'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Escribe qué revisaste (ej.: verificado en el banco, cubre a Ana y Luis)'; end if;
  insert into payment_checks (payment_id, note, reviewed_by) values (p_payment, left(trim(p_note), 300), auth.uid())
  on conflict (payment_id) do update set note = excluded.note, reviewed_by = excluded.reviewed_by, reviewed_at = now();
end $$;
revoke all on function public.payment_check(uuid, text) from public, anon;
grant execute on function public.payment_check(uuid, text) to authenticated;
