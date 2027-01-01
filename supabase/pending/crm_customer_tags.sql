-- CRM phase 3: customer tags and notes.
-- Requires crm_customer_profiles.sql. Additive only. Run as one transaction. Backend-only access, like the other CRM tables.

-- The restaurant's own tag list, managed from the Customers page. Kind drives how the ticket shows the tag:
-- vip and allergy tags get their own colour, general tags are plain.
CREATE TABLE public.customer_tags (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40 AND name = btrim(name)),
    kind text NOT NULL DEFAULT 'general' CHECK (kind IN ('general','vip','allergy')),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, tenant_id)
);
CREATE UNIQUE INDEX ux_customer_tags_name ON public.customer_tags (tenant_id, lower(name));

-- Which customers carry which tags. Deleting a tag or a customer removes its links.
CREATE TABLE public.customer_tag_links (
    tenant_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    tag_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (customer_id, tag_id),
    FOREIGN KEY (customer_id, tenant_id) REFERENCES public.restaurant_customers(id, tenant_id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id, tenant_id) REFERENCES public.customer_tags(id, tenant_id) ON DELETE CASCADE
);
-- Filtering the Customers page by tag.
CREATE INDEX idx_customer_tag_links_tag ON public.customer_tag_links (tenant_id, tag_id, customer_id);

-- Free notes for staff, and a short allergy note that the ticket shows and offers as the order note.
ALTER TABLE public.restaurant_customers
    ADD COLUMN notes text CHECK (notes IS NULL OR char_length(notes) BETWEEN 1 AND 1000),
    ADD COLUMN allergy_note text CHECK (allergy_note IS NULL OR char_length(allergy_note) BETWEEN 1 AND 200);

ALTER TABLE public.customer_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_tag_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_tags, public.customer_tag_links FROM PUBLIC, anon, authenticated;

-- Its changes go to the activity log when that update is already in.
DO $audit$
BEGIN
    IF to_regprocedure('hospitality_private.attach_settings_audit()') IS NOT NULL THEN
        PERFORM hospitality_private.attach_settings_audit();
    END IF;
END;
$audit$;
