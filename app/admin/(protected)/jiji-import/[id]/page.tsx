import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAdminRole } from '@/lib/utils/admin-roles'
import { JijiReviewClient } from '@/components/admin/jiji-import/JijiReviewClient'
import type { ExternalImportRecord } from '@/lib/jiji/types'

export const metadata = {
  title: 'Review Jiji Import | Admin',
}

export const dynamic = 'force-dynamic'

export default async function JijiImportReviewPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/admin/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('id, full_name, phone, role')
    .eq('id', user.id)
    .single()

  if (!isAdminRole(profile?.role)) {
    redirect('/admin/dashboard')
  }

  const admin = createAdminClient()

  const [{ data: importRow }, { data: categories }, { data: shoppers }] = await Promise.all([
    admin.from('external_import_listings').select('*').eq('id', id).maybeSingle(),
    admin.from('categories').select('id, name, slug').order('name'),
    admin
      .from('shopper_profiles')
      .select('id, business_name, verification_status, profiles!inner(id, full_name, phone)')
      .eq('verification_status', 'verified')
      .order('created_at', { ascending: false }),
  ])

  if (!importRow) {
    notFound()
  }

  const sellerOptions: Array<{ id: string; label: string; phone: string | null }> = [
    {
      id: user.id,
      label: `${profile?.full_name || 'Current Admin'} (Admin Account)`,
      phone: profile?.phone || null,
    },
  ]

  type ShopperProfileJoinRow = {
    id: string
    business_name?: string | null
    profiles?:
      | { id: string; full_name?: string | null; phone?: string | null }
      | Array<{ id: string; full_name?: string | null; phone?: string | null }>
      | null
  }

  for (const s of (shoppers ?? []) as unknown as ShopperProfileJoinRow[]) {
    const p = Array.isArray(s.profiles) ? s.profiles[0] : s.profiles
    if (!p?.id || p.id === user.id) continue
    sellerOptions.push({
      id: p.id,
      label: s.business_name
        ? `${s.business_name} (${p.full_name || 'Verified Seller'})`
        : `${p.full_name || 'Verified Seller'}`,
      phone: p.phone || null,
    })
  }

  return (
    <div className="fade-in max-w-6xl">
      <JijiReviewClient
        record={importRow as ExternalImportRecord}
        categories={(categories ?? []) as Array<{ id: string; name: string; slug: string }>}
        sellerOptions={sellerOptions}
      />
    </div>
  )
}
