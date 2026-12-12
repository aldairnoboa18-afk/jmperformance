-- ════════════════════════════════════════════════════════════════
--  034 — TIENDA de Joe (negocio PERSONAL de Joe, aparte del gimnasio)
--  · Catálogo visible para todos (web pública y app).
--  · Para comprar hace falta cuenta (no hace falta membresía).
--  · Retiro en recepción o envío a domicilio en El Coca.
--  · Pago: transferencia, DeUna o efectivo, a la cuenta personal de Joe.
--  · Las ventas NUNCA entran en la caja ni en la contabilidad del gym.
--  · Joe (propietario) administra productos, fotos, precios, stock,
--    tallas/colores, ofertas y pedidos. Recepción ve pedidos y vende.
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════

-- 1) Productos
create table if not exists public.shop_products (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 2 and 80),
  category    text not null default 'Otros',
  description text not null default '',
  price       numeric(10,2) not null check (price >= 0),
  sale_price  numeric(10,2) check (sale_price is null or sale_price >= 0),   -- oferta (null = sin oferta)
  stock       integer not null default 0 check (stock >= 0),               -- si no tiene tallas/colores
  variants    jsonb not null default '[]'::jsonb,                          -- [{"label":"Talla M","stock":3}, ...]
  images      text[] not null default '{}',                                -- URLs públicas (Storage "tienda")
  arcsa       text not null default '',                                    -- registro sanitario (suplementos)
  active      boolean not null default true,
  sort        integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.shop_products enable row level security;
drop policy if exists shop_products_select on public.shop_products;
create policy shop_products_select on public.shop_products for select using (active or public.is_staff());
drop policy if exists shop_products_write on public.shop_products;
create policy shop_products_write on public.shop_products for all using (public.is_owner()) with check (public.is_owner());
grant select on public.shop_products to anon, authenticated;
grant insert, update, delete on public.shop_products to authenticated;
grant all on public.shop_products to service_role;

-- 2) Ajustes (una sola fila): datos de pago y envío
create table if not exists public.shop_settings (
  id             int primary key default 1 check (id = 1),
  bank_info      text not null default '',     -- datos de la cuenta de Joe para transferencia
  deuna_info     text not null default '',     -- número / instrucciones DeUna
  delivery_cost  numeric(10,2) not null default 0,
  delivery_note  text not null default 'Envío a domicilio solo dentro de El Coca.',
  pickup_note    text not null default 'Retiro en la recepción de JMPERFORMANCE.',
  open           boolean not null default true,  -- tienda abierta a pedidos en línea
  updated_at     timestamptz not null default now()
);
insert into public.shop_settings (id) values (1) on conflict do nothing;
alter table public.shop_settings enable row level security;
drop policy if exists shop_settings_select on public.shop_settings;
create policy shop_settings_select on public.shop_settings for select using (true);
drop policy if exists shop_settings_update on public.shop_settings;
create policy shop_settings_update on public.shop_settings for update using (public.is_owner()) with check (public.is_owner());
grant select on public.shop_settings to anon, authenticated;
grant update on public.shop_settings to authenticated;
grant all on public.shop_settings to service_role;

