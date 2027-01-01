-- MENU RESET: archives every current dish and category, then adds a clean, consistent Indian restaurant menu.
-- Review before running. Run once, in the Supabase SQL editor, as a single script.
--
-- WHAT IT DOES
--   1. Archives (does not delete) all current dishes and categories of the tenant, so old bills, orders, recipes
--      and stock links stay intact and the change can be undone. Their category slugs are renamed to free them.
--   2. Adds three kitchen stations that serve every outlet: Tandoor, Main Kitchen, Beverage Counter.
--   3. Adds 10 categories and 52 dishes with prices, veg/non-veg type, prep time and a kitchen station.
--
-- WHAT IT DOES NOT TOUCH
--   Tables, sessions, orders, bills, payments, staff, outlets, existing kitchen stations, stock items or recipes.
--
-- AFTER RUNNING
--   Open drafts or carts that still hold an old dish cannot be sent. Clear the cart on each device (or remove the
--   old item) and add the dish again from the new menu. Items already sent to the kitchen stay on their bills.
--
-- UNDO
--   Nothing is deleted, so the old menu can be brought back by clearing archived_at on the old dishes and categories
--   (and restoring their category slugs). Ask me for the exact statements before you need them.

DO $reset$
DECLARE
  v_tenant uuid;
  v_tax    text;
  v_tenants int;
