DO $$
BEGIN
 IF (SELECT count(*) FROM public.tenant_members m JOIN public.tenant_roles r ON r.id=m.role_id AND r.tenant_id=m.tenant_id AND r.role_key=m.role WHERE m.tenant_id='10000000-0000-0000-0000-000000000910') <> 4 THEN RAISE EXCEPTION 'Existing memberships not preserved'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.tenant_members WHERE id='30000000-0000-0000-0000-000000000913' AND NOT is_active AND role='viewer') THEN RAISE EXCEPTION 'Inactive membership changed'; END IF;
 IF NOT hospitality_private.effective_permissions('30000000-0000-0000-0000-000000000910') @> ARRAY['tenant:manage','inventory:manage','billing:read','billing:checkout','payments:collect'] THEN RAISE EXCEPTION 'Owner permissions regressed'; END IF;
 IF NOT hospitality_private.effective_permissions('30000000-0000-0000-0000-000000000911') @> ARRAY['inventory:manage','roles:read'] THEN RAISE EXCEPTION 'Admin permissions regressed'; END IF;
 IF NOT hospitality_private.effective_permissions('30000000-0000-0000-0000-000000000912') @> ARRAY['inventory:read'] OR hospitality_private.effective_permissions('30000000-0000-0000-0000-000000000912') && ARRAY['tenant:manage','inventory:manage','roles:manage'] THEN RAISE EXCEPTION 'Staff permissions regressed'; END IF;
END $$;
