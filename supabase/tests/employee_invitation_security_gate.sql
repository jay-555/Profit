-- Disposable test; rollback all fixture data.
BEGIN;
DO $gate$
DECLARE
    a uuid := 'a1000000-0000-0000-0000-000000000001';
    b uuid := 'a1000000-0000-0000-0000-000000000002';
    u uuid := 'a2000000-0000-0000-0000-000000000001';
    m uuid := 'a3000000-0000-0000-0000-000000000001';
    oa uuid := 'a4000000-0000-0000-0000-000000000001';
    ob uuid := 'a4000000-0000-0000-0000-000000000002';
    ia uuid := 'a5000000-0000-0000-0000-000000000001';
    op uuid := 'a6000000-0000-0000-0000-000000000001';
    ra uuid; rb uuid; rc uuid; rel regclass; role_name text;
    digest bytea := decode(repeat('ab',32),'hex');
BEGIN
    IF current_setting('hospitalityos.disposable',true) IS DISTINCT FROM 'YES' THEN RAISE EXCEPTION 'Disposable database required'; END IF;
    FOREACH rel IN ARRAY ARRAY['hospitality_private.staff_invitations'::regclass,'hospitality_private.staff_invitation_outlets'::regclass,'hospitality_private.staff_member_details'::regclass] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid=rel AND relrowsecurity) THEN RAISE EXCEPTION 'RLS missing: %',rel; END IF;
        IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=rel) THEN RAISE EXCEPTION 'Unexpected client policy: %',rel; END IF;
        FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
            IF has_table_privilege(role_name,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
               OR has_any_column_privilege(role_name,rel,'SELECT,INSERT,UPDATE,REFERENCES')
               OR has_schema_privilege(role_name,'hospitality_private','USAGE') THEN
                RAISE EXCEPTION 'Client access to %',rel;
            END IF;
        END LOOP;
    END LOOP;
    INSERT INTO auth.users(id,email) VALUES (u,'emp-owner@example.invalid');
    INSERT INTO public.tenants(id,name,slug) VALUES (a,'Employee A','emp-gate-a'),(b,'Employee B','emp-gate-b');
    INSERT INTO public.tenant_members(id,tenant_id,user_id,role) VALUES (m,a,u,'owner');
    INSERT INTO public.outlets(id,tenant_id,name) VALUES (oa,a,'A'),(ob,b,'B');
    SELECT id INTO STRICT ra FROM public.tenant_roles WHERE tenant_id=a AND role_key='staff';
    SELECT id INTO STRICT rb FROM public.tenant_roles WHERE tenant_id=b AND role_key='staff';
    INSERT INTO hospitality_private.staff_invitations(id,tenant_id,email,role_key,role_id,role_revision,invited_by,operation_id,request_fingerprint,expires_at)
        VALUES (ia,a,'employee@example.invalid','staff',ra,0,u,op,digest,now()+interval '2 days');
    INSERT INTO hospitality_private.staff_invitation_outlets VALUES (a,ia,oa);
    INSERT INTO hospitality_private.staff_member_details(tenant_id,member_id,full_name) VALUES (a,m,'Owner sample');
    IF (SELECT count(*) FROM public.tenant_members WHERE tenant_id=a) <> 1 THEN RAISE EXCEPTION 'Pending invitation granted membership'; END IF;
    BEGIN
        INSERT INTO hospitality_private.staff_invitations(tenant_id,email,role_key,role_id,role_revision,invited_by,operation_id,request_fingerprint,expires_at)
            VALUES(a,'employee@example.invalid','staff',ra,0,u,gen_random_uuid(),digest,now()+interval '2 days');
        RAISE EXCEPTION 'Duplicate open email accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        INSERT INTO hospitality_private.staff_invitations(tenant_id,email,role_key,role_id,role_revision,invited_by,operation_id,request_fingerprint,expires_at)
            VALUES(a,'different@example.invalid','staff',ra,0,u,op,digest,now()+interval '2 days');
        RAISE EXCEPTION 'Duplicate operation accepted';
    EXCEPTION WHEN unique_violation THEN NULL; END;
    BEGIN
        INSERT INTO hospitality_private.staff_invitations(tenant_id,email,role_key,role_id,role_revision,invited_by,operation_id,request_fingerprint,expires_at)
            VALUES(a,'foreign@example.invalid','staff',rb,0,u,gen_random_uuid(),digest,now()+interval '2 days');
        RAISE EXCEPTION 'Foreign role accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        INSERT INTO hospitality_private.staff_invitation_outlets VALUES(a,ia,ob);
        RAISE EXCEPTION 'Foreign outlet accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        INSERT INTO hospitality_private.staff_invitation_outlets VALUES(b,ia,ob);
        RAISE EXCEPTION 'Foreign invitation accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        INSERT INTO hospitality_private.staff_member_details(tenant_id,member_id) VALUES(b,m);
        RAISE EXCEPTION 'Foreign member accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL; END;
    BEGIN
        UPDATE hospitality_private.staff_invitations SET state='accepted' WHERE id=ia;
        RAISE EXCEPTION 'Accepted without timestamp';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE hospitality_private.staff_invitations SET expires_at=created_at WHERE id=ia;
        RAISE EXCEPTION 'Invalid expiry accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE hospitality_private.staff_invitations SET state='cancelled',secret_digest=digest WHERE id=ia;
        RAISE EXCEPTION 'Terminal secret retained';
    EXCEPTION WHEN check_violation THEN NULL; END;
    BEGIN
        UPDATE hospitality_private.staff_invitations SET role_key='owner',role_id=NULL WHERE id=ia;
        RAISE EXCEPTION 'Owner invite accepted';
    EXCEPTION WHEN check_violation THEN NULL; END;
    -- Same address in different tenants is legal, without implicit membership.
    INSERT INTO hospitality_private.staff_invitations(tenant_id,email,role_key,role_id,role_revision,invited_by,operation_id,request_fingerprint,expires_at)
        VALUES(b,'employee@example.invalid','staff',rb,0,u,op,digest,now()+interval '2 days');
    UPDATE hospitality_private.staff_invitations SET state='expired' WHERE id=ia;
    INSERT INTO public.tenant_roles(tenant_id,role_key,label) VALUES(a,'emp_custom','Employee custom') RETURNING id INTO rc;
    INSERT INTO hospitality_private.staff_invitations(tenant_id,email,role_key,role_id,role_revision,invited_by,operation_id,request_fingerprint,expires_at)
        VALUES(a,'employee@example.invalid','emp_custom',rc,0,u,gen_random_uuid(),digest,now()+interval '2 days');
    DELETE FROM public.tenant_roles WHERE id=rc;
    IF NOT EXISTS(SELECT 1 FROM hospitality_private.staff_invitations WHERE tenant_id=a AND role_key='emp_custom' AND role_id IS NULL) THEN RAISE EXCEPTION 'Deleted role reference not invalidated'; END IF;
    RAISE NOTICE 'EMP-1 schema security and integrity checks passed';
END
$gate$;
ROLLBACK;
