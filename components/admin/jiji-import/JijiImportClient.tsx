'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import {
  Search,
  ExternalLink,
  RefreshCw,
  Upload,
  CheckSquare,
  Square,
  MapPin,
  Tag,
  Star,
  User as UserIcon,
  AlertTriangle,
  Eye,
  Inbox,
  Filter,
  ChevronDown,
  Phone,
  X,
} from 'lucide-react'
import {
  JIJI_FEED_TABS,
  type ExternalImportRecord,
  type ExternalImportReviewStatus,
  type JijiFeedSlug,
  type NormalizedJijiListing,
} from '@/lib/jiji/types'
import {
  queueJijiListingsForReview,
  type JijiImportStats,
} from '@/lib/actions/jiji-import'

interface EnrichedLiveListing extends NormalizedJijiListing {
  existingImportId?: string | null
  existingReviewStatus?: ExternalImportReviewStatus | null
  existingProductId?: string | null
  sellerPhone?: string | null
}

interface JijiImportClientProps {
  initialStats: JijiImportStats
  initialQueued: ExternalImportRecord[]
  migrationMissing?: boolean
}

function ReviewStatusBadge({ status }: { status?: ExternalImportReviewStatus | null }) {
  if (!status) {
    return <span className="admin-badge badge-default">Not Queued</span>
  }
  switch (status) {
    case 'awaiting_review':
      return <span className="admin-badge badge-pending">Awaiting Review</span>
    case 'draft':
      return <span className="admin-badge badge-open">Draft</span>
    case 'approved':
      return <span className="admin-badge badge-verified">Approved / Imported</span>
    case 'rejected':
      return <span className="admin-badge badge-danger">Rejected</span>
  }
}

function formatEtbDisplay(price: number, priceTitle?: string | null) {
  if (price > 0) {
    return `ETB ${Math.round(price).toLocaleString('en-US')}`
  }
  if (priceTitle && priceTitle.trim()) return priceTitle
  return 'Price not set'
}

function queuedRecordToListing(row: ExternalImportRecord): EnrichedLiveListing {
  return {
    externalId: row.external_id,
    externalGuid: row.external_guid,
    externalUrl: row.external_url,
    feedSlug: (row.feed_slug as JijiFeedSlug) || 'custom',
    jijiCategoryId: row.jiji_category_id,
    subcategoryName: row.jiji_category_name,
    subcategorySlug: row.jiji_category_slug,
    title: row.title,
    description: row.description || '',
    shortDescription: row.description || '',
    price: Number(row.price || 0),
    priceTitle: row.price_title,
    location: row.location,
    regionParent: null,
    condition: row.condition,
    attributes: row.attributes || {},
    imageUrls: Array.isArray(row.image_urls) ? row.image_urls : [],
    sellerName: row.seller_name,
    sellerRating: row.seller_rating !== null ? Number(row.seller_rating) : null,
    sellerAvatarUrl: row.seller_avatar_url,
    externalUserId: row.external_user_id,
    rawPayload: row.raw_payload || {},
    existingImportId: row.id,
    existingReviewStatus: row.review_status,
    existingProductId: row.approved_product_id,
    sellerPhone: row.seller_phone || null,
  }
}

function toAdminImageProxyUrl(url: string): string {
  if (url.startsWith('https://') && url.toLowerCase().includes('jijistatic.com')) {
    return `/api/admin/jiji/image?url=${encodeURIComponent(url)}`
  }
  return url
}

