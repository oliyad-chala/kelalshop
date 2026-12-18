import { normalizeJijiListingResponse } from './parser'
import type { JijiFeedPageResult, JijiFeedSlug, JijiRawListingResponse } from './types'

const JIJI_LISTING_ENDPOINT = 'https://jiji.com.et/api_web/v1/listing'
const ALLOWED_FEED_SLUGS = new Set<JijiFeedSlug>(['electronics', 'fashion-and-beauty', 'shoes'])

export class JijiSourceError extends Error {
  status: number
  isRestricted: boolean

  constructor(message: string, status = 502, isRestricted = false) {
    super(message)
    this.name = 'JijiSourceError'
    this.status = status
    this.isRestricted = isRestricted
  }
}

/**
 * Validates that any pagination URL strictly targets Jiji Ethiopia's listing endpoint
 * (prevents SSRF if a manipulated URL is sent to the server route).
 */
export function resolveSafeJijiUrl(params: {
  slug: JijiFeedSlug
  page?: number
  nextUrl?: string | null
}): { targetUrl: string; resolvedPage: number } {
  if (!ALLOWED_FEED_SLUGS.has(params.slug)) {
    throw new JijiSourceError(`Unsupported Jiji category slug: ${params.slug}`, 400)
  }

  if (params.nextUrl && params.nextUrl.trim()) {
    let parsed: URL
    try {
      parsed = new URL(params.nextUrl.trim())
    } catch {
      throw new JijiSourceError('Invalid next_url pagination parameter.', 400)
    }

    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname !== 'jiji.com.et' ||
      parsed.pathname !== '/api_web/v1/listing'
    ) {
      throw new JijiSourceError('Untrusted pagination URL rejected.', 400)
    }

    const pageParam = Number(parsed.searchParams.get('page') || params.page || 1)
    return {
      targetUrl: parsed.toString(),
      resolvedPage: Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1,
    }
  }

  const page = params.page && Number.isFinite(params.page) && params.page > 0 ? Math.floor(params.page) : 1
  const url = new URL(JIJI_LISTING_ENDPOINT)
  url.searchParams.set('slug', params.slug)
  url.searchParams.set('init_page', 'true')
  url.searchParams.set('webp', 'true')
  url.searchParams.set('page', String(page))

  return { targetUrl: url.toString(), resolvedPage: page }
}

/**
 * Isolated server-only fetcher for Jiji Ethiopia `/api_web/v1/listing`.
 * Does NOT bypass anti-bot/CAPTCHA or retry in uncontrolled loops.
 */
export async function fetchJijiListingsPage(params: {
  slug: JijiFeedSlug
  page?: number
  nextUrl?: string | null
}): Promise<JijiFeedPageResult> {
  const { targetUrl, resolvedPage } = resolveSafeJijiUrl(params)

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 8000)

  let response: Response
  try {
    response = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      cache: 'no-store',
      signal: controller.signal,
    })
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new JijiSourceError(
        'Request to Jiji timed out after 12 seconds. You can retry or use the JSON Upload fallback.',
        504,
        false
      )
    }
    throw new JijiSourceError(
      'Unable to reach Jiji endpoint from the server. Use the JSON Upload fallback to import listings.',
      502,
      false
    )
  } finally {
    clearTimeout(timeout)
  }

  if (response.status === 403 || response.status === 429 || response.status === 503) {
    throw new JijiSourceError(
      `Jiji endpoint restricted access (HTTP ${response.status}). Please use the JSON Upload / Paste fallback instead.`,
      response.status,
      true
    )
  }

  if (!response.ok) {
    throw new JijiSourceError(
      `Jiji endpoint returned HTTP ${response.status}. Try again later or use JSON Upload.`,
      response.status,
      false
    )
  }

  const contentType = response.headers.get('content-type') || ''
  if (!contentType.includes('application/json')) {
    throw new JijiSourceError(
      'Jiji returned a non-JSON response (possible challenge or endpoint change). Use the JSON Upload fallback.',
      502,
      true
    )
  }

  let data: JijiRawListingResponse
  try {
    data = (await response.json()) as JijiRawListingResponse
  } catch {
    throw new JijiSourceError('Failed to parse JSON response from Jiji.', 502)
  }

  if (!data?.adverts_list || !Array.isArray(data.adverts_list.adverts)) {
    throw new JijiSourceError('Unexpected response structure from Jiji listing API.', 502)
  }

  return normalizeJijiListingResponse(data, {
    feedSlug: params.slug,
    page: resolvedPage,
    sourceMode: 'live',
  })
}
