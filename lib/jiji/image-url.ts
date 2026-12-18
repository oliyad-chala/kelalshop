import { NextResponse } from 'next/server'

const ALLOWED_IMAGE_SUFFIX = '.jijistatic.com'
const ALLOWED_IMAGE_HOST = 'jijistatic.com'

export function isAllowedJijiImageUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return null
    const host = parsed.hostname.toLowerCase()
    if (host !== ALLOWED_IMAGE_HOST && !host.endsWith(ALLOWED_IMAGE_SUFFIX)) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export async function proxyJijiImage(
  rawUrl: string,
  cacheControl: string
): Promise<NextResponse> {
  const targetUrl = isAllowedJijiImageUrl(rawUrl)
  if (!targetUrl) {
    return NextResponse.json(
      { error: 'Invalid or disallowed Jiji image URL.' },
      { status: 400 }
    )
  }

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(7000),
    })

    if (!upstream.ok) {
      return NextResponse.json(
        { error: `Image server returned HTTP ${upstream.status}` },
        { status: 502 }
      )
    }

    const contentType = upstream.headers.get('content-type') || ''
    if (!contentType.toLowerCase().startsWith('image/')) {
      return NextResponse.json(
        { error: 'Upstream resource is not an image.' },
        { status: 502 }
      )
    }

    const buffer = await upstream.arrayBuffer()
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': cacheControl,
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch Jiji image'
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
