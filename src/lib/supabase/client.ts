import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'

// Singleton instance — one client shared across the whole browser session.
// Creating multiple clients causes auth-lock contention ("Lock was released
// because another request stole it") and intermittent fetch failures.
let browserClient: SupabaseClient | undefined

/**
 * With NEXT_PUBLIC_SUPABASE_PROXY=true, map a request for the Supabase
 * project URL onto the same-origin `/supabase` proxy (see the rewrite in
 * next.config.ts). Anything else is returned unchanged. Pure — tested.
 */
export function proxiedUrl(url: string, supabaseUrl: string, origin: string): string {
  const base = supabaseUrl.replace(/\/+$/, '')
  if (url === base || url.startsWith(`${base}/`)) return `${origin}/supabase${url.slice(base.length)}`
  return url
}

function proxyFetch(supabaseUrl: string): typeof fetch {
  return (input, init) => {
    const origin = window.location.origin
    if (typeof input === 'string') return fetch(proxiedUrl(input, supabaseUrl, origin), init)
    if (input instanceof URL) return fetch(proxiedUrl(input.href, supabaseUrl, origin), init)
    const target = proxiedUrl(input.url, supabaseUrl, origin)
    return fetch(target === input.url ? input : new Request(target, input), init)
  }
}

export function createClient() {
  if (browserClient) return browserClient

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!
  // The project URL itself stays the same, so the auth cookie name the
  // server reads (`sb-<ref>-auth-token`) and the Realtime WebSocket URL
  // are unchanged; only HTTP calls are routed through our own domain.
  const proxy = process.env.NEXT_PUBLIC_SUPABASE_PROXY === 'true'

  browserClient = createBrowserClient(
    url,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    proxy ? { global: { fetch: proxyFetch(url) } } : undefined,
  )

  return browserClient
}
