-- ════════════════════════════════════════════════════════════════
--  051 — Cierre de caja del DÍA completo (mañana + tarde)
--  Recepción solo ve su propia apertura y sus gastos (RLS). Para que quien
--  cierra en la tarde pueda cuadrar TODO el cajón del día, esta función
--  devuelve los totales del día sin exponer el detalle:
--   · fondo = la PRIMERA apertura del día (lo que el turno de la tarde
--     recibe del de la mañana no es un fondo nuevo)
--   · gastos en efectivo de todo el personal
--   · si ya hay un cierre "de todo el día"
-- ════════════════════════════════════════════════════════════════
create or replace function public.caja_dia(p_day date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o record; r jsonb;
begin
  if not public.is_staff() then raise exception 'Sin permiso' using errcode = 'P0001'; end if;
  if not public.is_owner() and p_day < ((now() at time zone 'America/Guayaquil')::date - 7) then
    raise exception 'Solo los últimos 7 días' using errcode = 'P0001'; end if;
  select co.amount, co.created_at, p.full_name into o
    from cash_openings co left join profiles p on p.id = co.opened_by
   where co.day = p_day order by co.created_at limit 1;
  select jsonb_build_object(
    'fondo', coalesce(o.amount, 0),
    'fondo_por', o.full_name,
    'fondo_at', o.created_at,
    'aperturas', (select count(*) from cash_openings where day = p_day),
    'gastos_efectivo', coalesce((select sum(amount) from expenses where day = p_day and method = 'Efectivo'), 0),
    'gastos_n', (select count(*) from expenses where day = p_day and method = 'Efectivo'),
    'cerrado_todo', exists (select 1 from cash_closures where day = p_day and scope = 'all'),
    'cerrado_por', (select p.full_name from cash_closures c left join profiles p on p.id = c.closed_by
                     where c.day = p_day and c.scope = 'all' order by c.closed_at desc limit 1)
  ) into r;
  return r;
end $$;
revoke execute on function public.caja_dia(date) from public, anon;
grant execute on function public.caja_dia(date) to authenticated;
notify pgrst, 'reload schema';
