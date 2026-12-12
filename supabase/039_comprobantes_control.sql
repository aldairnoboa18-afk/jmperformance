-- 039 — Control de números de comprobante (cuadre con el banco)
-- • El N.º de comprobante que queda registrado es el de la foto (quien revisa lo confirma; el que escribió el cliente queda guardado).
-- • Un mismo N.º no se puede usar dos veces, salvo que se marque que esa transferencia pagó a varias personas (pareja, familia).
-- • La solicitud aprobada queda enlazada a su pago (para el cuadre en Contabilidad).
-- No modifica montos ni pagos existentes.

create or replace function public.ref_norm(t text) returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(t, ''), '[^0-9A-Za-z]', '', 'g'))
$$;

alter table public.payment_requests add column if not exists payment_id uuid references public.payments(id) on delete set null;
alter table public.payment_requests add column if not exists declared_reference text;   -- lo que escribió el cliente, si se corrigió
alter table public.payment_requests add column if not exists shared_ref boolean not null default false;
alter table public.payment_proofs  add column if not exists shared_ref boolean not null default false;

-- enlazar solicitudes ya aprobadas con el pago que crearon (mismo cliente, mismo monto, creado al aprobar)
update public.payment_requests r set payment_id = p.id
  from public.payments p
 where r.status = 'approved' and r.payment_id is null and p.member_id = r.member_id and p.amount = r.amount
   and abs(extract(epoch from (p.created_at - r.reviewed_at))) < 10;

-- ¿dónde se usó este N.º? (personal y contabilidad)
create or replace function public.ref_lookup(p_ref text, p_exclude_req uuid default null, p_exclude_payment uuid default null)
returns table(src text, member_name text, member_code text, at timestamptz, amount numeric, status text)
language sql stable security definer set search_path = public as $$
  select * from (
    select 'app'::text, pr.full_name, pr.code, r.created_at, r.amount, r.status
      from payment_requests r join profiles pr on pr.id = r.member_id
     where (public.is_staff() or public.is_accounting()) and length(public.ref_norm(p_ref)) >= 4
       and public.ref_norm(r.reference) = public.ref_norm(p_ref) and r.status in ('pending', 'approved')
       and r.id is distinct from p_exclude_req and r.payment_id is distinct from p_exclude_payment
    union all
    select 'recepcion', pr.full_name, pr.code, pp.created_at, p.amount, 'registrado'
      from payment_proofs pp join payments p on p.id = pp.payment_id join profiles pr on pr.id = pp.member_id
     where (public.is_staff() or public.is_accounting()) and length(public.ref_norm(p_ref)) >= 4
       and public.ref_norm(pp.reference) = public.ref_norm(p_ref)
       and pp.payment_id is distinct from p_exclude_payment
       and pp.payment_id not in (select r2.payment_id from payment_requests r2 where r2.id = p_exclude_req and r2.payment_id is not null)
  ) x order by 4 desc limit 10
$$;
revoke all on function public.ref_lookup(text, uuid, uuid) from public, anon;
grant execute on function public.ref_lookup(text, uuid, uuid) to authenticated;

