-- ════════════════════════════════════════════════════════════════
--  015 — Fechas de pago en hora de Ecuador (no en hora de Londres / UTC)
--  Antes: un cobro hecho desde las 19:00 (Ecuador) quedaba con la fecha del
--  día siguiente, y el último día del mes caía en el mes siguiente.
--  Ahora: la fecha del pago siempre es la del día en Ecuador.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1) La fecha de cada pago nuevo se toma en hora de Ecuador
alter table public.payments
  alter column paid_on set default ((now() at time zone 'America/Guayaquil')::date);

-- 2) Corregir los pagos que ya quedaron con la fecha de UTC.
--    Solo los que tienen la fecha automática (si alguien la corrigió a mano, no se toca).
update public.payments
   set paid_on = (created_at at time zone 'America/Guayaquil')::date
 where paid_on = (created_at at time zone 'UTC')::date
   and paid_on <> (created_at at time zone 'America/Guayaquil')::date;

-- 3) La base de datos trabaja en hora de Ecuador (fechas y horas en el SQL Editor y en funciones)
do $$ begin
  execute format('alter database %I set timezone to %L', current_database(), 'America/Guayaquil');
exception when others then
  raise notice 'No se pudo cambiar la zona horaria de la base de datos (%). Las fechas de pago igual quedan bien.', sqlerrm;
end $$;

-- Comprobación: pagos de hoy y fecha actual en Ecuador
select (now() at time zone 'America/Guayaquil')::date as hoy_en_ecuador,
       (select count(*) from public.payments
         where paid_on <> (created_at at time zone 'America/Guayaquil')::date) as pagos_con_fecha_distinta;
