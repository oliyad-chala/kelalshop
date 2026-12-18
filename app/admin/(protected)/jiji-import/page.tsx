import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { isAdminRole } from '@/lib/utils/admin-roles'
import { getJijiImportStats, getQueuedJijiListings } from '@/lib/actions/jiji-import'
import { JijiImportClient } from '@/components/admin/jiji-import/JijiImportClient'
import type { ExternalImportRecord } from '@/lib/jiji/types'
import type { JijiImportStats } from '@/lib/actions/jiji-import'

export const metadata = {
  title: 'Jiji Product Import | Admin',
}

export const dynamic = 'force-dynamic'

export default async function JijiImportPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/admin/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (!isAdminRole(profile?.role)) {
    redirect('/admin/dashboard')
  }

  let initialStats: JijiImportStats = {
    awaitingReview: 0,
    draft: 0,
    approved: 0,
    rejected: 0,
    totalQueued: 0,
  }
  let initialQueued: ExternalImportRecord[] = []
  let migrationMissing = false

  try {
    const [stats, queued] = await Promise.all([
      getJijiImportStats(),
      getQueuedJijiListings('all'),
    ])
    initialStats = stats
    initialQueued = queued
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err || '')
    if (msg.includes('external_import_listings') || msg.includes('does not exist') || msg.includes('relation')) {
      migrationMissing = true
    } else {
      console.error('[JijiImportPage] Failed to load queued items:', err)
    }
  }

  return (
    <div className="fade-in">
      <div className="page-header">
        <div>
          <h1 className="section-title">Jiji Product Import</h1>
          <p className="section-subtitle">
            Browse Jiji Ethiopia feeds, select candidate items, and review/edit before approving to KelalShop.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <span className="admin-badge badge-pending">{initialStats.awaitingReview} Awaiting Review</span>
          <span className="admin-badge badge-open">{initialStats.draft} Drafts</span>
          <span className="admin-badge badge-verified">{initialStats.approved} Approved</span>
          <span className="admin-badge badge-danger">{initialStats.rejected} Rejected</span>
        </div>
      </div>

      {migrationMissing && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-bold mb-1">Database Migration Required</p>
          <p>
            The <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">external_import_listings</code> table
            was not found. Run <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono text-xs">supabase/migration_jiji_import.sql</code> in
            your Supabase SQL Editor before queuing or approving Jiji listings.
          </p>
        </div>
      )}

      <JijiImportClient
        initialStats={initialStats}
        initialQueued={initialQueued}
        migrationMissing={migrationMissing}
      />
    </div>
  )
}