BEGIN
  -- Pick the tenant: the only one that has a menu. If you have several, put its id here instead of the lookup.
  SELECT count(DISTINCT tenant_id), (array_agg(DISTINCT tenant_id))[1]
    INTO v_tenants, v_tenant
    FROM public.menu_items WHERE archived_at IS NULL;
  IF v_tenants IS DISTINCT FROM 1 THEN
    SELECT count(*), (array_agg(id))[1] INTO v_tenants, v_tenant FROM public.tenants WHERE is_active;
    IF v_tenants IS DISTINCT FROM 1 THEN
      RAISE EXCEPTION 'More than one tenant found. Set v_tenant to the tenant id at the top of this script and run again.';
    END IF;
  END IF;

  -- Keep the tax category the outlet's tax policy already knows about (default "food").
  SELECT coalesce((SELECT tax_category FROM public.menu_items WHERE tenant_id = v_tenant
                   GROUP BY tax_category ORDER BY count(*) DESC LIMIT 1), 'food') INTO v_tax;

  -- 1. Archive the current menu.
  UPDATE public.menu_items SET archived_at = now(), is_available = false, updated_at = now()
   WHERE tenant_id = v_tenant AND archived_at IS NULL;
  UPDATE public.menu_categories SET archived_at = now(), is_active = false, updated_at = now(),
         slug = left(slug, 40) || '-old-' || substr(id::text, 1, 8)
   WHERE tenant_id = v_tenant AND archived_at IS NULL;

  -- 2. Kitchen stations that serve every outlet.
  INSERT INTO public.kitchen_stations (tenant_id, outlet_id, name, sort_order)
  SELECT v_tenant, NULL, s.name, s.ord
    FROM (VALUES ('Tandoor', 1), ('Main Kitchen', 2), ('Beverage Counter', 3)) AS s(name, ord)
   WHERE NOT EXISTS (SELECT 1 FROM public.kitchen_stations k
                      WHERE k.tenant_id = v_tenant AND k.outlet_id IS NULL AND lower(k.name) = lower(s.name));
  UPDATE public.kitchen_stations SET is_active = true, updated_at = now()
   WHERE tenant_id = v_tenant AND outlet_id IS NULL AND lower(name) IN ('tandoor', 'main kitchen', 'beverage counter');

  -- 3. Categories.
  INSERT INTO public.menu_categories (tenant_id, name, slug, sort_order)
  SELECT v_tenant, c.name, c.slug, c.ord
    FROM (VALUES
      ('Veg Starters',     'veg-starters',     1),
      ('Non-Veg Starters', 'non-veg-starters', 2),
      ('Paneer Mains',     'paneer-mains',     3),
      ('Veg Mains',        'veg-mains',        4),
      ('Non-Veg Mains',    'non-veg-mains',    5),
      ('Dal',              'dal',              6),
      ('Breads',           'breads',           7),
      ('Rice & Biryani',   'rice-biryani',     8),
      ('Desserts',         'desserts',         9),
      ('Beverages',        'beverages',       10)
    ) AS c(name, slug, ord);

  -- 4. Dishes: category slug, name, short code, type, price, minutes, station.
  INSERT INTO public.menu_items (tenant_id, category_id, station_id, name, short_code, dietary_type, base_price, prep_time_minutes, tax_category, is_bestseller)
  SELECT v_tenant, c.id, k.id, d.name, d.code, d.type, d.price, d.mins, v_tax, d.best
    FROM (VALUES
      ('veg-starters','Paneer Tikka','PTK','veg',280,20,'Tandoor',true),
      ('veg-starters','Hara Bhara Kebab','HBK','veg',220,18,'Tandoor',false),
      ('veg-starters','Veg Seekh Kebab','VSK','veg',240,20,'Tandoor',false),
      ('veg-starters','Tandoori Mushroom','TMS','veg',260,18,'Tandoor',false),
      ('veg-starters','Crispy Corn','CCN','veg',200,12,'Main Kitchen',false),
      ('veg-starters','Gobi Manchurian','GMN','veg',210,15,'Main Kitchen',false),
      ('veg-starters','Veg Spring Roll','VSR','veg',190,12,'Main Kitchen',false),
      ('non-veg-starters','Chicken Tikka','CTK','non_veg',320,22,'Tandoor',true),
      ('non-veg-starters','Tandoori Chicken (Half)','TCH','non_veg',340,25,'Tandoor',false),
      ('non-veg-starters','Chicken Seekh Kebab','CSK','non_veg',330,22,'Tandoor',false),
      ('non-veg-starters','Fish Tikka','FTK','non_veg',380,22,'Tandoor',false),
      ('non-veg-starters','Chicken 65','C65','non_veg',290,15,'Main Kitchen',false),
      ('non-veg-starters','Chilli Chicken','CCH','non_veg',300,15,'Main Kitchen',false),
      ('paneer-mains','Paneer Butter Masala','PBM','veg',290,18,'Main Kitchen',true),
      ('paneer-mains','Kadai Paneer','KPN','veg',290,18,'Main Kitchen',false),
      ('paneer-mains','Matar Paneer','MPN','veg',270,18,'Main Kitchen',false),
      ('paneer-mains','Palak Paneer','PPN','veg',280,18,'Main Kitchen',false),
      ('paneer-mains','Shahi Paneer','SPN','veg',300,18,'Main Kitchen',false),
      ('veg-mains','Aloo Kadai','AKD','veg',210,15,'Main Kitchen',false),
      ('veg-mains','Aloo Gobi','AGB','veg',200,15,'Main Kitchen',false),
      ('veg-mains','Mix Veg','MXV','veg',220,15,'Main Kitchen',false),
      ('veg-mains','Bhindi Masala','BHM','veg',210,15,'Main Kitchen',false),
      ('veg-mains','Malai Kofta','MKF','veg',280,20,'Main Kitchen',false),
      ('veg-mains','Chana Masala','CHM','veg',200,15,'Main Kitchen',false),
      ('non-veg-mains','Butter Chicken','BCK','non_veg',360,20,'Main Kitchen',true),
      ('non-veg-mains','Chicken Curry','CCR','non_veg',330,20,'Main Kitchen',false),
      ('non-veg-mains','Kadai Chicken','KCK','non_veg',350,20,'Main Kitchen',false),
      ('non-veg-mains','Mutton Rogan Josh','MRJ','non_veg',460,30,'Main Kitchen',false),
      ('non-veg-mains','Egg Curry','ECR','egg',240,15,'Main Kitchen',false),
      ('dal','Dal Makhani','DMK','veg',240,20,'Main Kitchen',true),
      ('dal','Dal Tadka','DTK','veg',200,15,'Main Kitchen',false),
      ('dal','Dal Fry','DFR','veg',190,15,'Main Kitchen',false),
      ('breads','Butter Naan','BNN','veg',60,10,'Tandoor',false),
      ('breads','Garlic Naan','GNN','veg',75,10,'Tandoor',false),
      ('breads','Tandoori Roti','TRT','veg',30,8,'Tandoor',false),
      ('breads','Butter Roti','BRT','veg',35,8,'Tandoor',false),
      ('breads','Laccha Paratha','LPR','veg',70,10,'Tandoor',false),
      ('breads','Missi Roti','MSR','veg',45,10,'Tandoor',false),
      ('rice-biryani','Steamed Rice','STR','veg',120,10,'Main Kitchen',false),
      ('rice-biryani','Jeera Rice','JRC','veg',150,12,'Main Kitchen',false),
      ('rice-biryani','Veg Biryani','VBR','veg',260,25,'Main Kitchen',false),
      ('rice-biryani','Chicken Biryani','CBR','non_veg',320,25,'Main Kitchen',true),
      ('rice-biryani','Mutton Biryani','MBR','non_veg',420,30,'Main Kitchen',false),
      ('desserts','Gulab Jamun (2 pcs)','GJM','veg',90,5,'Beverage Counter',false),
      ('desserts','Rasmalai (2 pcs)','RML','veg',120,5,'Beverage Counter',false),
      ('desserts','Vanilla Ice Cream','VIC','veg',100,5,'Beverage Counter',false),
      ('beverages','Masala Chaas','MCH','veg',50,5,'Beverage Counter',false),
      ('beverages','Sweet Lassi','SLS','veg',90,5,'Beverage Counter',false),
      ('beverages','Fresh Lime Soda','FLS','veg',80,5,'Beverage Counter',false),
      ('beverages','Masala Chai','MCI','veg',40,5,'Beverage Counter',false),
      ('beverages','Cold Drink (300 ml)','CDK','veg',50,3,'Beverage Counter',false),
      ('beverages','Mineral Water (1 L)','MWT','veg',30,2,'Beverage Counter',false)
    ) AS d(cat, name, code, type, price, mins, station, best)
    JOIN public.menu_categories c ON c.tenant_id = v_tenant AND c.archived_at IS NULL AND lower(c.slug) = d.cat
    JOIN public.kitchen_stations k ON k.tenant_id = v_tenant AND k.outlet_id IS NULL AND lower(k.name) = lower(d.station);

  RAISE NOTICE 'Menu reset for tenant %: % dishes and % categories are live (tax category "%").', v_tenant,
    (SELECT count(*) FROM public.menu_items WHERE tenant_id = v_tenant AND archived_at IS NULL),
    (SELECT count(*) FROM public.menu_categories WHERE tenant_id = v_tenant AND archived_at IS NULL), v_tax;
END
$reset$;

-- Check the result: every live dish must have an active station and a live category.
SELECT c.name AS category, count(*) AS dishes, min(i.base_price) AS cheapest, max(i.base_price) AS dearest
  FROM public.menu_items i
  JOIN public.menu_categories c ON c.id = i.category_id
  JOIN public.kitchen_stations k ON k.id = i.station_id AND k.is_active
 WHERE i.archived_at IS NULL AND c.archived_at IS NULL
 GROUP BY c.name, c.sort_order ORDER BY c.sort_order;
