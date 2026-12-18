import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireAdmin } from '@/lib/actions/admin-access'
import { fetchJijiListingsPage, JijiSourceError } from '@/lib/jiji/client'
import { parseJijiJsonFallback } from '@/lib/jiji/parser'
import type { Database } from '@/types/database.types'
import type { ExternalImportReviewStatus, JijiFeedSlug, NormalizedJijiListing } from '@/lib/jiji/types'

export const dynamic = 'force-dynamic'

type ExistingStatusInfo = {
  importId: string | null
  reviewStatus: ExternalImportReviewStatus | null
  approvedProductId: string | null
}

async function attachExistingStatuses(
  adminClient: SupabaseClient<Database>,
  listings: NormalizedJijiListing[]
) {
  if (listings.length === 0) return []

  const externalIds = listings.map((l) => l.externalId)

  const [{ data: stagedRows }, { data: publishedRows }] = await Promise.all([
    adminClient
      .from('external_import_listings')
      .select('id, external_id, review_status, approved_product_id')
      .eq('source', 'jiji')
      .in('external_id', externalIds),
    adminClient
      .from('products')
      .select('id, external_listing_id')
      .eq('external_source', 'jiji')
      .in('external_listing_id', externalIds),
  ])

  const stagedMap = new Map<string, ExistingStatusInfo>()
  for (const row of stagedRows ?? []) {
    stagedMap.set(String(row.external_id), {
      importId: String(row.id),
      reviewStatus: row.review_status as ExternalImportReviewStatus,
      approvedProductId: row.approved_product_id ? String(row.approved_product_id) : null,
    })
  }

  const publishedMap = new Map<string, string>()
  for (const row of publishedRows ?? []) {
    if (row.external_listing_id) {
      publishedMap.set(String(row.external_listing_id), String(row.id))
    }
  }

  return listings.map((item) => {
    const staged = stagedMap.get(item.externalId)
    const publishedProductId = publishedMap.get(item.externalId) ?? staged?.approvedProductId ?? null
    const reviewStatus = publishedProductId ? 'approved' : staged?.reviewStatus ?? null

    return {
      ...item,
      existingImportId: staged?.importId ?? null,
      existingReviewStatus: reviewStatus,
      existingProductId: publishedProductId,
    }
  })
}

export async function GET(request: NextRequest) {
  let adminClient: SupabaseClient<Database>
  try {
    const auth = await requireAdmin()
    adminClient = auth.adminClient
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unauthorized'
    const status = msg.includes('Forbidden') ? 403 : 401
    return NextResponse.json({ error: msg }, { status })
  }

  const { searchParams } = new URL(request.url)
  const slug = (searchParams.get('slug') || 'electronics') as JijiFeedSlug
  const pageParam = Number(searchParams.get('page') || '1')
  const nextUrl = searchParams.get('nextUrl')

  try {
    const pageResult = await fetchJijiListingsPage({
      slug,
      page: Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1,
      nextUrl,
    })

    const enrichedListings = await attachExistingStatuses(adminClient, pageResult.listings)

    return NextResponse.json({
      ...pageResult,
      listings: enrichedListings,
    })
  } catch (err: unknown) {
    if (err instanceof JijiSourceError) {
      return NextResponse.json(
        {
          error: err.message,
          isRestricted: err.isRestricted,
        },
        { status: err.status }
      )
    }
    console.error('[GET /api/admin/jiji/listings] Error:', err)
    return NextResponse.json(
      {
        error: 'Failed to load Jiji listings. You can retry or use the JSON upload fallback.',
        isRestricted: false,
      },
      { status: 500 }
    )
  }
}

export async function POST(request: NextRequest) {
  let adminClient: SupabaseClient<Database>
  try {
    const auth = await requireAdmin()
    adminClient = auth.adminClient
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unauthorized'
    const status = msg.includes('Forbidden') ? 403 : 401
    return NextResponse.json({ error: msg }, { status })
  }

  try {
    const body = (await request.json()) as { rawJson?: unknown; feedSlug?: unknown }
    const rawJson = typeof body?.rawJson === 'string' ? body.rawJson : ''
    const feedSlug = (typeof body?.feedSlug === 'string' ? body.feedSlug : 'custom') as
      | JijiFeedSlug
      | 'custom'

    const parsed = parseJijiJsonFallback(rawJson, feedSlug)
    const enrichedListings = await attachExistingStatuses(adminClient, parsed.listings)

    return NextResponse.json({
      ...parsed,
      listings: enrichedListings,
    })
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Invalid Jiji JSON payload.' },
      { status: 400 }
    )
  }
}