-- 3) Pedidos y sus productos
create sequence if not exists public.shop_order_seq;
create table if not exists public.shop_orders (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique default ('T' || lpad(nextval('public.shop_order_seq')::text, 4, '0')),
  member_id      uuid references public.profiles(id) on delete set null,
  customer_name  text not null default '',
  phone          text not null default '',
  channel        text not null default 'app' check (channel in ('app','recepcion')),
  delivery       text not null default 'retiro' check (delivery in ('retiro','domicilio')),
  address        text not null default '',
  delivery_cost  numeric(10,2) not null default 0,
  subtotal       numeric(10,2) not null default 0,
  total          numeric(10,2) not null default 0,
  pay_method     text not null check (pay_method in ('Transferencia','DeUna','Efectivo')),
  proof          text not null default '',          -- captura del pago (data:image/...)
  status         text not null default 'pendiente' check (status in ('pendiente','pagado','listo','entregado','cancelado')),
  note           text not null default '',
  staff_note     text not null default '',
  created_by     uuid references public.profiles(id) on delete set null default auth.uid(),
  handled_by     uuid references public.profiles(id) on delete set null,
  paid_at        timestamptz,
  delivered_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists shop_orders_member_idx on public.shop_orders(member_id);
create index if not exists shop_orders_created_idx on public.shop_orders(created_at desc);
create table if not exists public.shop_order_items (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.shop_orders(id) on delete cascade,
  product_id  uuid references public.shop_products(id) on delete set null,
  name        text not null,
  variant     text not null default '',
  price       numeric(10,2) not null,
  qty         integer not null check (qty > 0)
);
create index if not exists shop_order_items_order_idx on public.shop_order_items(order_id);
alter table public.shop_orders enable row level security;
alter table public.shop_order_items enable row level security;
drop policy if exists shop_orders_select on public.shop_orders;
create policy shop_orders_select on public.shop_orders for select using (member_id = auth.uid() or public.is_staff());
drop policy if exists shop_items_select on public.shop_order_items;
create policy shop_items_select on public.shop_order_items for select
  using (exists (select 1 from public.shop_orders o where o.id = order_id and (o.member_id = auth.uid() or public.is_staff())));
grant select on public.shop_orders, public.shop_order_items to authenticated;
grant all on public.shop_orders, public.shop_order_items to service_role;
grant usage on sequence public.shop_order_seq to service_role;
revoke all on public.shop_orders, public.shop_order_items from anon;

-- 4) Crear un pedido (valida precios y stock en el servidor; descuenta stock)
--    p_items: [{"product_id":"...","variant":"Talla M","qty":2}, ...]
create or replace function public.shop_create(
  p_items jsonb, p_pay_method text, p_delivery text default 'retiro', p_address text default '',
  p_phone text default '', p_note text default '', p_proof text default '',
  p_channel text default 'app', p_member uuid default null, p_customer text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  me_id uuid := auth.uid(); m_name text; m_phone text; st record; it jsonb; pr record;
  qty int; var text; unit numeric; sub numeric := 0; dcost numeric := 0;
  oid uuid; ocode text; vidx int; vstock int; staff boolean := public.is_staff();
begin
  if me_id is null then raise exception 'Inicia sesión para comprar' using errcode = 'P0001'; end if;
  if p_channel = 'recepcion' and not staff then raise exception 'Sin permiso' using errcode = 'P0001'; end if;
  if p_channel not in ('app','recepcion') then raise exception 'Canal no válido' using errcode = 'P0001'; end if;
  if p_pay_method not in ('Transferencia','DeUna','Efectivo') then raise exception 'Forma de pago no válida' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'El carrito está vacío' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'Demasiados productos en un pedido' using errcode = 'P0001'; end if;
  if length(coalesce(p_proof, '')) >= 1500000 then raise exception 'La captura es muy pesada' using errcode = 'P0001'; end if;
  select * into st from public.shop_settings where id = 1;
  if p_channel = 'app' and not st.open then raise exception 'La tienda no está recibiendo pedidos en línea por ahora' using errcode = 'P0001'; end if;
  if p_channel = 'app' then
    select full_name, phone into m_name, m_phone from public.profiles where id = me_id;
    if p_delivery = 'domicilio' then
      if length(trim(coalesce(p_address, ''))) < 8 then raise exception 'Escribe la dirección de entrega (barrio, calles y referencia)' using errcode = 'P0001'; end if;
      dcost := st.delivery_cost;
    end if;
    if length(regexp_replace(coalesce(nullif(trim(p_phone), ''), m_phone, ''), '\D', '', 'g')) < 9 then
      raise exception 'Escribe un número de celular para coordinar la entrega' using errcode = 'P0001'; end if;
  else
    p_delivery := 'retiro';
    if p_member is not null then select full_name, phone into m_name, m_phone from public.profiles where id = p_member; end if;
  end if;

  insert into public.shop_orders (member_id, customer_name, phone, channel, delivery, address, delivery_cost, pay_method, proof, note, status, created_by, handled_by, paid_at, delivered_at)
  values (
    case when p_channel = 'app' then me_id else p_member end,
    coalesce(nullif(trim(p_customer), ''), m_name, 'Cliente en recepción'),
    left(coalesce(nullif(trim(p_phone), ''), m_phone, ''), 20),
    p_channel, case when p_delivery = 'domicilio' then 'domicilio' else 'retiro' end,
    left(trim(coalesce(p_address, '')), 300), dcost, p_pay_method, coalesce(p_proof, ''), left(trim(coalesce(p_note, '')), 300),
    case when p_channel = 'recepcion' then 'entregado' else 'pendiente' end,
    me_id, case when p_channel = 'recepcion' then me_id end,
    case when p_channel = 'recepcion' then now() end, case when p_channel = 'recepcion' then now() end)
  returning id, code into oid, ocode;

  for it in select * from jsonb_array_elements(p_items) loop
    qty := coalesce((it->>'qty')::int, 0); var := coalesce(trim(it->>'variant'), '');
    if qty < 1 or qty > 50 then raise exception 'Cantidad no válida' using errcode = 'P0001'; end if;
    select * into pr from public.shop_products where id = (it->>'product_id')::uuid for update;
    if not found or not pr.active then raise exception 'Un producto ya no está disponible' using errcode = 'P0001'; end if;
    unit := coalesce(pr.sale_price, pr.price);
    if jsonb_array_length(pr.variants) > 0 then
      select (o.ord - 1)::int, coalesce((o.v->>'stock')::int, 0) into vidx, vstock
        from jsonb_array_elements(pr.variants) with ordinality o(v, ord) where o.v->>'label' = var;
      if vidx is null then raise exception 'Elige la talla/color de %', pr.name using errcode = 'P0001'; end if;
      if vstock < qty then raise exception 'Solo quedan % de % (%)', vstock, pr.name, var using errcode = 'P0001'; end if;
      update public.shop_products set variants = jsonb_set(variants, array[vidx::text, 'stock'], to_jsonb(vstock - qty)), updated_at = now() where id = pr.id;
    else
      var := '';
      if pr.stock < qty then raise exception 'Solo quedan % de %', pr.stock, pr.name using errcode = 'P0001'; end if;
      update public.shop_products set stock = stock - qty, updated_at = now() where id = pr.id;
    end if;
    insert into public.shop_order_items (order_id, product_id, name, variant, price, qty) values (oid, pr.id, pr.name, var, unit, qty);
    sub := sub + unit * qty;
    vidx := null;
  end loop;

  update public.shop_orders set subtotal = round(sub, 2), total = round(sub + dcost, 2) where id = oid;
  return jsonb_build_object('id', oid, 'code', ocode, 'total', round(sub + dcost, 2));
end $$;
revoke execute on function public.shop_create(jsonb, text, text, text, text, text, text, text, uuid, text) from public, anon;
grant execute on function public.shop_create(jsonb, text, text, text, text, text, text, text, uuid, text) to authenticated;

-- 5) Cambiar el estado de un pedido (recepción/propietario). Cancelar devuelve el stock.
--    El cliente puede cancelar su propio pedido mientras siga "pendiente".
create or replace function public.shop_set_status(p_order uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o record; it record; vidx int;
begin
  select * into o from public.shop_orders where id = p_order for update;
  if not found then raise exception 'Pedido no encontrado' using errcode = 'P0001'; end if;
  if not public.is_staff() and not (o.member_id = auth.uid() and o.status = 'pendiente' and p_status = 'cancelado') then
    raise exception 'Sin permiso' using errcode = 'P0001'; end if;
  if p_status not in ('pendiente','pagado','listo','entregado','cancelado') then raise exception 'Estado no válido' using errcode = 'P0001'; end if;
  if o.status = 'cancelado' then raise exception 'Este pedido ya fue cancelado' using errcode = 'P0001'; end if;
  if p_status = 'cancelado' then   -- devolver stock
    for it in select * from public.shop_order_items where order_id = o.id and product_id is not null loop
      if it.variant <> '' then
        select (x.ord - 1)::int into vidx from public.shop_products p, jsonb_array_elements(p.variants) with ordinality x(v, ord)
         where p.id = it.product_id and x.v->>'label' = it.variant;
        if vidx is not null then
          update public.shop_products set variants = jsonb_set(variants, array[vidx::text, 'stock'], to_jsonb(coalesce((variants->vidx->>'stock')::int, 0) + it.qty)) where id = it.product_id;
        end if;
        vidx := null;
      else
        update public.shop_products set stock = stock + it.qty where id = it.product_id;
      end if;
    end loop;
  end if;
  update public.shop_orders set status = p_status, handled_by = auth.uid(), updated_at = now(),
    staff_note = coalesce(nullif(trim(p_note), ''), staff_note),
    paid_at = case when p_status in ('pagado','listo','entregado') then coalesce(paid_at, now()) else paid_at end,
    delivered_at = case when p_status = 'entregado' then now() else delivered_at end
   where id = o.id;
end $$;
revoke execute on function public.shop_set_status(uuid, text, text) from public, anon;
grant execute on function public.shop_set_status(uuid, text, text) to authenticated;

-- 6) Fotos de productos: Storage público "tienda" (solo el propietario sube/borra)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tienda', 'tienda', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true;
drop policy if exists tienda_read on storage.objects;
create policy tienda_read on storage.objects for select using (bucket_id = 'tienda');
drop policy if exists tienda_insert on storage.objects;
create policy tienda_insert on storage.objects for insert to authenticated with check (bucket_id = 'tienda' and public.is_owner());
drop policy if exists tienda_delete on storage.objects;
create policy tienda_delete on storage.objects for delete to authenticated using (bucket_id = 'tienda' and public.is_owner());

-- 7) Aviso al celular de Joe/recepción por cada pedido en línea
create or replace function public.notify_shop_order()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.channel = 'app' then
    begin
      perform net.http_post(
        url     := 'https://jmperformancecoca.com/api/notify',
        body    := jsonb_build_object('shop_order_id', new.id),
        headers := jsonb_build_object('Content-Type', 'application/json'));
    exception when others then null;
    end;
  end if;
  return new;
end $$;
drop trigger if exists notify_shop_order on public.shop_orders;
create trigger notify_shop_order after insert on public.shop_orders
  for each row execute function public.notify_shop_order();
revoke execute on function public.notify_shop_order() from public, anon, authenticated;

notify pgrst, 'reload schema';
