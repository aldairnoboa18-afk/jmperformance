-- ════════════════════════════════════════════════════════════════
--  026 — Marcaciones del personal (hora de entrada y salida)
--  · Cada vez que un trabajador (recepción, entrenador, propietario, admin)
--    pasa por el torniquete con su rostro o huella, se guarda la hora.
--  · Por día: la primera marca = entrada, la última = salida.
--  · El propietario ve las de todos, puede agregar una marca olvidada
--    (con motivo) y borrar una equivocada. Cada trabajador ve las suyas.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

create table if not exists public.staff_punches (
  id         bigint generated always as identity primary key,
  member_id  uuid not null references public.profiles(id) on delete cascade,
  punched_at timestamptz not null default now(),
  method     text not null default 'manual',          -- rostro / huella / manual
  note       text not null default '',                -- motivo de una marca manual
  created_by uuid references public.profiles(id) on delete set null,   -- null = torniquete
  created_at timestamptz not null default now()
);
create index if not exists staff_punches_member_idx on public.staff_punches(member_id, punched_at);
create index if not exists staff_punches_time_idx on public.staff_punches(punched_at);
alter table public.staff_punches enable row level security;

drop policy if exists staff_punches_select on public.staff_punches;
create policy staff_punches_select on public.staff_punches for select
  using (member_id = auth.uid() or public.is_owner());
grant select on public.staff_punches to authenticated;
grant all on public.staff_punches to service_role;
revoke all on public.staff_punches from anon;

-- Marca manual (se olvidó de marcar, el torniquete no lo reconoció, etc.). Solo propietario/admin.
create or replace function public.add_punch(p_member uuid, p_at timestamptz, p_note text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Sin permiso'; end if;
  if not exists (select 1 from public.profiles where id = p_member and role in ('empleado','entrenador','propietario','admin')) then
    raise exception 'Solo para trabajadores';
  end if;
  if p_at is null or p_at > now() + interval '10 minutes' or p_at < now() - interval '62 days' then raise exception 'Fecha u hora no válida'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Escribe el motivo de la marca manual'; end if;
  insert into public.staff_punches (member_id, punched_at, method, note, created_by)
  values (p_member, p_at, 'manual', trim(p_note), auth.uid()) returning id into v_id;
  return v_id;
end $$;

create or replace function public.delete_punch(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not public.is_owner() then raise exception 'Sin permiso'; end if;
  delete from public.staff_punches where id = p_id;
end $$;

revoke execute on function public.add_punch(uuid, timestamptz, text) from public, anon;
revoke execute on function public.delete_punch(bigint) from public, anon;
grant execute on function public.add_punch(uuid, timestamptz, text) to authenticated;
grant execute on function public.delete_punch(bigint) to authenticated;

notify pgrst, 'reload schema';
