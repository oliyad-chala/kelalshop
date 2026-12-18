'use server'

import { revalidatePath } from 'next/cache'
import { requireAdmin } from '@/lib/actions/admin-access'
import { logAdminAction } from '@/lib/actions/activity-log'
import { uploadWatermarkedProductImages } from '@/lib/utils/product-image-storage'
import type {
  ExternalImportRecord,
  ExternalImportReviewStatus,
  NormalizedJijiListing,
} from '@/lib/jiji/types'

export interface JijiImportStats {
  awaitingReview: number
  draft: number
  approved: number
  rejected: number
  totalQueued: number
}

function guessKelalCategoryId(
  listing: NormalizedJijiListing,
  categories: Array<{ id: string; name: string; slug: string }>
): string | null {
  const bySlug = new Map(categories.map((c) => [c.slug.toLowerCase(), c.id]))
  const subSlug = (listing.subcategorySlug || '').toLowerCase()
  const subName = (listing.subcategoryName || '').toLowerCase()

  if (subSlug.includes('beauty') || subName.includes('beauty')) {
    return bySlug.get('beauty') ?? bySlug.get('clothing') ?? null
  }
  if (
    listing.feedSlug === 'fashion-and-beauty' ||
    listing.feedSlug === 'shoes' ||
    subSlug.includes('shoe') ||
    subSlug.includes('clothing') ||
    subSlug.includes('watch') ||
    subSlug.includes('bag')
  ) {
    return bySlug.get('clothing') ?? bySlug.get('other') ?? null
  }
  if (listing.feedSlug === 'electronics') {
    return bySlug.get('electronics') ?? bySlug.get('other') ?? null
  }
  return bySlug.get('other') ?? null
}

function sanitizeAttributes(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const key = k.trim()
    const val = v !== null && v !== undefined ? String(v).trim() : ''
    if (key && val) {
      out[key] = val
    }
  }
  return out
}

function sanitizeImageUrls(input: unknown): string[] {
  if (!Array.isArray(input)) return []
  const seen = new Set<string>()
  const urls: string[] = []
  for (const item of input) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) continue
    if (!seen.has(trimmed)) {
      seen.add(trimmed)
      urls.push(trimmed)
    }
  }
  return urls
}

export async function getJijiImportStats(): Promise<JijiImportStats> {
  const { adminClient } = await requireAdmin()
  const { data, error } = await adminClient
    .from('external_import_listings')
    .select('review_status')
    .eq('source', 'jiji')

  if (error) {
    throw new Error(error.message)
  }

  const stats: JijiImportStats = {
    awaitingReview: 0,
    draft: 0,
    approved: 0,
    rejected: 0,
    totalQueued: 0,
  }

  for (const row of data ?? []) {
    stats.totalQueued++
    if (row.review_status === 'awaiting_review') stats.awaitingReview++
    else if (row.review_status === 'draft') stats.draft++
    else if (row.review_status === 'approved') stats.approved++
    else if (row.review_status === 'rejected') stats.rejected++
  }

  return stats
}

export async function getQueuedJijiListings(statusFilter?: ExternalImportReviewStatus | 'all') {
  const { adminClient } = await requireAdmin()
  let query = adminClient
    .from('external_import_listings')
    .select('*')
    .eq('source', 'jiji')
    .order('updated_at', { ascending: false })

  if (statusFilter && statusFilter !== 'all') {
    query = query.eq('review_status', statusFilter)
  }

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data ?? []) as ExternalImportRecord[]
}

/**
 * Queues selected Jiji listings into external_import_listings as `awaiting_review`.
 * Never writes to `products` and skips any existing listing IDs to prevent duplicates.
 */