export function JijiImportClient({
  initialStats,
  initialQueued,
  migrationMissing = false,
}: JijiImportClientProps) {
  const router = useRouter()

  const [workspaceMode, setWorkspaceMode] = useState<'browse' | 'queue'>('browse')
  const [activeFeed, setActiveFeed] = useState<JijiFeedSlug>('electronics')

  // Live Feed State (per category tab)
  const [listings, setListings] = useState<EnrichedLiveListing[]>([])
  const [reportedCount, setReportedCount] = useState<number | null>(null)
  const [reportedTotalPages, setReportedTotalPages] = useState<number | null>(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [nextUrl, setNextUrl] = useState<string | null>(null)
  const [sourceMode, setSourceMode] = useState<'live' | 'json_upload'>('live')

  const feedCacheRef = useRef<
    Partial<
      Record<
        JijiFeedSlug,
        {
          listings: EnrichedLiveListing[]
          reportedCount: number | null
          reportedTotalPages: number | null
          currentPage: number
          nextUrl: string | null
          sourceMode: 'live' | 'json_upload'
        }
      >
    >
  >({})

  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [failedThumbIds, setFailedThumbIds] = useState<Set<string>>(new Set())

  // Queue state (persisted from DB)
  const [stats, setStats] = useState<JijiImportStats>(initialStats)
  const [queuedItems] = useState<ExternalImportRecord[]>(initialQueued)
  const [queueStatusFilter, setQueueStatusFilter] = useState<ExternalImportReviewStatus | 'all'>('all')

  // Filters
  const [searchQuery, setSearchQuery] = useState('')
  const [subcategoryFilter, setSubcategoryFilter] = useState('all')
  const [locationFilter, setLocationFilter] = useState('all')
  const [conditionFilter, setConditionFilter] = useState('all')
  const [minPrice, setMinPrice] = useState('')
  const [maxPrice, setMaxPrice] = useState('')

  // Selection & Queue confirmation
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showQueueConfirm, setShowQueueConfirm] = useState(false)
  const [queuing, setQueuing] = useState(false)
  const [openingId, setOpeningId] = useState<string | null>(null)

  // JSON Fallback Modal
  const [showJsonModal, setShowJsonModal] = useState(false)
  const [rawJsonInput, setRawJsonInput] = useState('')
  const [jsonUploading, setJsonUploading] = useState(false)

  const resetFilters = () => {
    setSearchQuery('')
    setSubcategoryFilter('all')
    setLocationFilter('all')
    setConditionFilter('all')
    setMinPrice('')
    setMaxPrice('')
  }

  const loadFeedPage = useCallback(
    async (
      slug: JijiFeedSlug,
      opts?: { append?: boolean; nextUrl?: string | null; page?: number; force?: boolean }
    ) => {
      const isAppend = Boolean(opts?.append)
      if (!isAppend && !opts?.force && !opts?.nextUrl && (opts?.page ?? 1) === 1) {
        const cached = feedCacheRef.current[slug]
        if (cached) {
          setListings(cached.listings)
          setReportedCount(cached.reportedCount)
          setReportedTotalPages(cached.reportedTotalPages)
          setCurrentPage(cached.currentPage)
          setNextUrl(cached.nextUrl)
          setSourceMode(cached.sourceMode)
          setFetchError(null)
          return
        }
      }

      if (isAppend) setLoadingMore(true)
      else {
        setLoading(true)
        setFetchError(null)
      }

      try {
        const params = new URLSearchParams({ slug })
        if (opts?.nextUrl) params.set('nextUrl', opts.nextUrl)
        else params.set('page', String(opts?.page ?? 1))

        const res = await fetch(`/api/admin/jiji/listings?${params.toString()}`, {
          cache: 'no-store',
        })
        const data = await res.json()

        if (!res.ok) {
          throw new Error(data?.error || `Failed to load Jiji feed (HTTP ${res.status})`)
        }

        const incoming: EnrichedLiveListing[] = Array.isArray(data.listings) ? data.listings : []
        const nextReportedCount =
          typeof data.reportedCount === 'number' ? data.reportedCount : null
        const nextReportedTotalPages =
          typeof data.reportedTotalPages === 'number' ? data.reportedTotalPages : null
        const nextPage = typeof data.page === 'number' ? data.page : 1
        const resolvedNextUrl = typeof data.nextUrl === 'string' ? data.nextUrl : null
        const resolvedSourceMode: 'live' | 'json_upload' =
          data.sourceMode === 'json_upload' ? 'json_upload' : 'live'

        if (isAppend) {
          setListings((prev) => {
            const existingIds = new Set(prev.map((i) => i.externalId))
            const deduped = incoming.filter((i) => !existingIds.has(i.externalId))
            const merged = [...prev, ...deduped]
            feedCacheRef.current[slug] = {
              listings: merged,
              reportedCount: nextReportedCount,
              reportedTotalPages: nextReportedTotalPages,
              currentPage: nextPage,
              nextUrl: resolvedNextUrl,
              sourceMode: resolvedSourceMode,
            }
            return merged
          })
        } else {
          setListings(incoming)
          setSelectedIds(new Set())
          feedCacheRef.current[slug] = {
            listings: incoming,
            reportedCount: nextReportedCount,
            reportedTotalPages: nextReportedTotalPages,
            currentPage: nextPage,
            nextUrl: resolvedNextUrl,
            sourceMode: resolvedSourceMode,
          }
        }

        setReportedCount(nextReportedCount)
        setReportedTotalPages(nextReportedTotalPages)
        setCurrentPage(nextPage)
        setNextUrl(resolvedNextUrl)
        setSourceMode(resolvedSourceMode)
      } catch (err: unknown) {
        setFetchError(
          err instanceof Error
            ? err.message
            : 'Could not fetch Jiji listings. Use the JSON Upload / Paste fallback to load a captured response.'
        )
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    []
  )

  useEffect(() => {
    if (workspaceMode === 'browse') {
      resetFilters()
      loadFeedPage(activeFeed, { page: 1 })
    }
  }, [activeFeed, workspaceMode, loadFeedPage])

  const activeSourceList: EnrichedLiveListing[] = useMemo(() => {
    if (workspaceMode === 'browse') return listings
    return queuedItems
      .filter((row) => queueStatusFilter === 'all' || row.review_status === queueStatusFilter)
      .map(queuedRecordToListing)
  }, [workspaceMode, listings, queuedItems, queueStatusFilter])

  // Dynamic filter options extracted from actual loaded data
  const filterOptions = useMemo(() => {
    const subcategories = new Set<string>()
    const locations = new Set<string>()
    const conditions = new Set<string>()

    for (const item of activeSourceList) {
      if (item.subcategoryName) subcategories.add(item.subcategoryName)
      if (item.location) locations.add(item.location)
      if (item.condition) conditions.add(item.condition)
    }

    return {
      subcategories: Array.from(subcategories).sort(),
      locations: Array.from(locations).sort(),
      conditions: Array.from(conditions).sort(),
    }
  }, [activeSourceList])

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const min = minPrice.trim() ? Number(minPrice) : null
    const max = maxPrice.trim() ? Number(maxPrice) : null

    return activeSourceList.filter((item) => {
      if (q && !item.title.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) {
        return false
      }
      if (subcategoryFilter !== 'all' && item.subcategoryName !== subcategoryFilter) {
        return false
      }
      if (locationFilter !== 'all' && item.location !== locationFilter) {
        return false
      }
      if (conditionFilter !== 'all') {
        if (conditionFilter === '__none__' && item.condition) return false
        if (conditionFilter !== '__none__' && item.condition !== conditionFilter) return false
      }
      if (min !== null && Number.isFinite(min) && item.price < min) {
        return false
      }
      if (max !== null && Number.isFinite(max) && item.price > max) {
        return false
      }
      return true
    })
  }, [
    activeSourceList,
    searchQuery,
    subcategoryFilter,
    locationFilter,
    conditionFilter,
    minPrice,
    maxPrice,
  ])

  const selectableFiltered = useMemo(
    () =>
      filteredListings.filter(
        (item) => item.existingReviewStatus !== 'approved' && !item.existingProductId
      ),
    [filteredListings]
  )

  const allSelectableChecked =
    selectableFiltered.length > 0 &&
    selectableFiltered.every((item) => selectedIds.has(item.externalId))

  const toggleSelectItem = (externalId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(externalId)) next.delete(externalId)
      else next.add(externalId)
      return next
    })
  }

  const toggleSelectAll = () => {
    if (allSelectableChecked) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(selectableFiltered.map((i) => i.externalId)))
    }
  }

  const handleConfirmQueueSelected = async () => {
    setQueuing(true)
    setActionBanner(null)
    try {
      const chosen = listings.filter((l) => selectedIds.has(l.externalId))
      const result = await queueJijiListingsForReview(chosen)

      // Update local cards immediately with queued status
      setListings((prev) =>
        prev.map((item) => {
          const match = result.queuedMap[item.externalId]
          if (!match) return item
          return {
            ...item,
            existingImportId: match.importId,
            existingReviewStatus: match.reviewStatus,
          }
        })
      )

      setStats((prev) => ({
        ...prev,
        awaitingReview: prev.awaitingReview + result.queuedCount,
        totalQueued: prev.totalQueued + result.queuedCount,
      }))

      setSelectedIds(new Set())
      setShowQueueConfirm(false)
      setActionBanner({
        type: 'success',
        text: `Queued ${result.queuedCount} product(s) for admin review${
          result.skippedDuplicateCount > 0
            ? ` (${result.skippedDuplicateCount} duplicate/existing skipped)`
            : ''
        }. Nothing has been published publicly yet.`,
      })
      router.refresh()
    } catch (err: unknown) {
      setShowQueueConfirm(false)
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to queue selected listings.',
      })
    } finally {
      setQueuing(false)
    }
  }

  const handleOpenReview = async (item: EnrichedLiveListing) => {
    if (item.existingImportId) {
      router.push(`/admin/jiji-import/${item.existingImportId}`)
      return
    }

    setOpeningId(item.externalId)
    setActionBanner(null)
    try {
      const res = await queueJijiListingsForReview([item])
      const targetId = res.firstQueuedId || res.queuedMap[item.externalId]?.importId
      if (!targetId) {
        throw new Error('Could not open review screen for this listing.')
      }
      router.push(`/admin/jiji-import/${targetId}`)
    } catch (err: unknown) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to open product for review.',
      })
      setOpeningId(null)
    }
  }

  const handleJsonFallbackSubmit = async () => {
    setJsonUploading(true)
    setFetchError(null)
    setActionBanner(null)

    try {
      const res = await fetch('/api/admin/jiji/listings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawJson: rawJsonInput,
          feedSlug: activeFeed,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to parse JSON payload.')
      }

      setListings(data.listings || [])
      setReportedCount(typeof data.reportedCount === 'number' ? data.reportedCount : null)
      setReportedTotalPages(
        typeof data.reportedTotalPages === 'number' ? data.reportedTotalPages : null
      )
      setNextUrl(typeof data.nextUrl === 'string' ? data.nextUrl : null)
      setSourceMode('json_upload')
      setSelectedIds(new Set())
      setShowJsonModal(false)
      setWorkspaceMode('browse')
      setActionBanner({
        type: 'success',
        text: `Loaded ${(data.listings || []).length} unique listings from uploaded JSON for review.`,
      })
    } catch (err: unknown) {
      setActionBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Invalid JSON file or format.',
      })
    } finally {
      setJsonUploading(false)
    }
  }

  const handleJsonFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    setRawJsonInput(text)
  }

  const alreadyImportedCountInLoaded = useMemo(
    () =>
      activeSourceList.filter(
        (i) => i.existingReviewStatus === 'approved' || Boolean(i.existingProductId)
      ).length,
    [activeSourceList]
  )

  return (
    <div className="space-y-5">
      {/* Top Workspace Mode Switch & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white rounded-xl border border-slate-200/80 p-3 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setWorkspaceMode('browse')}
            style={
              workspaceMode === 'browse'
                ? { backgroundColor: '#5f63f2', color: '#ffffff' }
                : undefined
            }
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2 ${
              workspaceMode === 'browse'
                ? 'bg-[#5f63f2] text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Search size={16} />
            Browse Jiji Feeds
          </button>
          <button
            type="button"
            onClick={() => setWorkspaceMode('queue')}
            style={
              workspaceMode === 'queue'
                ? { backgroundColor: '#5f63f2', color: '#ffffff' }
                : undefined
            }
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all flex items-center gap-2 ${
              workspaceMode === 'queue'
                ? 'bg-[#5f63f2] text-white shadow-sm'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Inbox size={16} />
            Review Queue ({stats.totalQueued})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowJsonModal(true)}
            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <Upload size={15} />
            JSON Upload Fallback
          </button>
          {workspaceMode === 'browse' && (
            <button
              type="button"
              onClick={() => loadFeedPage(activeFeed, { page: 1, force: true })}
              disabled={loading}
              className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              Refresh Feed
            </button>
          )}
        </div>
      </div>

      {/* Category Tabs (Browse Mode) or Review Status Tabs (Queue Mode) */}
      {workspaceMode === 'browse' ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {JIJI_FEED_TABS.map((tab) => {
            const isActive = activeFeed === tab.slug
            return (
              <button
                key={tab.slug}
                type="button"
                onClick={() => setActiveFeed(tab.slug)}
                className={`text-left p-3.5 rounded-xl border transition-all ${
                  isActive
                    ? 'bg-indigo-50/70 border-[#5f63f2] shadow-sm'
                    : 'bg-white border-slate-200/80 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-sm font-bold ${
                      isActive ? 'text-[#5f63f2]' : 'text-slate-800'
                    }`}
                  >
                    {tab.label}
                  </span>
                  <code className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                    {tab.slug}
                  </code>
                </div>
                <p className="text-xs text-slate-500 mt-1 line-clamp-1">{tab.description}</p>
              </button>
            )
          })}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 bg-white p-3 rounded-xl border border-slate-200/80">
          {(
            [
              { key: 'all', label: `All Queued (${stats.totalQueued})` },
              { key: 'awaiting_review', label: `Awaiting Review (${stats.awaitingReview})` },
              { key: 'draft', label: `Drafts (${stats.draft})` },
              { key: 'approved', label: `Approved (${stats.approved})` },
              { key: 'rejected', label: `Rejected (${stats.rejected})` },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setQueueStatusFilter(t.key)}
              style={
                queueStatusFilter === t.key
                  ? { backgroundColor: '#5f63f2', color: '#ffffff' }
                  : undefined
              }
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                queueStatusFilter === t.key
                  ? 'bg-[#5f63f2] text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {/* Status Summary Metrics Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-xl border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Source Reported
          </div>
          <div className="text-lg font-bold text-slate-800 mt-0.5">
            {reportedCount !== null ? reportedCount.toLocaleString() : '—'}
          </div>
          <div className="text-[10px] text-slate-400">Unverified source count</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Loaded / Shown
          </div>
          <div className="text-lg font-bold text-slate-800 mt-0.5">
            {filteredListings.length} / {activeSourceList.length}
          </div>
          <div className="text-[10px] text-slate-400">
            {sourceMode === 'json_upload' ? 'From uploaded JSON' : `Page ${currentPage}`}
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Selected
          </div>
          <div className="text-lg font-bold text-[#5f63f2] mt-0.5">{selectedIds.size}</div>
          <div className="text-[10px] text-slate-400">Ready to queue</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Awaiting Review
          </div>
          <div className="text-lg font-bold text-amber-600 mt-0.5">{stats.awaitingReview}</div>
          <div className="text-[10px] text-slate-400">Not public</div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Approved / Imported
          </div>
          <div className="text-lg font-bold text-emerald-600 mt-0.5">{stats.approved}</div>
          <div className="text-[10px] text-slate-400">
            {alreadyImportedCountInLoaded} in current view
          </div>
        </div>
        <div className="bg-white rounded-xl border border-slate-200/80 p-3">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Rejected
          </div>
          <div className="text-lg font-bold text-rose-600 mt-0.5">{stats.rejected}</div>
          <div className="text-[10px] text-slate-400">Excluded from catalog</div>
        </div>
      </div>

      {/* Banners */}
      {actionBanner && (
        <div
          className={`rounded-xl border p-3.5 text-sm flex items-start justify-between gap-3 ${
            actionBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{actionBanner.text}</span>
          <button
            type="button"
            onClick={() => setActionBanner(null)}
            className="text-current opacity-60 hover:opacity-100"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {fetchError && workspaceMode === 'browse' && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} className="text-rose-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Failed to load live Jiji feed</p>
              <p className="text-xs text-rose-700 mt-0.5">{fetchError}</p>
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadFeedPage(activeFeed, { page: 1 })}
              className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-xs font-semibold hover:bg-rose-100"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setShowJsonModal(true)}
              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
            >
              Upload JSON Instead
            </button>
          </div>
        </div>
      )}

      {/* Search & Filters Bar */}
      <div className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            <Filter size={14} />
            Filter Listings
            {activeFeed === 'fashion-and-beauty' && workspaceMode === 'browse' && (
              <span className="text-[11px] font-medium normal-case text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-200">
                Fashion feed includes Watches, Bags, Clothing & Accessories — use Subcategory filter
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={resetFilters}
            className="text-xs font-semibold text-slate-500 hover:text-[#5f63f2]"
          >
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          {/* Search Title */}
          <div className="lg:col-span-2 relative">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by product title or details..."
              className="w-full rounded-lg border border-slate-200 pl-9 pr-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30 focus:border-[#5f63f2]"
            />
          </div>

          {/* Subcategory */}
          <select
            value={subcategoryFilter}
            onChange={(e) => setSubcategoryFilter(e.target.value)}
            aria-label="Filter by subcategory"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30"
          >
            <option value="all">All Subcategories ({filterOptions.subcategories.length})</option>
            {filterOptions.subcategories.map((sub) => (
              <option key={sub} value={sub}>
                {sub}
              </option>
            ))}
          </select>

          {/* Location */}
          <select
            value={locationFilter}
            onChange={(e) => setLocationFilter(e.target.value)}
            aria-label="Filter by location"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30"
          >
            <option value="all">All Locations ({filterOptions.locations.length})</option>
            {filterOptions.locations.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>

          {/* Condition */}
          <select
            value={conditionFilter}
            onChange={(e) => setConditionFilter(e.target.value)}
            aria-label="Filter by condition"
            className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30"
          >
            <option value="all">All Conditions</option>
            {filterOptions.conditions.map((cond) => (
              <option key={cond} value={cond}>
                {cond}
              </option>
            ))}
            <option value="__none__">Condition not specified</option>
          </select>

          {/* Price Range */}
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              min="0"
              value={minPrice}
              onChange={(e) => setMinPrice(e.target.value)}
              placeholder="Min ETB"
              className="w-1/2 rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30"
            />
            <input
              type="number"
              min="0"
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              placeholder="Max ETB"
              className="w-1/2 rounded-lg border border-slate-200 px-2.5 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30"
            />
          </div>
        </div>

        {/* Bulk Selection Toolbar */}
        {workspaceMode === 'browse' && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={toggleSelectAll}
              disabled={selectableFiltered.length === 0}
              className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 hover:text-[#5f63f2] disabled:opacity-40"
            >
              {allSelectableChecked ? (
                <CheckSquare size={16} className="text-[#5f63f2]" />
              ) : (
                <Square size={16} className="text-slate-400" />
              )}
              Select All Eligible ({selectableFiltered.length})
            </button>

            <div className="flex items-center gap-2">
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Clear Selection
                </button>
              )}
              <button
                type="button"
                disabled={selectedIds.size === 0 || migrationMissing}
                onClick={() => setShowQueueConfirm(true)}
                style={{ backgroundColor: '#5f63f2', color: '#ffffff' }}
                className="admin-btn admin-btn-primary px-4 py-2 rounded-lg bg-[#5f63f2] hover:bg-[#4a4eb8] text-white text-xs font-bold shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Import Selected to Review Queue ({selectedIds.size})
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Loading Skeletons */}
      {loading && workspaceMode === 'browse' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white rounded-xl border border-slate-200/80 overflow-hidden animate-pulse"
            >
              <div className="h-44 bg-slate-100" />
              <div className="p-3.5 space-y-2.5">
                <div className="h-4 bg-slate-100 rounded w-4/5" />
                <div className="h-4 bg-slate-100 rounded w-1/2" />
                <div className="h-3 bg-slate-100 rounded w-2/3" />
                <div className="h-8 bg-slate-100 rounded w-full mt-2" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredListings.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-12 text-center">
          <Inbox size={36} className="mx-auto text-slate-300 mb-3" />
          <h3 className="text-base font-bold text-slate-800">
            {workspaceMode === 'queue'
              ? 'No items in this review queue view'
              : 'No matching Jiji listings found'}
          </h3>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            {workspaceMode === 'queue'
              ? 'Select products from the Browse Jiji Feeds tab to queue them for review.'
              : 'Try adjusting your search or filter criteria, or load more listings from Jiji.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredListings.map((item) => {
            const isApproved =
              item.existingReviewStatus === 'approved' || Boolean(item.existingProductId)
            const isSelected = selectedIds.has(item.externalId)
            const thumb = item.imageUrls[0] || null
            const isOpening = openingId === item.externalId

            return (
              <div
                key={item.externalId}
                className={`bg-white rounded-xl border overflow-hidden shadow-sm transition-all flex flex-col ${
                  isSelected
                    ? 'border-[#5f63f2] ring-2 ring-[#5f63f2]/20'
                    : 'border-slate-200/80 hover:border-slate-300'
                }`}
              >
                {/* Image Header + Checkbox + Status */}
                <div
                  className="relative h-44 bg-slate-50 border-b border-slate-100 flex items-center justify-center overflow-hidden"
                  style={{ height: '176px', minHeight: '176px' }}
                >
                  {thumb && !failedThumbIds.has(item.externalId) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={toAdminImageProxyUrl(thumb)}
                      alt={item.title}
                      className="w-full h-full object-contain p-2 cursor-pointer"
                      style={{ maxHeight: '176px' }}
                      loading="lazy"
                      onClick={() => handleOpenReview(item)}
                      onError={() =>
                        setFailedThumbIds((prev) => new Set(prev).add(item.externalId))
                      }
                    />
                  ) : (
                    <div
                      onClick={() => handleOpenReview(item)}
                      className="text-xs text-slate-400 cursor-pointer"
                    >
                      {thumb ? 'Image Preview Unavailable' : 'No Image'}
                    </div>
                  )}

                  {workspaceMode === 'browse' && (
                    <button
                      type="button"
                      disabled={isApproved}
                      onClick={() => toggleSelectItem(item.externalId)}
                      title={isApproved ? 'Already imported' : 'Select listing'}
                      className="absolute top-2.5 left-2.5 p-1 rounded-md bg-white/95 shadow-sm border border-slate-200 disabled:opacity-50"
                    >
                      {isSelected ? (
                        <CheckSquare size={18} className="text-[#5f63f2]" />
                      ) : (
                        <Square size={18} className="text-slate-400" />
                      )}
                    </button>
                  )}

                  <div className="absolute top-2.5 right-2.5">
                    <ReviewStatusBadge status={item.existingReviewStatus} />
                  </div>

                  {item.imageUrls.length > 1 && (
                    <span className="absolute bottom-2 right-2 text-[10px] font-bold bg-slate-900/75 text-white px-2 py-0.5 rounded-full">
                      {item.imageUrls.length} photos
                    </span>
                  )}
                </div>

                {/* Card Body */}
                <div className="p-3.5 flex flex-col flex-1 gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenReview(item)}
                    className="text-left text-sm font-bold text-slate-900 hover:text-[#5f63f2] line-clamp-2 leading-snug"
                  >
                    {item.title}
                  </button>

                  <div className="text-base font-extrabold text-amber-600">
                    {formatEtbDisplay(item.price, item.priceTitle)}
                  </div>

                  <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                    {item.subcategoryName && (
                      <span className="inline-flex items-center gap-1 bg-slate-100 px-2 py-0.5 rounded-md font-medium">
                        <Tag size={11} className="text-slate-400" />
                        {item.subcategoryName}
                      </span>
                    )}
                    {item.condition && (
                      <span className="inline-flex items-center bg-blue-50 text-blue-700 px-2 py-0.5 rounded-md font-medium">
                        {item.condition}
                      </span>
                    )}
                  </div>

                  {item.location && (
                    <div className="text-xs text-slate-500 flex items-center gap-1 truncate">
                      <MapPin size={12} className="shrink-0 text-slate-400" />
                      <span className="truncate">{item.location}</span>
                    </div>
                  )}

                  {item.sellerName && (
                    <div className="text-xs text-slate-600 flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className="inline-flex items-center gap-1 truncate font-medium">
                        <UserIcon size={12} className="shrink-0 text-slate-400" />
                        <span className="truncate">{item.sellerName}</span>
                      </span>
                      {item.sellerRating !== null && (
                        <span className="inline-flex items-center gap-0.5 text-amber-600 font-bold shrink-0">
                          <Star size={11} className="fill-amber-400 text-amber-400" />
                          {item.sellerRating}
                        </span>
                      )}
                    </div>
                  )}

                  {item.sellerPhone && (
                    <div className="text-[11px] font-semibold text-emerald-700 flex items-center gap-1">
                      <Phone size={11} className="shrink-0" />
                      <span>{item.sellerPhone}</span>
                    </div>
                  )}

                  {/* Card Footer Actions */}
                  <div className="mt-auto pt-2.5 border-t border-slate-100 flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isOpening || migrationMissing}
                      onClick={() => handleOpenReview(item)}
                      style={{ backgroundColor: '#5f63f2', color: '#ffffff', padding: '0.5rem 0.75rem' }}
                      className="admin-btn admin-btn-primary flex-1 text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Eye size={14} />
                      {isOpening
                        ? 'Opening...'
                        : isApproved
                          ? 'View Import'
                          : 'Review & Edit'}
                    </button>
                    <a
                      href={item.externalUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open original Jiji listing"
                      className="p-2 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors"
                    >
                      <ExternalLink size={14} />
                    </a>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Pagination Load More */}
      {workspaceMode === 'browse' && nextUrl && sourceMode === 'live' && (
        <div className="flex flex-col items-center gap-2 pt-2">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => loadFeedPage(activeFeed, { append: true, nextUrl })}
            className="px-6 py-2.5 rounded-xl bg-white border border-slate-300 hover:border-[#5f63f2] hover:text-[#5f63f2] text-slate-700 text-sm font-bold shadow-sm flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            <ChevronDown size={16} />
            {loadingMore ? 'Loading more Jiji listings...' : 'Load More Listings'}
          </button>
          {reportedTotalPages !== null && (
            <span className="text-[11px] text-slate-400">
              Page {currentPage} of {reportedTotalPages.toLocaleString()} reported by source
            </span>
          )}
        </div>
      )}

      {/* Queue Confirmation Dialog */}
      {showQueueConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Queue Selected Listings for Review?</h3>
            <p className="text-sm text-slate-600">
              You are queuing <strong>{selectedIds.size}</strong> listing(s) into the admin review
              queue (<strong>Awaiting Review</strong>). They will <strong>not</strong> be published
              to KelalShop until you review and explicitly approve each product.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={queuing}
                onClick={() => setShowQueueConfirm(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={queuing}
                onClick={handleConfirmQueueSelected}
                style={{ backgroundColor: '#5f63f2', color: '#ffffff' }}
                className="admin-btn admin-btn-primary px-4 py-2 rounded-lg bg-[#5f63f2] hover:bg-[#4a4eb8] text-white text-sm font-bold disabled:opacity-50"
              >
                {queuing ? 'Queuing...' : 'Confirm & Queue'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* JSON Upload / Paste Fallback Modal */}
      {showJsonModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-2xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Jiji JSON Upload / Paste Fallback</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload or paste a captured JSON response from <code className="bg-slate-100 px-1 rounded">/api_web/v1/listing</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowJsonModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="px-3.5 py-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer flex items-center gap-1.5">
                <Upload size={14} />
                Choose .txt / .json File
                <input
                  type="file"
                  accept=".json,.txt,application/json,text/plain"
                  onChange={handleJsonFilePick}
                  className="hidden"
                />
              </label>
              <span className="text-xs text-slate-400">
                Target feed category: <strong>{activeFeed}</strong>
              </span>
            </div>

            <textarea
              rows={10}
              value={rawJsonInput}
              onChange={(e) => setRawJsonInput(e.target.value)}
              placeholder='Paste Jiji JSON response here (must include "adverts_list": { "adverts": [...] })'
              className="w-full rounded-xl border border-slate-200 p-3 text-xs font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#5f63f2]/30"
            />

            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowJsonModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={jsonUploading || !rawJsonInput.trim()}
                onClick={handleJsonFallbackSubmit}
                style={{ backgroundColor: '#5f63f2', color: '#ffffff' }}
                className="admin-btn admin-btn-primary px-4 py-2 rounded-lg bg-[#5f63f2] hover:bg-[#4a4eb8] text-white text-sm font-bold disabled:opacity-50"
              >
                {jsonUploading ? 'Parsing...' : 'Load Listings from JSON'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
