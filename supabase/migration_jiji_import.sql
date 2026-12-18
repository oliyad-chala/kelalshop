-- ==============================================================================
-- Migration: Jiji Ethiopia Product Import System (Admin Review First)
-- Safe, non-destructive additive migration.
-- Stores unapproved/draft/rejected imports in external_import_listings so they
-- NEVER appear in public products queries before explicit admin approval.
-- ==============================================================================

-- 1. Staging / Review Table for External Imports (Jiji)
CREATE TABLE IF NOT EXISTS public.external_import_listings (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  source text NOT NULL DEFAULT 'jiji',
  external_id text NOT NULL,
  external_guid text,
  external_url text NOT NULL,
  feed_slug text NOT NULL,
  jiji_category_id integer,
  jiji_category_name text,
  jiji_category_slug text,
  title text NOT NULL,
  description text,
  price numeric(10,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  price_title text,
  location text,
  condition text,
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb,
  image_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  seller_name text,
  seller_rating numeric(3,2),
  seller_avatar_url text,
  seller_phone text,
  external_user_id text,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  mapped_category_id uuid REFERENCES public.categories(id) ON DELETE SET NULL,
  assigned_shopper_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  review_status text NOT NULL DEFAULT 'awaiting_review'
    CHECK (review_status IN ('awaiting_review', 'draft', 'approved', 'rejected')),
  review_notes text,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  approved_product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  imported_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_external_import_source_id UNIQUE (source, external_id)
);

ALTER TABLE public.external_import_listings
  ADD COLUMN IF NOT EXISTS seller_phone text;

CREATE INDEX IF NOT EXISTS idx_external_import_status
  ON public.external_import_listings (review_status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_external_import_feed_slug
  ON public.external_import_listings (feed_slug, jiji_category_slug);

CREATE INDEX IF NOT EXISTS idx_external_import_approved_product
  ON public.external_import_listings (approved_product_id)
  WHERE approved_product_id IS NOT NULL;

-- Keep updated_at fresh automatically
DROP TRIGGER IF EXISTS external_import_listings_updated_at ON public.external_import_listings;
CREATE TRIGGER external_import_listings_updated_at
  BEFORE UPDATE ON public.external_import_listings
  FOR EACH ROW EXECUTE FUNCTION handle_updated_at();

-- Enable RLS with NO public policies (all access goes through admin server actions using service role)
ALTER TABLE public.external_import_listings ENABLE ROW LEVEL SECURITY;

-- 2. Non-destructive tracking columns on existing products table
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS external_source text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS external_listing_id text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS imported_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS external_seller_name text;

-- Prevent duplicate published products from the same external source + listing ID
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_external_source_listing_id
  ON public.products (external_source, external_listing_id)
  WHERE external_source IS NOT NULL AND external_listing_id IS NOT NULL;