export async function queueJijiListingsForReview(
  listings: NormalizedJijiListing[]
): Promise<{
  queuedCount: number
  skippedDuplicateCount: number
  firstQueuedId: string | null
  queuedMap: Record<string, { importId: string; reviewStatus: ExternalImportReviewStatus }>
}> {
  const { adminClient, user } = await requireAdmin()

  if (!Array.isArray(listings) || listings.length === 0) {
    throw new Error('Select at least one listing to queue for review.')
  }

  if (listings.length > 100) {
    throw new Error('You can queue at most 100 listings at a time.')
  }

  // Deduplicate incoming batch by externalId
  const uniqueListings: NormalizedJijiListing[] = []
  const seenBatch = new Set<string>()
  for (const item of listings) {
    if (!item?.externalId || !item?.title?.trim()) continue
    const extId = String(item.externalId).trim()
    if (seenBatch.has(extId)) continue
    seenBatch.add(extId)
    uniqueListings.push(item)
  }

  if (uniqueListings.length === 0) {
    throw new Error('No valid listings found in selection.')
  }

  const externalIds = uniqueListings.map((l) => l.externalId)

  const [{ data: existingStaged }, { data: existingProducts }, { data: categories }] =
    await Promise.all([
      adminClient
        .from('external_import_listings')
        .select('id, external_id, review_status')
        .eq('source', 'jiji')
        .in('external_id', externalIds),
      adminClient
        .from('products')
        .select('id, external_listing_id')
        .eq('external_source', 'jiji')
        .in('external_listing_id', externalIds),
      adminClient.from('categories').select('id, name, slug'),
    ])

  const existingStagedMap = new Map<string, { id: string; review_status: ExternalImportReviewStatus }>()
  for (const row of existingStaged ?? []) {
    existingStagedMap.set(String(row.external_id), {
      id: String(row.id),
      review_status: row.review_status as ExternalImportReviewStatus,
    })
  }

  const publishedSet = new Set<string>(
    (existingProducts ?? []).map((p) => String(p.external_listing_id))
  )

  const categoryRows = (categories ?? []) as Array<{ id: string; name: string; slug: string }>
  const rowsToInsert: Array<Record<string, unknown>> = []
  const queuedMap: Record<string, { importId: string; reviewStatus: ExternalImportReviewStatus }> = {}
  let skippedDuplicateCount = 0

  for (const item of uniqueListings) {
    const existing = existingStagedMap.get(item.externalId)
    if (existing) {
      skippedDuplicateCount++
      queuedMap[item.externalId] = {
        importId: existing.id,
        reviewStatus: existing.review_status,
      }
      continue
    }
    if (publishedSet.has(item.externalId)) {
      skippedDuplicateCount++
      continue
    }

    const mappedCategoryId = guessKelalCategoryId(item, categoryRows)
    const price = Number.isFinite(Number(item.price)) && Number(item.price) >= 0 ? Number(item.price) : 0

    rowsToInsert.push({
      source: 'jiji',
      external_id: item.externalId,
      external_guid: item.externalGuid || null,
      external_url: item.externalUrl,
      feed_slug: item.feedSlug,
      jiji_category_id: item.jijiCategoryId ?? null,
      jiji_category_name: item.subcategoryName ?? null,
      jiji_category_slug: item.subcategorySlug ?? null,
      title: item.title.trim().slice(0, 300),
      description: item.description?.trim() || null,
      price,
      price_title: item.priceTitle ?? null,
      location: item.location?.trim() || null,
      condition: item.condition?.trim() || null,
      attributes: sanitizeAttributes(item.attributes),
      image_urls: sanitizeImageUrls(item.imageUrls),
      seller_name: item.sellerName?.trim() || null,
      seller_rating:
        typeof item.sellerRating === 'number' && !Number.isNaN(item.sellerRating)
          ? item.sellerRating
          : null,
      seller_avatar_url: item.sellerAvatarUrl || null,
      external_user_id: item.externalUserId || null,
      raw_payload: item.rawPayload || {},
      mapped_category_id: mappedCategoryId,
      assigned_shopper_id: user.id,
      review_status: 'awaiting_review',
    })
  }

  let firstQueuedId: string | null = null

  if (rowsToInsert.length > 0) {
    const { data: inserted, error: insertError } = await adminClient
      .from('external_import_listings')
      .upsert(rowsToInsert, { onConflict: 'source,external_id', ignoreDuplicates: true })
      .select('id, external_id, review_status')

    if (insertError) throw new Error(insertError.message)

    for (const row of inserted ?? []) {
      const rowId = String(row.id)
      if (!firstQueuedId) firstQueuedId = rowId
      queuedMap[String(row.external_id)] = {
        importId: rowId,
        reviewStatus: row.review_status as ExternalImportReviewStatus,
      }
    }

    const { data: adminProfile } = await adminClient
      .from('profiles')
      .select('full_name')
      .eq('id', user.id)
      .single()

    await logAdminAction({
      adminId: user.id,
      adminName: String(adminProfile?.full_name ?? 'Admin'),
      actionType: 'create_product',
      entityType: 'product',
      description: `Queued ${inserted?.length ?? rowsToInsert.length} Jiji listing(s) for admin review (not published)`,
    })
  } else if (uniqueListings.length === 1) {
    firstQueuedId = queuedMap[uniqueListings[0].externalId]?.importId ?? null
  }

  revalidatePath('/admin/jiji-import')

  return {
    queuedCount: rowsToInsert.length,
    skippedDuplicateCount,
    firstQueuedId,
    queuedMap,
  }
}

