import { describe, expect, it } from 'vitest'
import { proxiedUrl } from './client'

const SB = 'https://abc123.supabase.co'
const ORIGIN = 'https://crm.example.com'

describe('proxiedUrl', () => {
  it('routes Supabase HTTP calls through the same-origin proxy', () => {
    expect(proxiedUrl(`${SB}/auth/v1/signup`, SB, ORIGIN)).toBe(`${ORIGIN}/supabase/auth/v1/signup`)
    expect(proxiedUrl(`${SB}/rest/v1/contacts?select=*&id=eq.1`, SB, ORIGIN)).toBe(
      `${ORIGIN}/supabase/rest/v1/contacts?select=*&id=eq.1`,
    )
  })

  it('tolerates a trailing slash on the configured URL', () => {
    expect(proxiedUrl(`${SB}/storage/v1/object/x`, `${SB}/`, ORIGIN)).toBe(`${ORIGIN}/supabase/storage/v1/object/x`)
  })

  it('leaves other hosts alone, including look-alike prefixes', () => {
    expect(proxiedUrl('https://example.com/api', SB, ORIGIN)).toBe('https://example.com/api')
    expect(proxiedUrl('https://abc123.supabase.co.evil.com/x', SB, ORIGIN)).toBe(
      'https://abc123.supabase.co.evil.com/x',
    )
  })
})
