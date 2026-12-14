// Shareable `?user=` links and the recent-searches list.
// Pure helpers only — the URL bar and localStorage are touched in App.tsx,
// so everything here is unit-testable without a DOM.

import { isValidUsername } from './github'

/** How many successful searches are remembered as shortcuts. */
export const RECENT_SEARCH_LIMIT = 5

/**
 * Read the `user` query parameter from a search string (with or without the
 * leading `?`). Returns the trimmed value, or null when the parameter is
 * absent or blank. Validity is the caller's check (`isValidUsername`), so an
 * invalid shared link can be reported instead of silently ignored.
 */
export function parseUserParam(search: string): string | null {
  const value = new URLSearchParams(search).get('user')?.trim()
  return value ? value : null
}

/**
 * Return a new search string with `user` set to `username` (or removed when
 * null/blank), preserving any other parameters already present. The result
 * includes the leading `?`, or is empty when no parameters remain.
 */
export function withUserParam(search: string, username: string | null): string {
  const params = new URLSearchParams(search)
  const name = username?.trim()
  if (name) params.set('user', name)
  else params.delete('user')
  const query = params.toString()
  return query ? `?${query}` : ''
}

/**
 * Add a successful search to the front of the recent list: de-duplicated
 * case-insensitively (GitHub logins are case-insensitive, the newest casing
 * wins), capped at RECENT_SEARCH_LIMIT, input not mutated. Invalid names
 * leave the list unchanged — only successful searches belong here.
 */
export function addRecentSearch(recent: readonly string[], username: string): string[] {
  const name = username.trim()
  if (!isValidUsername(name)) return [...recent]
  const rest = recent.filter((entry) => entry.toLowerCase() !== name.toLowerCase())
  return [name, ...rest].slice(0, RECENT_SEARCH_LIMIT)
}

/**
 * Parse the persisted recent list. Anything unexpected — missing value,
 * broken JSON, non-array, non-string or invalid entries, duplicates —
 * degrades to a clean list instead of throwing.
 */
export function parseRecentSearches(raw: string | null): string[] {
  if (!raw) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const seen = new Set<string>()
  const clean: string[] = []
  for (const entry of parsed) {
    if (typeof entry !== 'string') continue
    const name = entry.trim()
    if (!isValidUsername(name) || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    clean.push(name)
    if (clean.length === RECENT_SEARCH_LIMIT) break
  }
  return clean
}
