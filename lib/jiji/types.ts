export type JijiFeedSlug = 'electronics' | 'fashion-and-beauty' | 'shoes'

export const JIJI_FEED_TABS: Array<{
  slug: JijiFeedSlug
  label: string
  description: string
}> = [
  {
    slug: 'electronics',
    label: 'Electronics',
    description: 'Laptops, monitors, TVs, cameras, consoles, headphones & accessories',
  },
  {
    slug: 'fashion-and-beauty',
    label: 'Fashion',
    description: 'Watches, bags, clothing, accessories & beauty items (use subcategory filter)',
  },
  {
    slug: 'shoes',
    label: 'Shoes',
    description: 'Sneakers, sandals, formal & athletic footwear',
  },
]

export interface JijiRawAttr {
  name?: string
  value?: string | number | boolean | null
  unit?: string | null
}

export interface JijiRawImage {
  url?: string
  center?: unknown
  size?: [number, number]
}

export interface JijiRawPriceObj {
  value?: number | null
  view?: string | null
  period?: string | null
  bulk?: unknown
  type?: string | null
}

export interface JijiRawSeller {
  user_name?: string | null
  user_avatar_url?: string | null
  user_rating?: number | null
}

export interface JijiRawLabel {
  type?: string
  value?: string | number
}

export interface JijiRawAdvert {
  id: number | string
  guid?: string
  title?: string
  slug?: string
  url?: string
  details?: string
  short_description?: string
  category_id?: number
  category_name?: string
  category_slug?: string
  attrs?: JijiRawAttr[]
  price_obj?: JijiRawPriceObj | null
  price_title?: string | null
  image_obj?: { url?: string } | null
  images?: JijiRawImage[]
  images_count?: number
  count_images?: number
  region?: string
  region_id?: number
  region_item_text?: string
  region_name?: string
  region_parent_name?: string
  region_slug?: string
  status?: string
  user_id?: number | string
  seller?: JijiRawSeller | null
  labels?: JijiRawLabel[]
  title_labels?: Array<{ title?: string }>
}

export interface JijiRawListingResponse {
  status?: string
  next_url?: string | null
  prev_url?: string | null
  listing_id?: string | null
  adverts_list?: {
    mode_default?: string
    count?: number
    per_page?: number
    total_pages?: number
    adverts?: JijiRawAdvert[]
  }
}

export type ExternalImportReviewStatus =
  | 'awaiting_review'
  | 'draft'
  | 'approved'
  | 'rejected'

export interface NormalizedJijiListing {
  externalId: string
  externalGuid: string | null
  externalUrl: string
  feedSlug: JijiFeedSlug | 'custom'
  jijiCategoryId: number | null
  subcategoryName: string | null
  subcategorySlug: string | null
  title: string
  description: string
  shortDescription: string
  price: number
  priceTitle: string | null
  location: string | null
  regionParent: string | null
  condition: string | null
  attributes: Record<string, string>
  imageUrls: string[]
  sellerName: string | null
  sellerRating: number | null
  sellerAvatarUrl: string | null
  externalUserId: string | null
  rawPayload: Record<string, unknown>
}

export interface JijiFeedPageResult {
  feedSlug: JijiFeedSlug | 'custom'
  page: number
  reportedCount: number | null
  reportedTotalPages: number | null
  perPage: number | null
  nextUrl: string | null
  listings: NormalizedJijiListing[]
  sourceMode: 'live' | 'json_upload'
  fetchedAt: string
}

export interface ExternalImportRecord {
  id: string
  source: string
  external_id: string
  external_guid: string | null
  external_url: string
  feed_slug: string
  jiji_category_id: number | null
  jiji_category_name: string | null
  jiji_category_slug: string | null
  title: string
  description: string | null
  price: number
  price_title: string | null
  location: string | null
  condition: string | null
  attributes: Record<string, string>
  image_urls: string[]
  seller_name: string | null
  seller_rating: number | null
  seller_avatar_url: string | null
  seller_phone?: string | null
  external_user_id: string | null
  raw_payload: Record<string, unknown>
  mapped_category_id: string | null
  assigned_shopper_id: string | null
  review_status: ExternalImportReviewStatus
  review_notes: string | null
  reviewed_by: string | null
  reviewed_at: string | null
  approved_product_id: string | null
  imported_at: string
  updated_at: string
}
