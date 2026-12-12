-- ════════════════════════════════════════════════════════════════
--  035 — Tienda: el catálogo se puede leer sin iniciar sesión
--  (la regla "para todo" de 034 hacía que un visitante chocara con is_owner()).
--  Pega TODO este archivo en Supabase → SQL Editor → New query → Run
-- ════════════════════════════════════════════════════════════════
drop policy if exists shop_products_select on public.shop_products;
drop policy if exists shop_products_write on public.shop_products;
drop policy if exists shop_products_select_anon on public.shop_products;
drop policy if exists shop_products_select_auth on public.shop_products;
drop policy if exists shop_products_insert on public.shop_products;
drop policy if exists shop_products_update on public.shop_products;
drop policy if exists shop_products_delete on public.shop_products;
create policy shop_products_select_anon on public.shop_products for select to anon using (active);
create policy shop_products_select_auth on public.shop_products for select to authenticated using (active or public.is_staff());
create policy shop_products_insert on public.shop_products for insert to authenticated with check (public.is_owner());
create policy shop_products_update on public.shop_products for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy shop_products_delete on public.shop_products for delete to authenticated using (public.is_owner());
drop policy if exists shop_settings_update on public.shop_settings;
create policy shop_settings_update on public.shop_settings for update to authenticated using (public.is_owner()) with check (public.is_owner());
notify pgrst, 'reload schema';