export interface ReviewEditPayload {
  importId: string
  title: string
  description: string
  price: number
  mappedCategoryId: string | null
  subcategoryName: string | null
  location: string | null
  condition: string | null
  attributes: Record<string, string>
  imageUrls: string[]
  assignmentMode?: 'external' | 'kelalshop_seller'
  assignedShopperId: string | null
  sellerName?: string | null
  sellerPhone?: string | null
  reviewNotes?: string | null
}

function validateReviewPayload(payload: ReviewEditPayload) {
  const title = payload.title?.trim()
  if (!title || title.length < 2) {
    throw new Error('Product title is required.')
  }
  const price = Number(payload.price)
  if (!Number.isFinite(price) || price < 0) {
    throw new Error('Price must be a valid number (0 or greater).')
  }
  const assignmentMode: 'external' | 'kelalshop_seller' =
    payload.assignmentMode === 'kelalshop_seller' ? 'kelalshop_seller' : 'external'
  return {
    title: title.slice(0, 300),
    description: payload.description?.trim() || '',
    price,
    mappedCategoryId: payload.mappedCategoryId || null,
    subcategoryName: payload.subcategoryName?.trim() || null,
    location: payload.location?.trim() || null,
    condition: payload.condition?.trim() || null,
    attributes: sanitizeAttributes(payload.attributes),
    imageUrls: sanitizeImageUrls(payload.imageUrls),
    assignmentMode,
    assignedShopperId:
      assignmentMode === 'external' ? null : payload.assignedShopperId || null,
    sellerName: payload.sellerName?.trim().slice(0, 120) || null,
    sellerPhone: payload.sellerPhone?.trim().slice(0, 40) || null,
    reviewNotes: payload.reviewNotes?.trim() || null,
  }
}

/**
 * Saves admin edits to the staging record as `draft`. Does NOT publish to `products`.
 */
