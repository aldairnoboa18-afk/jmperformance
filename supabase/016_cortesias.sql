-- ════════════════════════════════════════════════════════════════
--  016 — Membresías de cortesía (obsequios)
--  El propietario o el admin pueden regalar una membresía. Queda registrada
--  en Pagos con método 'Cortesía' y monto $0: hay constancia de quién la
--  regaló y por qué, sin inflar ingresos, reportes ni la caja del día.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
create or replace function public.cortesia_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.method = 'Cortesía' then
    -- solo propietario/admin desde el portal (el servidor con service_role no regala membresías)
    if auth.uid() is not null and not public.is_owner() then
      raise exception 'Solo el propietario o el administrador pueden registrar una cortesía.' using errcode = 'P0001';
    end if;
    new.amount := 0;                                    -- una cortesía nunca suma ingresos
    if coalesce(trim(new.note), '') = '' then
      raise exception 'Escribe el motivo de la cortesía.' using errcode = 'P0001';
    end if;
  elsif tg_op = 'UPDATE' and old.method = 'Cortesía' then
    new.amount := 0;                                    -- no se puede convertir una cortesía en ingreso editando el monto
  end if;
  return new;
end $$;
drop trigger if exists cortesia_guard on public.payments;
create trigger cortesia_guard before insert or update on public.payments
  for each row execute function public.cortesia_guard();
revoke execute on function public.cortesia_guard() from public, anon, authenticated;

-- Obsequiar: registra la cortesía ($0) y activa la membresía de una vez.
-- Funciona para cualquier persona, también para el admin (que el propietario no puede editar directamente).
create or replace function public.gift_membership(p_member uuid, p_plan text, p_start date, p_end date, p_reason text,
                                                  p_visits_limit int default null, p_visits_from date default null,
                                                  p_hours_from date default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_owner() then raise exception 'Solo el propietario o el administrador pueden obsequiar membresías.' using errcode = 'P0001'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Escribe el motivo de la cortesía.' using errcode = 'P0001'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'Fechas no válidas.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.profiles where id = p_member) then raise exception 'Persona no encontrada.' using errcode = 'P0001'; end if;
  insert into public.payments (member_id, amount, plan, method, note, created_by)
  values (p_member, 0, p_plan, 'Cortesía', 'Obsequio · ' || left(trim(p_reason), 160), auth.uid());
  update public.profiles
     set plan = p_plan, start_date = p_start, end_date = p_end,
         visits_limit = p_visits_limit, visits_from = p_visits_from, hours_from = p_hours_from
   where id = p_member;
end $$;
revoke execute on function public.gift_membership(uuid, text, date, date, text, int, date, date) from public, anon;
grant execute on function public.gift_membership(uuid, text, date, date, text, int, date, date) to authenticated, service_role;

notify pgrst, 'reload schema';
