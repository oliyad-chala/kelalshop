import { createClient as createSupabaseClient, type User } from '@supabase/supabase-js'
import type { Database } from '@/types/database.types'

// Service-role client — ONLY use in Server Actions/API routes, never expose to client
export function createAdminClient() {
  return createSupabaseClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  )
}

/**
 * Finds a Supabase Auth user by email across all paginated pages (not capped at the default 50).
 */
export async function findAuthUserByEmail(
  adminClient: ReturnType<typeof createAdminClient>,
  rawEmail: string
): Promise<{ user: User | null; error: string | null }> {
  const targetEmail = rawEmail.trim().toLowerCase()
  if (!targetEmail) {
    return { user: null, error: null }
  }

  const perPage = 200
  const maxPages = 50

  for (let page = 1; page <= maxPages; page++) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage })
    if (error) {
      return { user: null, error: error.message }
    }

    const users = data?.users ?? []
    const matched = users.find((u) => u.email?.toLowerCase() === targetEmail)
    if (matched) {
      return { user: matched, error: null }
    }

    if (users.length < perPage) {
      break
    }
  }

  return { user: null, error: null }
}