export async function saveJijiImportDraft(payload: ReviewEditPayload) {
  const { adminClient, user } = await requireAdmin()
  const clean = validateReviewPayload(payload)

  const { data: existing, error: fetchErr } = await adminClient
    .from('external_import_listings')
    .select('id, review_status, approved_product_id')
    .eq('id', payload.importId)
    .single()

  if (fetchErr || !existing) throw new Error('Import listing not found.')
  if (existing.review_status === 'approved' || existing.approved_product_id) {
    throw new Error('This listing has already been approved and published.')
  }

  const mergedAttributes = { ...clean.attributes }
  if (clean.condition) mergedAttributes['Condition'] = clean.condition
  if (clean.subcategoryName) mergedAttributes['Subcategory'] = clean.subcategoryName

  const { error } = await adminClient
    .from('external_import_listings')
    .update({
      title: clean.title,
      description: clean.description || null,
      price: clean.price,
      mapped_category_id: clean.mappedCategoryId,
      jiji_category_name: clean.subcategoryName,
      location: clean.location,
      condition: clean.condition,
      attributes: mergedAttributes,
      image_urls: clean.imageUrls,
      assigned_shopper_id: clean.assignedShopperId,
      ...(clean.assignmentMode === 'external' ? { seller_name: clean.sellerName } : {}),
      seller_phone: clean.sellerPhone,
      review_notes: clean.reviewNotes,
      review_status: 'draft',
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', payload.importId)

  if (error) throw new Error(error.message)

  revalidatePath('/admin/jiji-import')
  revalidatePath(`/admin/jiji-import/${payload.importId}`)

  return { success: true }
}

export async function rejectJijiImport(importId: string, reason?: string) {
  const { adminClient, user } = await requireAdmin()

  const { data: existing, error: fetchErr } = await adminClient
    .from('external_import_listings')
    .select('id, title, review_status, approved_product_id')
    .eq('id', importId)
    .single()

  if (fetchErr || !existing) throw new Error('Import listing not found.')
  if (existing.review_status === 'approved' || existing.approved_product_id) {
    throw new Error('Cannot reject a listing that has already been published.')
  }

  const { error } = await adminClient
    .from('external_import_listings')
    .update({
      review_status: 'rejected',
      review_notes: reason?.trim() || null,
      reviewed_by: user.id,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', importId)

  if (error) throw new Error(error.message)

  const { data: adminProfile } = await adminClient
    .from('profiles')
    .select('full_name')
    .eq('id', user.id)
    .single()

  await logAdminAction({
    adminId: user.id,
    adminName: String(adminProfile?.full_name ?? 'Admin'),
    actionType: 'reject_product',
    entityType: 'product',
    entityId: importId,
    description: `Rejected Jiji import "${String(existing.title)}"${reason?.trim() ? `: ${reason.trim()}` : ''}`,
  })

  revalidatePath('/admin/jiji-import')
  revalidatePath(`/admin/jiji-import/${importId}`)

  return { success: true }
}

/**
 * Approves a reviewed Jiji listing and publishes it into KelalShop's existing `products` + `product_images` tables.
 * Enforces duplicate protection and explicit image rights / upload handling.
 */
export async function approveAndImportJijiListing(formData: FormData): Promise<{
  error?: string
  productId?: string
}> {
  try {
    const { adminClient, user } = await requireAdmin()

    const importId = String(formData.get('import_id') || '').trim()
    if (!importId) return { error: 'Missing import ID.' }

    let parsedAttrs: Record<string, string> = {}
    let parsedImageUrls: string[] = []
    try {
      parsedAttrs = JSON.parse(String(formData.get('attributes_json') || '{}')) as Record<
        string,
        string
      >
      parsedImageUrls = JSON.parse(String(formData.get('image_urls_json') || '[]')) as string[]
    } catch {
      return { error: 'Invalid attributes or image URLs data.' }
    }

    const clean = validateReviewPayload({
      importId,
      title: String(formData.get('title') || ''),
      description: String(formData.get('description') || ''),
      price: Number(formData.get('price') || 0),
      mappedCategoryId: String(formData.get('mapped_category_id') || '') || null,
      subcategoryName: String(formData.get('subcategory_name') || '') || null,
      location: String(formData.get('location') || '') || null,
      condition: String(formData.get('condition') || '') || null,
      attributes: parsedAttrs,
      imageUrls: parsedImageUrls,
      assignmentMode:
        String(formData.get('assignment_mode') || '') === 'kelalshop_seller'
          ? 'kelalshop_seller'
          : 'external',
      assignedShopperId: String(formData.get('assigned_shopper_id') || '') || null,
      sellerName: String(formData.get('seller_name') || '') || null,
      sellerPhone: String(formData.get('seller_phone') || '') || null,
      reviewNotes: String(formData.get('review_notes') || '') || null,
    })

    if (!clean.mappedCategoryId) {
      return { error: 'Please select a KelalShop category before approving.' }
    }

    if (clean.assignmentMode === 'external' && !clean.sellerName) {
      return {
        error: 'Please enter the seller name who is selling this product (or pick a KelalShop seller).',
      }
    }

    const targetShopperId =
      clean.assignmentMode === 'kelalshop_seller' ? clean.assignedShopperId || user.id : user.id
    const externalSellerName =
      clean.assignmentMode === 'external' ? clean.sellerName : null
    const stockRaw = Number(formData.get('stock') ?? 1)
    const stock = Number.isFinite(stockRaw) && stockRaw >= 0 ? Math.floor(stockRaw) : 1
    const isPriceOnCall = formData.get('is_price_on_call') === 'true'
    const finalPrice = isPriceOnCall ? 0 : clean.price

    // Check uploaded authorized images vs external URL permission confirmation
    const uploadedFiles = (formData.getAll('uploaded_images') as File[]).filter(
      (f) => f && f.size > 0
    )
    if (uploadedFiles.length > 5) {
      return { error: 'Maximum of 5 uploaded images allowed.' }
    }
    const oversized = uploadedFiles.find((f) => f.size > 5 * 1024 * 1024)
    if (oversized) {
      return { error: `"${oversized.name}" exceeds the 5 MB limit.` }
    }

    const confirmExternalImageRights =
      formData.get('confirm_external_image_rights') === 'true'

    if (clean.imageUrls.length > 0 && uploadedFiles.length === 0 && !confirmExternalImageRights) {
      return {
        error:
          'To comply with image rights, please either upload your own authorized product photos, remove external URLs, or confirm you have permission to use the selected image URLs.',
      }
    }

    // Fetch staging row and verify it hasn't already been imported
    const { data: importRow, error: fetchErr } = await adminClient
      .from('external_import_listings')
      .select('*')
      .eq('id', importId)
      .single()

    if (fetchErr || !importRow) {
      return { error: 'Import record not found.' }
    }

    if (importRow.review_status === 'approved' || importRow.approved_product_id) {
      return { error: 'This listing has already been approved and imported.' }
    }

    // Guard against duplicate product rows in `products`
    const { data: existingProduct } = await adminClient
      .from('products')
      .select('id')
      .eq('external_source', String(importRow.source))
      .eq('external_listing_id', String(importRow.external_id))
      .maybeSingle()

    if (existingProduct) {
      return { error: 'A product with this Jiji listing ID already exists in KelalShop.' }
    }

    const finalAttributes: Record<string, string> = { ...clean.attributes }
    if (clean.condition) finalAttributes['Condition'] = clean.condition
    if (clean.subcategoryName) finalAttributes['Subcategory'] = clean.subcategoryName
    if (isPriceOnCall) finalAttributes['price_type'] = 'on_call'
    else delete finalAttributes['price_type']

    const nowIso = new Date().toISOString()

    // 1. Insert approved product into existing KelalShop `products` table
    const { data: newProduct, error: insertError } = await adminClient
      .from('products')
      .insert({
        shopper_id: targetShopperId,
        category_id: clean.mappedCategoryId,
        name: clean.title,
        description: clean.description || null,
        price: finalPrice,
        stock,
        location: clean.location,
        attributes: finalAttributes,
        contact_phone: clean.sellerPhone,
        external_seller_name: externalSellerName,
        source_url: String(importRow.external_url),
        external_source: String(importRow.source),
        external_listing_id: String(importRow.external_id),
        imported_by: user.id,
        approved_at: nowIso,
        is_available: true,
        approval_status: 'approved',
      })
      .select('id, name')
      .single()

    if (insertError || !newProduct) {
      return { error: insertError?.message || 'Failed to create KelalShop product.' }
    }

    const newProductId = String(newProduct.id)

    // 2. Attach images: prefer newly uploaded authorized photos; otherwise use confirmed URLs
    if (uploadedFiles.length > 0) {
      await uploadWatermarkedProductImages(adminClient, newProductId, uploadedFiles)
    } else if (confirmExternalImageRights && clean.imageUrls.length > 0) {
      const imageRows = clean.imageUrls.slice(0, 5).map((url, idx) => ({
        product_id: newProductId,
        url,
        is_primary: idx === 0,
        sort_order: idx,
      }))
      await adminClient.from('product_images').insert(imageRows)
    }

    // 3. Update staging row to `approved`
    await adminClient
      .from('external_import_listings')
      .update({
        title: clean.title,
        description: clean.description || null,
        price: finalPrice,
        mapped_category_id: clean.mappedCategoryId,
        jiji_category_name: clean.subcategoryName,
        location: clean.location,
        condition: clean.condition,
        attributes: finalAttributes,
        image_urls: clean.imageUrls,
        assigned_shopper_id: clean.assignmentMode === 'external' ? null : targetShopperId,
        ...(clean.assignmentMode === 'external' ? { seller_name: externalSellerName } : {}),
        seller_phone: clean.sellerPhone,
        review_notes: clean.reviewNotes,
        review_status: 'approved',
        reviewed_by: user.id,
        reviewed_at: nowIso,
        approved_product_id: newProductId,
      })
      .eq('id', importId)

    // 4. Audit log
    const { data: adminProfile } = await adminClient
      .from('profiles')
      .select('full_name')
      .eq('id', user.id)
      .single()

    await logAdminAction({
      adminId: user.id,
      adminName: String(adminProfile?.full_name ?? 'Admin'),
      actionType: 'approve_product',
      entityType: 'product',
      entityId: newProductId,
      description: `Approved and imported Jiji listing #${String(importRow.external_id)} ("${clean.title}")`,
      newData: {
        external_source: String(importRow.source),
        external_listing_id: String(importRow.external_id),
        external_url: String(importRow.external_url),
      },
    })

    revalidatePath('/admin/jiji-import')
    revalidatePath(`/admin/jiji-import/${importId}`)
    revalidatePath('/admin/products')
    revalidatePath('/products')
    revalidatePath('/')

    return { productId: newProductId }
  } catch (err: unknown) {
    console.error('[approveAndImportJijiListing] Error:', err)
    return { error: err instanceof Error ? err.message : 'Unexpected error approving listing.' }
  }
}
