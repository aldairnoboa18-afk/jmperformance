-- ════════════════════════════════════════════════════════════════
--  028 — QR de la app para entrar por el torniquete
--  · Cada persona tiene un código secreto propio (ej. JQ482913057731) que va
--    dentro del QR de su app. El torniquete lo lee como "tarjeta" y lo deja
--    pasar si su membresía está vigente (igual que con rostro o huella).
--  · Es secreto y al azar: no se puede adivinar ni armar con el código JMP.
--  · Si alguien comparte su QR o lo pierde, recepción (o él mismo) genera uno
--    nuevo y el anterior deja de funcionar.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

alter table public.profiles add column if not exists qr_token text;
create unique index if not exists profiles_qr_token_key on public.profiles(qr_token) where qr_token is not null;

-- "JQ" + 12 dígitos al azar (criptográficamente seguros)
create or replace function public.gen_qr_token() returns text
language sql volatile set search_path = public, extensions as $$
  select 'JQ' || string_agg((get_byte(b, i) % 10)::text, '' order by i)
  from (select extensions.gen_random_bytes(12) as b) x, generate_series(0, 11) as i
$$;
revoke execute on function public.gen_qr_token() from public, anon, authenticated;

-- Toda cuenta nueva nace con su QR; nadie lo cambia a mano (solo con rotate_qr)
create or replace function public.qr_token_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.qr_token is null then new.qr_token := public.gen_qr_token(); end if;
    return new;
  end if;
  if new.qr_token is distinct from old.qr_token and auth.uid() is not null
     and coalesce(current_setting('jmp.qr_rotate', true), '') <> '1' then
    raise exception 'El QR no se cambia a mano: usa "Generar QR nuevo"' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.qr_token_guard() from public, anon, authenticated;
drop trigger if exists qr_token_guard on public.profiles;
create trigger qr_token_guard before insert or update of qr_token on public.profiles
  for each row execute function public.qr_token_guard();

-- Las cuentas que ya existen reciben su QR
update public.profiles set qr_token = public.gen_qr_token() where qr_token is null;

-- Generar un QR nuevo (el anterior deja de servir). El propio cliente o el personal.
create or replace function public.rotate_qr(p_member uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if auth.uid() is null then raise exception 'Inicia sesión'; end if;
  if p_member <> auth.uid() and not public.is_staff() then raise exception 'Sin permiso'; end if;
  perform set_config('jmp.qr_rotate', '1', true);
  update public.profiles set qr_token = public.gen_qr_token() where id = p_member returning qr_token into v;
  perform set_config('jmp.qr_rotate', '', true);
  if v is null then raise exception 'Persona no encontrada'; end if;
  return v;
end $$;
revoke execute on function public.rotate_qr(uuid) from public, anon;
grant execute on function public.rotate_qr(uuid) to authenticated;

notify pgrst, 'reload schema';
