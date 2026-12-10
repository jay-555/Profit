-- Review candidate only; do not deploy directly.
ALTER FUNCTION public.prevent_inventory_movements_mutation() SET search_path = '';
REVOKE EXECUTE ON FUNCTION public.prevent_inventory_movements_mutation() FROM PUBLIC, anon, authenticated;
