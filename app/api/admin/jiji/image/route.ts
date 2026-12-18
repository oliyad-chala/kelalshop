import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/actions/admin-access'
import { proxyJijiImage } from '@/lib/jiji/image-url'

export async function GET(request: NextRequest) {
  try {
    await requireAdmin()
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unauthorized'
    const status = msg.toLowerCase().includes('forbidden') ? 403 : 401
    return NextResponse.json({ error: msg }, { status })
  }

  const rawUrl = request.nextUrl.searchParams.get('url')?.trim() || ''
  return proxyJijiImage(rawUrl, 'private, max-age=86400')
}
