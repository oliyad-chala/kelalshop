import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isAllowedJijiImageUrl, proxyJijiImage } from '@/lib/jiji/image-url'

export async function GET(request: NextRequest) {
  const productId = request.nextUrl.searchParams.get('productId')?.trim() || ''
  const rawUrl = request.nextUrl.searchParams.get('url')?.trim() || ''

  if (!productId || !isAllowedJijiImageUrl(rawUrl)) {
    return NextResponse.json({ error: 'Invalid image request.' }, { status: 400 })
  }

  const admin = createAdminClient()

  // Verify the image belongs to an approved public product before proxying it
  const { data: imageMatch } = await admin
    .from('product_images')
    .select('id, products!inner(id, approval_status)')
    .eq('product_id', productId)
    .eq('url', rawUrl)
    .eq('products.approval_status', 'approved')
    .limit(1)
    .maybeSingle()

  if (!imageMatch) {
    return NextResponse.json({ error: 'Image not found or not approved.' }, { status: 404 })
  }

  return proxyJijiImage(
    rawUrl,
    'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400'
  )
}
