-- ════════════════════════════════════════════════════════════════
--  055 — Apertura rápida del torniquete (1 clic, SIN registro)
--  Para clientes que ya entraron y salen un momento (comprar algo, una llamada).
--  Recepción o propietario la autoriza con un clic; no pide motivo y no queda
--  en el historial: la fila solo existe mientras el agente abre el torniquete
--  y se borra sola a los pocos segundos.
--  El pase diario y las aperturas con motivo siguen quedando anotados igual.
-- ════════════════════════════════════════════════════════════════
alter table public.door_opens add column if not exists quick boolean not null default false;

create or replace function public.door_quick()
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_staff() then raise exception 'Solo recepción, propietarios o admin pueden abrir el torniquete'; end if;
  insert into public.door_opens (reason, quick, created_by) values ('Apertura rápida', true, null)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.door_quick() from public, anon;
grant execute on function public.door_quick() to authenticated;

-- El agente, al recoger pendientes, borra las aperturas rápidas ya terminadas o vencidas
create or replace function public.door_take(p_key text)
returns table (id bigint, reason text, visitor_name text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.device_key_ok(p_key) then raise exception 'Clave del equipo no válida'; end if;
  delete from public.door_opens d
   where d.quick and ((d.status in ('ok','error','expired') and d.done_at < now() - interval '20 seconds')
                      or d.created_at < now() - interval '3 minutes');
  update public.door_opens d set status = 'expired', done_at = now(), message = 'Venció: el agente no la recogió a tiempo (¿PC de recepción apagada?)'
   where d.status = 'pending' and d.created_at < now() - interval '60 seconds';
  return query
    update public.door_opens d set status = 'sent'
     where d.status = 'pending'
     returning d.id, d.reason, d.visitor_name;
end $$;
revoke all on function public.door_take(text) from public;
grant execute on function public.door_take(text) to anon, authenticated;

notify pgrst, 'reload schema';
