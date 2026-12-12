-- ════════════════════════════════════════════════════════════════
--  032 — Varios comprobantes por pago
--  Al corregir un pago se pueden agregar capturas y quitar algunas sin
--  borrar las demás. Mismas reglas que "Corregir pago": el propietario
--  cualquiera; recepción solo los cobros que registró hoy.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create or replace function public.payment_proofs_change(
  p_payment uuid,
  p_edit uuid default null,         -- corrección (payment_edits) a la que se anota el cambio
  p_add text[] default '{}',        -- capturas nuevas (data:image/...)
  p_remove uuid[] default '{}',     -- ids de payment_proofs a quitar
  p_reference text default null)    -- n.º de comprobante para todas, o null = no cambiar
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  pay record; today_ec date := (now() at time zone 'America/Guayaquil')::date;
  img text; n_add int := 0; n_del int := 0; act text := '';
begin
  if not public.is_staff() then raise exception 'No tienes permiso' using errcode = 'P0001'; end if;
  select * into pay from public.payments where id = p_payment;
  if not found then raise exception 'Ese pago ya no existe' using errcode = 'P0001'; end if;
  if not public.is_owner() then
    if pay.created_by is distinct from auth.uid() or (pay.created_at at time zone 'America/Guayaquil')::date <> today_ec then
      raise exception 'Solo puedes cambiar los comprobantes de los cobros que registraste hoy.' using errcode = 'P0001';
    end if;
  end if;
  if coalesce(array_length(p_add, 1), 0) > 6 then raise exception 'Máximo 6 capturas a la vez' using errcode = 'P0001'; end if;

  if coalesce(array_length(p_remove, 1), 0) > 0 then
    delete from public.payment_proofs where payment_id = pay.id and id = any(p_remove);
    get diagnostics n_del = row_count;
  end if;
  foreach img in array coalesce(p_add, '{}') loop
    if length(img) >= 1500000 then raise exception 'Una captura es muy pesada' using errcode = 'P0001'; end if;
    insert into public.payment_proofs (payment_id, member_id, reference, proof, created_by)
    values (pay.id, pay.member_id, left(coalesce(trim(p_reference), ''), 80), img, auth.uid());
    n_add := n_add + 1;
  end loop;
  if p_reference is not null then
    update public.payment_proofs set reference = left(trim(p_reference), 80) where payment_id = pay.id;
  end if;

  act := concat_ws(' · ', case when n_add > 0 then n_add || ' agregado' || case when n_add > 1 then 's' else '' end end,
                          case when n_del > 0 then n_del || ' quitado' || case when n_del > 1 then 's' else '' end end);
  if p_edit is not null and act <> '' then
    update public.payment_edits set proof = act where id = p_edit and payment_id = pay.id;
  end if;
  return jsonb_build_object('added', n_add, 'removed', n_del);
end $$;
revoke execute on function public.payment_proofs_change(uuid, uuid, text[], uuid[], text) from public, anon;
grant execute on function public.payment_proofs_change(uuid, uuid, text[], uuid[], text) to authenticated;
notify pgrst, 'reload schema';