-- usado en otro pago ya registrado (aprobado o adjuntado en recepción)?
create or replace function public.ref_taken(p_ref text, p_req uuid, p_payment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select length(public.ref_norm(p_ref)) >= 4 and (
    exists (select 1 from payment_requests r where r.status = 'approved' and public.ref_norm(r.reference) = public.ref_norm(p_ref)
             and r.id is distinct from p_req and r.payment_id is distinct from p_payment)
    or exists (select 1 from payment_proofs pp where public.ref_norm(pp.reference) = public.ref_norm(p_ref)
             and pp.payment_id is distinct from p_payment
             and pp.payment_id not in (select r2.payment_id from payment_requests r2 where r2.id = p_req and r2.payment_id is not null)))
$$;
revoke all on function public.ref_taken(text, uuid, uuid) from public, anon;

-- recepción: no se puede adjuntar un N.º ya usado en otro pago (salvo que se marque que pagó a varias personas)
create or replace function public.payment_proofs_ref_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.shared_ref and public.ref_taken(new.reference, null, new.payment_id) then
    raise exception 'El N.º de comprobante % ya está registrado en otro pago. Si esa transferencia pagó a varias personas, márcalo.', new.reference;
  end if;
  return new;
end $$;
drop trigger if exists payment_proofs_ref_guard on public.payment_proofs;
create trigger payment_proofs_ref_guard before insert on public.payment_proofs for each row execute function public.payment_proofs_ref_guard();

-- aprobar: el N.º confirmado con la foto es obligatorio en transferencias/DeUna y no puede repetirse
drop function if exists public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text);
create or replace function public.approve_payment_request(req_id uuid, p_start date, p_end date, p_amount numeric,
  p_visits_limit integer default null, p_visits_from date default null, p_hours_from date default null, p_plan text default null,
  p_reference text default null, p_shared boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare r public.payment_requests; m public.profiles; pl text; ref text; pay uuid;
begin
  if not public.is_staff() then raise exception 'No tienes permiso'; end if;
  if p_end is null then raise exception 'Falta la fecha de vencimiento'; end if;
  select * into r from public.payment_requests where id = req_id for update;
  if not found then raise exception 'Solicitud no encontrada'; end if;
  if r.status <> 'pending' then raise exception 'Esta solicitud ya fue procesada'; end if;
  pl := coalesce(nullif(trim(p_plan), ''), r.plan);
  if pl !~ '^[a-z0-9]{1,8}$' then raise exception 'Plan no válido'; end if;
  ref := coalesce(nullif(trim(p_reference), ''), nullif(trim(r.reference), ''));
  if coalesce(r.method, 'Transferencia') in ('Transferencia', 'DeUna') and length(public.ref_norm(ref)) < 4 then
    raise exception 'Escribe el N.º de comprobante tal como aparece en la foto';
  end if;
  if not coalesce(p_shared, false) and public.ref_taken(ref, r.id, null) then
    raise exception 'El N.º de comprobante % ya está registrado en otro pago. Revisa la foto; si esa transferencia pagó a varias personas, márcalo.', ref;
  end if;
  select * into m from public.profiles where id = r.member_id;
  insert into public.payments (member_id, amount, plan, method, note, created_by)
  values (r.member_id, coalesce(p_amount, r.amount), pl, r.method,
          (case when m.end_date is null then 'Inscripción' else 'Renovación' end)
          || case when pl <> r.plan then ' · plan corregido al revisar (eligió ' || r.plan || ')' else '' end, auth.uid())
  returning id into pay;
  update public.profiles
     set plan = pl, start_date = coalesce(p_start, start_date), end_date = p_end,
         visits_limit = p_visits_limit, visits_from = p_visits_from, hours_from = p_hours_from
   where id = r.member_id;
  update public.payment_requests
     set status = 'approved', amount = coalesce(p_amount, r.amount), plan = pl, payment_id = pay,
         declared_reference = case when public.ref_norm(ref) <> public.ref_norm(r.reference) then r.reference else declared_reference end,
         reference = ref, shared_ref = coalesce(p_shared, false),
         admin_note = case when pl <> r.plan then left(coalesce(admin_note || ' · ', '') || 'Plan corregido: eligió ' || r.plan || ', se aprobó ' || pl, 300) else admin_note end,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = req_id;
end $$;
revoke all on function public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text, text, boolean) from public, anon;
grant execute on function public.approve_payment_request(uuid, date, date, numeric, integer, date, date, text, text, boolean) to authenticated;

-- contabilidad: ver solicitudes (sin cambiar nada) y pagos con tarjeta para el cuadre
drop policy if exists payment_requests_select_contab on public.payment_requests;
create policy payment_requests_select_contab on public.payment_requests for select to authenticated using (public.is_accounting());
drop policy if exists orders_select_contab on public.orders;
create policy orders_select_contab on public.orders for select to authenticated using (public.is_accounting());

