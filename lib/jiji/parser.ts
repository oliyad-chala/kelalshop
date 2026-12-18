import type {
  JijiFeedPageResult,
  JijiFeedSlug,
  JijiRawAdvert,
  JijiRawListingResponse,
  NormalizedJijiListing,
} from './types'

const JIJI_BASE_URL = 'https://jiji.com.et'

function toCanonicalJijiUrl(rawUrl?: string | null, slug?: string | null, id?: string | number): string {
  if (rawUrl && rawUrl.trim()) {
    try {
      const parsed = rawUrl.startsWith('http')
        ? new URL(rawUrl)
        : new URL(rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`, JIJI_BASE_URL)
      // Strip volatile query tracking params (page, pos, cur_pos, lid) for clean canonical URL
      return `${parsed.origin}${parsed.pathname}`
    } catch {
      // Fallback below
    }
  }
  if (slug) {
    return `${JIJI_BASE_URL}/${slug}.html`
  }
  return id ? `${JIJI_BASE_URL}/listing/${id}` : JIJI_BASE_URL
}

function collectImageUrls(advert: JijiRawAdvert): string[] {
  const seen = new Set<string>()
  const urls: string[] = []

  const addUrl = (candidate?: string | null) => {
    if (!candidate || typeof candidate !== 'string') return
    const trimmed = candidate.trim()
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      urls.push(trimmed)
    }
  }

  if (Array.isArray(advert.images)) {
    for (const img of advert.images) {
      addUrl(img?.url)
    }
  }
  if (advert.image_obj?.url) {
    addUrl(advert.image_obj.url)
  }

  return urls
}

function parseAttributes(advert: JijiRawAdvert): {
  condition: string | null
  attributes: Record<string, string>
} {
  let condition: string | null = null
  const attributes: Record<string, string> = {}

  if (Array.isArray(advert.attrs)) {
    for (const attr of advert.attrs) {
      const rawKey = typeof attr?.name === 'string' ? attr.name.trim() : ''
      if (!rawKey) continue
      const rawVal = attr?.value
      if (rawVal === null || rawVal === undefined || rawVal === '') continue

      const formattedVal = attr.unit
        ? `${String(rawVal).trim()} ${String(attr.unit).trim()}`
        : String(rawVal).trim()

      attributes[rawKey] = formattedVal

      if (rawKey.toLowerCase() === 'condition' && !condition) {
        condition = formattedVal
      }
    }
  }

  return { condition, attributes }
}

function parseSellerInfo(advert: JijiRawAdvert): {
  sellerName: string | null
  sellerRating: number | null
  sellerAvatarUrl: string | null
} {
  const sellerName =
    typeof advert.seller?.user_name === 'string' && advert.seller.user_name.trim()
      ? advert.seller.user_name.trim()
      : null

  let sellerRating: number | null =
    typeof advert.seller?.user_rating === 'number' && !Number.isNaN(advert.seller.user_rating)
      ? advert.seller.user_rating
      : null

  if (sellerRating === null && Array.isArray(advert.labels)) {
    const ratingLabel = advert.labels.find((l) => l?.type === 'rating' && typeof l.value === 'number')
    if (ratingLabel && typeof ratingLabel.value === 'number') {
      sellerRating = ratingLabel.value
    }
  }

  const sellerAvatarUrl =
    typeof advert.seller?.user_avatar_url === 'string' &&
    advert.seller.user_avatar_url.startsWith('http')
      ? advert.seller.user_avatar_url
      : null

  return { sellerName, sellerRating, sellerAvatarUrl }
}

function parsePrice(advert: JijiRawAdvert): { price: number; priceTitle: string | null } {
  const rawVal = advert.price_obj?.value
  const numeric = typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal >= 0 ? rawVal : 0
  const priceTitle =
    typeof advert.price_title === 'string' && advert.price_title.trim()
      ? advert.price_title.trim()
      : typeof advert.price_obj?.view === 'string' && advert.price_obj.view.trim()
        ? advert.price_obj.view.trim()
        : null

  return { price: numeric, priceTitle }
}

function parseLocation(advert: JijiRawAdvert): {
  location: string | null
  regionParent: string | null
} {
  const region =
    typeof advert.region === 'string' && advert.region.trim()
      ? advert.region.trim()
      : typeof advert.region_item_text === 'string' && advert.region_item_text.trim()
        ? advert.region_item_text.trim()
        : typeof advert.region_name === 'string' && advert.region_name.trim()
          ? advert.region_name.trim()
          : null

  const regionParent =
    typeof advert.region_parent_name === 'string' && advert.region_parent_name.trim()
      ? advert.region_parent_name.trim()
      : null

  return { location: region, regionParent }
}

/**
 * Normalizes a single advert object from Jiji's `/api_web/v1/listing` response
 * using only fields actually present in the payload.
 */
export function normalizeJijiAdvert(
  advert: JijiRawAdvert,
  feedSlug: JijiFeedSlug | 'custom'
): NormalizedJijiListing | null {
  if (!advert || advert.id === undefined || advert.id === null) return null

  const externalId = String(advert.id).trim()
  const title = typeof advert.title === 'string' ? advert.title.trim() : ''
  if (!externalId || !title) return null

  const { condition, attributes } = parseAttributes(advert)
  const { sellerName, sellerRating, sellerAvatarUrl } = parseSellerInfo(advert)
  const { price, priceTitle } = parsePrice(advert)
  const { location, regionParent } = parseLocation(advert)

  const shortDescription =
    typeof advert.short_description === 'string' ? advert.short_description.trim() : ''
  const details =
    typeof advert.details === 'string' && advert.details.trim()
      ? advert.details.trim()
      : shortDescription

  return {
    externalId,
    externalGuid: typeof advert.guid === 'string' ? advert.guid : null,
    externalUrl: toCanonicalJijiUrl(advert.url, advert.slug, externalId),
    feedSlug,
    jijiCategoryId: typeof advert.category_id === 'number' ? advert.category_id : null,
    subcategoryName:
      typeof advert.category_name === 'string' && advert.category_name.trim()
        ? advert.category_name.trim()
        : null,
    subcategorySlug:
      typeof advert.category_slug === 'string' && advert.category_slug.trim()
        ? advert.category_slug.trim()
        : null,
    title,
    description: details,
    shortDescription,
    price,
    priceTitle,
    location,
    regionParent,
    condition,
    attributes,
    imageUrls: collectImageUrls(advert),
    sellerName,
    sellerRating,
    sellerAvatarUrl,
    externalUserId:
      advert.user_id !== undefined && advert.user_id !== null ? String(advert.user_id) : null,
    rawPayload: advert as unknown as Record<string, unknown>,
  }
}

export function normalizeJijiListingResponse(
  payload: JijiRawListingResponse,
  options: {
    feedSlug: JijiFeedSlug | 'custom'
    page?: number
    sourceMode: 'live' | 'json_upload'
  }
): JijiFeedPageResult {
  const rawAdverts = Array.isArray(payload?.adverts_list?.adverts)
    ? payload.adverts_list!.adverts!
    : []

  const seenIds = new Set<string>()
  const listings: NormalizedJijiListing[] = []

  for (const advert of rawAdverts) {
    const normalized = normalizeJijiAdvert(advert, options.feedSlug)
    if (!normalized) continue
    if (seenIds.has(normalized.externalId)) continue
    seenIds.add(normalized.externalId)
    listings.push(normalized)
  }

  return {
    feedSlug: options.feedSlug,
    page: options.page ?? 1,
    reportedCount:
      typeof payload?.adverts_list?.count === 'number' ? payload.adverts_list.count : null,
    reportedTotalPages:
      typeof payload?.adverts_list?.total_pages === 'number'
        ? payload.adverts_list.total_pages
        : null,
    perPage:
      typeof payload?.adverts_list?.per_page === 'number' ? payload.adverts_list.per_page : null,
    nextUrl: typeof payload?.next_url === 'string' ? payload.next_url : null,
    listings,
    sourceMode: options.sourceMode,
    fetchedAt: new Date().toISOString(),
  }
}

/**
 * Fallback parser for uploaded/pasted Jiji JSON text files.
 * Supports either a full Jiji `/api_web/v1/listing` JSON response or a direct `{ adverts: [...] }` / array payload.
 */
export function parseJijiJsonFallback(
  rawText: string,
  feedSlug: JijiFeedSlug | 'custom' = 'custom'
): JijiFeedPageResult {
  const trimmed = rawText.trim()
  if (!trimmed) {
    throw new Error('JSON input is empty.')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    throw new Error(
      'Invalid JSON format. Please upload or paste a valid Jiji JSON response containing adverts_list.adverts.'
    )
  }

  if (Array.isArray(parsed)) {
    return normalizeJijiListingResponse(
      { adverts_list: { adverts: parsed as JijiRawAdvert[] } },
      { feedSlug, page: 1, sourceMode: 'json_upload' }
    )
  }

  if (parsed && typeof parsed === 'object') {
    const obj = parsed as JijiRawListingResponse & { adverts?: JijiRawAdvert[] }
    if (obj.adverts_list && Array.isArray(obj.adverts_list.adverts)) {
      return normalizeJijiListingResponse(obj, {
        feedSlug,
        page: 1,
        sourceMode: 'json_upload',
      })
    }
    if (Array.isArray(obj.adverts)) {
      return normalizeJijiListingResponse(
        { adverts_list: { adverts: obj.adverts } },
        { feedSlug, page: 1, sourceMode: 'json_upload' }
      )
    }
  }

  throw new Error('Could not find "adverts_list.adverts" array in the uploaded JSON.')
}
