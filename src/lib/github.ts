// Pure logic + a small GitHub REST client for the profile viewer.
// Everything except `fetchProfile` is side-effect free and unit-tested.

export interface Profile {
  login: string
  name: string | null
  bio: string | null
  avatarUrl: string
  htmlUrl: string
  followers: number
  following: number
  publicRepos: number
  location: string | null
  company: string | null
  blog: string | null
  createdAt: string | null
}

export interface Repo {
  id: number
  name: string
  description: string | null
  language: string | null
  stars: number
  forks: number
  htmlUrl: string
  updatedAt: string
  fork: boolean
  archived: boolean
  topics: string[]
}

export type SortKey = 'stars' | 'forks' | 'updated'

/** Sentinel filter value for repositories with no detected language. */
export const NO_LANGUAGE = '__none__'

export const MAX_REPO_PAGES = 3
export const REPOS_PER_PAGE = 100

// ---------------------------------------------------------------------------
// Validation / mapping of raw API payloads
// ---------------------------------------------------------------------------

/** GitHub usernames: 1-39 chars, alphanumeric or single hyphens, no leading/trailing hyphen. */
export function isValidUsername(value: string): boolean {
  const name = value.trim()
  return (
    name.length >= 1 &&
    name.length <= 39 &&
    /^[a-zA-Z0-9-]+$/.test(name) &&
    !name.startsWith('-') &&
    !name.endsWith('-') &&
    !name.includes('--')
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Normalise a blog/website field into an https URL, or null if unusable. */
export function normalizeBlogUrl(blog: string | null): string | null {
  if (!blog) return null
  const trimmed = blog.trim()
  if (!trimmed) return null
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(withScheme)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

export function mapProfile(raw: unknown): Profile | null {
  if (!isRecord(raw)) return null
  const login = str(raw.login)
  const avatarUrl = str(raw.avatar_url)
  const htmlUrl = str(raw.html_url)
  if (!login || !avatarUrl || !htmlUrl) return null
  return {
    login,
    name: str(raw.name),
    bio: str(raw.bio),
    avatarUrl,
    htmlUrl,
    followers: num(raw.followers),
    following: num(raw.following),
    publicRepos: num(raw.public_repos),
    location: str(raw.location),
    company: str(raw.company),
    blog: normalizeBlogUrl(str(raw.blog)),
    createdAt: str(raw.created_at),
  }
}

export function mapRepo(raw: unknown): Repo | null {
  if (!isRecord(raw)) return null
  const name = str(raw.name)
  const htmlUrl = str(raw.html_url)
  if (typeof raw.id !== 'number' || !name || !htmlUrl) return null
  return {
    id: raw.id,
    name,
    description: str(raw.description),
    language: str(raw.language),
    stars: num(raw.stargazers_count),
    forks: num(raw.forks_count),
    htmlUrl,
    updatedAt: str(raw.updated_at) ?? '',
    fork: raw.fork === true,
    archived: raw.archived === true,
    topics: Array.isArray(raw.topics)
      ? raw.topics.filter((t): t is string => typeof t === 'string')
      : [],
  }
}

export function mapRepos(raw: unknown): Repo[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<number>()
  const repos: Repo[] = []
  for (const item of raw) {
    const repo = mapRepo(item)
    if (repo && !seen.has(repo.id)) {
      seen.add(repo.id)
      repos.push(repo)
    }
  }
  return repos
}

// ---------------------------------------------------------------------------
// Sorting, filtering, language stats
// ---------------------------------------------------------------------------

export function sortRepos(repos: readonly Repo[], key: SortKey): Repo[] {
  const byName = (a: Repo, b: Repo) => a.name.localeCompare(b.name)
  return [...repos].sort((a, b) => {
    let diff = 0
    if (key === 'stars') diff = b.stars - a.stars || b.forks - a.forks
    else if (key === 'forks') diff = b.forks - a.forks || b.stars - a.stars
    else diff = Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '')
    return diff || byName(a, b)
  })
}

/** `language === null` means "all languages". */
export function filterByLanguage(repos: readonly Repo[], language: string | null): Repo[] {
  if (language === null) return [...repos]
  if (language === NO_LANGUAGE) return repos.filter((r) => r.language === null)
  return repos.filter((r) => r.language === language)
}

export interface LanguageStat {
  /** Language name, or NO_LANGUAGE for repos with none detected. */
  language: string
  count: number
  /** Share of the given repos, 0-1. */
  share: number
}

export function languageStats(repos: readonly Repo[]): LanguageStat[] {
  if (repos.length === 0) return []
  const counts = new Map<string, number>()
  for (const repo of repos) {
    const key = repo.language ?? NO_LANGUAGE
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([language, count]) => ({ language, count, share: count / repos.length }))
    .sort((a, b) => b.count - a.count || a.language.localeCompare(b.language))
}

export function languageLabel(language: string): string {
  return language === NO_LANGUAGE ? 'No language' : language
}

// ---------------------------------------------------------------------------
// Rate limit + error classification
// ---------------------------------------------------------------------------

export interface RateLimit {
  limit: number | null
  remaining: number | null
  /** Epoch milliseconds when the window resets, if reported. */
  resetAt: number | null
}

type HeaderGetter = (name: string) => string | null

function headerNumber(get: HeaderGetter, name: string): number | null {
  const value = get(name)
  if (value === null) return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function parseRateLimit(get: HeaderGetter): RateLimit {
  const resetSeconds = headerNumber(get, 'x-ratelimit-reset')
  return {
    limit: headerNumber(get, 'x-ratelimit-limit'),
    remaining: headerNumber(get, 'x-ratelimit-remaining'),
    resetAt: resetSeconds === null ? null : resetSeconds * 1000,
  }
}

export type GitHubErrorKind = 'not-found' | 'rate-limit' | 'bad-token' | 'http' | 'network'

export class GitHubError extends Error {
  readonly kind: GitHubErrorKind
  readonly status: number | null
  readonly resetAt: number | null

  constructor(kind: GitHubErrorKind, message: string, status: number | null = null, resetAt: number | null = null) {
    super(message)
    this.name = 'GitHubError'
    this.kind = kind
    this.status = status
    this.resetAt = resetAt
  }
}

export function formatResetTime(resetAt: number, now: number = Date.now()): string {
  const minutes = Math.max(1, Math.ceil((resetAt - now) / 60_000))
  const clock = new Date(resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return `Resets at ${clock} (in about ${minutes} min).`
}

/**
 * Turn an HTTP failure into a user-facing error. GitHub signals rate limiting
 * with 403/429 plus `x-ratelimit-remaining: 0` (primary) or a `retry-after`
 * header (secondary), so a bare 403 is not automatically a rate limit.
 */
export function classifyHttpError(
  status: number,
  getHeader: HeaderGetter,
  username: string,
  now: number = Date.now(),
): GitHubError {
  const rate = parseRateLimit(getHeader)
  const retryAfter = headerNumber(getHeader, 'retry-after')
  const resetAt = rate.resetAt ?? (retryAfter === null ? null : now + retryAfter * 1000)
  const rateLimited =
    status === 429 || (status === 403 && (rate.remaining === 0 || retryAfter !== null))

  if (status === 404) {
    return new GitHubError('not-found', `No GitHub user named "${username}". Check the spelling and try again.`, status)
  }
  if (status === 401) {
    return new GitHubError(
      'bad-token',
      'GitHub rejected the saved token (401). It may be expired or revoked — clear it in Settings or replace it.',
      status,
    )
  }
  if (rateLimited) {
    const when = resetAt === null ? '' : ` ${formatResetTime(resetAt, now)}`
    return new GitHubError(
      'rate-limit',
      `GitHub API rate limit reached.${when} Adding a personal access token in Settings raises the limit.`,
      status,
      resetAt,
    )
  }
  if (status === 403) {
    return new GitHubError('http', 'GitHub refused the request (403). This can happen with an invalid token or abuse detection.', status)
  }
  return new GitHubError('http', `GitHub API error (${status}). Please try again in a moment.`, status)
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

export interface ProfileResult {
  profile: Profile
  repos: Repo[]
  /** True when the user has more public repos than were fetched. */
  truncated: boolean
  rateLimit: RateLimit
}

export interface FetchProfileOptions {
  /** Optional personal access token. Sent only to api.github.com, never logged. */
  token?: string | null
  signal?: AbortSignal
  fetchFn?: typeof fetch
  maxPages?: number
  perPage?: number
}

const API_BASE = 'https://api.github.com'

function headersFor(token: string | null | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

async function getJson(
  url: string,
  username: string,
  opts: FetchProfileOptions,
): Promise<{ data: unknown; rateLimit: RateLimit }> {
  const fetchFn = opts.fetchFn ?? fetch
  let response: Response
  try {
    response = await fetchFn(url, { headers: headersFor(opts.token), signal: opts.signal })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    throw new GitHubError('network', 'Could not reach the GitHub API. Check your connection and try again.')
  }
  const getHeader: HeaderGetter = (name) => response.headers.get(name)
  const rateLimit = parseRateLimit(getHeader)
  if (!response.ok) throw classifyHttpError(response.status, getHeader, username)
  let data: unknown
  try {
    data = await response.json()
  } catch {
    throw new GitHubError('http', 'GitHub returned an unreadable response. Please try again.', response.status)
  }
  return { data, rateLimit }
}

/**
 * Fetch a profile, then page through its public repositories
 * (100 per page, up to MAX_REPO_PAGES pages). `truncated` reports honestly
 * when the account has more repos than that cap.
 */
export async function fetchProfile(username: string, opts: FetchProfileOptions = {}): Promise<ProfileResult> {
  const name = username.trim()
  if (!isValidUsername(name)) {
    throw new GitHubError('not-found', `"${name}" is not a valid GitHub username.`)
  }
  const encoded = encodeURIComponent(name)
  const { data, rateLimit: profileRate } = await getJson(`${API_BASE}/users/${encoded}`, name, opts)
  const profile = mapProfile(data)
  if (!profile) throw new GitHubError('http', 'GitHub returned an unexpected profile response.')

  const perPage = opts.perPage ?? REPOS_PER_PAGE
  const maxPages = opts.maxPages ?? MAX_REPO_PAGES
  const repos: Repo[] = []
  let rateLimit = profileRate
  let lastPageFull = false
  for (let page = 1; page <= maxPages; page += 1) {
    const url = `${API_BASE}/users/${encoded}/repos?sort=updated&per_page=${perPage}&page=${page}`
    const { data: pageData, rateLimit: pageRate } = await getJson(url, name, opts)
    rateLimit = pageRate
    const batch = mapRepos(pageData)
    repos.push(...batch)
    lastPageFull = Array.isArray(pageData) && pageData.length >= perPage
    if (!lastPageFull) break
  }

  // Pages can overlap if repos change mid-pagination; keep the first copy.
  const deduped = [...new Map(repos.map((r) => [r.id, r])).values()]

  return {
    profile,
    repos: deduped,
    truncated: lastPageFull && deduped.length < profile.publicRepos,
    rateLimit,
  }
}
