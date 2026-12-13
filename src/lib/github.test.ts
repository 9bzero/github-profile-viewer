import { describe, expect, it, vi } from 'vitest'
import {
  GitHubError,
  NO_LANGUAGE,
  classifyHttpError,
  fetchProfile,
  filterByLanguage,
  isValidUsername,
  languageStats,
  mapProfile,
  mapRepos,
  normalizeBlogUrl,
  parseRateLimit,
  sortRepos,
  type Repo,
} from './github'

function repo(partial: Partial<Repo> & { id: number; name: string }): Repo {
  return {
    description: null,
    language: null,
    stars: 0,
    forks: 0,
    htmlUrl: `https://github.com/x/${partial.name}`,
    updatedAt: '2026-01-01T00:00:00Z',
    fork: false,
    archived: false,
    topics: [],
    ...partial,
  }
}

const sample: Repo[] = [
  repo({ id: 1, name: 'alpha', language: 'TypeScript', stars: 10, forks: 2, updatedAt: '2026-01-03T00:00:00Z' }),
  repo({ id: 2, name: 'beta', language: 'Python', stars: 50, forks: 1, updatedAt: '2026-01-01T00:00:00Z' }),
  repo({ id: 3, name: 'gamma', language: 'TypeScript', stars: 10, forks: 9, updatedAt: '2026-01-02T00:00:00Z' }),
  repo({ id: 4, name: 'delta', language: null, stars: 0, forks: 0, updatedAt: '2026-01-04T00:00:00Z' }),
]

describe('isValidUsername', () => {
  it('accepts normal usernames', () => {
    expect(isValidUsername('9bzero')).toBe(true)
    expect(isValidUsername('octo-cat')).toBe(true)
    expect(isValidUsername('a')).toBe(true)
  })
  it('rejects invalid usernames', () => {
    for (const bad of ['', '-abc', 'abc-', 'a--b', 'a b', 'a/b', 'x'.repeat(40), 'üser']) {
      expect(isValidUsername(bad)).toBe(false)
    }
  })
})

describe('sortRepos', () => {
  it('sorts by stars, breaking ties by forks then name, without mutating input', () => {
    const sorted = sortRepos(sample, 'stars')
    expect(sorted.map((r) => r.name)).toEqual(['beta', 'gamma', 'alpha', 'delta'])
    expect(sample.map((r) => r.name)).toEqual(['alpha', 'beta', 'gamma', 'delta'])
  })
  it('sorts by forks', () => {
    expect(sortRepos(sample, 'forks').map((r) => r.name)).toEqual(['gamma', 'alpha', 'beta', 'delta'])
  })
  it('sorts by last updated, newest first', () => {
    expect(sortRepos(sample, 'updated').map((r) => r.name)).toEqual(['delta', 'alpha', 'gamma', 'beta'])
  })
})

describe('filterByLanguage', () => {
  it('returns everything for null', () => {
    expect(filterByLanguage(sample, null)).toHaveLength(4)
  })
  it('filters to one language', () => {
    expect(filterByLanguage(sample, 'TypeScript').map((r) => r.name)).toEqual(['alpha', 'gamma'])
  })
  it('filters to repos with no language via the sentinel', () => {
    expect(filterByLanguage(sample, NO_LANGUAGE).map((r) => r.name)).toEqual(['delta'])
  })
})

describe('languageStats', () => {
  it('counts languages including none, sorted by count', () => {
    const stats = languageStats(sample)
    expect(stats[0]).toEqual({ language: 'TypeScript', count: 2, share: 0.5 })
    expect(stats.map((s) => s.language)).toContain(NO_LANGUAGE)
    expect(stats.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1)
  })
  it('is empty for no repos', () => {
    expect(languageStats([])).toEqual([])
  })
})

describe('mapping', () => {
  it('maps a profile and normalises the blog URL', () => {
    const profile = mapProfile({
      login: 'octocat', name: 'The Octocat', bio: 'hi', avatar_url: 'https://a/b.png',
      html_url: 'https://github.com/octocat', followers: 10, following: 3,
      public_repos: 8, location: 'San Francisco', company: '@github',
      blog: 'github.blog', created_at: '2011-01-25T18:44:36Z',
    })
    expect(profile?.location).toBe('San Francisco')
    expect(profile?.blog).toBe('https://github.blog/')
    expect(profile?.publicRepos).toBe(8)
  })
  it('rejects malformed profiles', () => {
    expect(mapProfile(null)).toBeNull()
    expect(mapProfile({ message: 'Not Found' })).toBeNull()
    expect(mapProfile({ login: 'x' })).toBeNull()
  })
  it('maps repos, dropping malformed and duplicate entries', () => {
    const repos = mapRepos([
      { id: 1, name: 'a', html_url: 'https://github.com/x/a', stargazers_count: 5, forks_count: 1, language: 'Go', updated_at: '2026-01-01T00:00:00Z', topics: ['cli', 42] },
      { id: 1, name: 'a-again', html_url: 'https://github.com/x/a' },
      { name: 'no-id', html_url: 'https://github.com/x/b' },
      'junk',
    ])
    expect(repos).toHaveLength(1)
    expect(repos[0].stars).toBe(5)
    expect(repos[0].topics).toEqual(['cli'])
  })
  it('returns [] for a non-array repo payload (e.g. an error body)', () => {
    expect(mapRepos({ message: 'API rate limit exceeded' })).toEqual([])
  })
  it('normalizeBlogUrl handles schemes and junk', () => {
    expect(normalizeBlogUrl('')).toBeNull()
    expect(normalizeBlogUrl(null)).toBeNull()
    expect(normalizeBlogUrl('https://example.com')).toBe('https://example.com/')
    expect(normalizeBlogUrl('javascript:alert(1)')).toBeNull()
  })
})

describe('rate limit + error classification', () => {
  const headers = (map: Record<string, string>) => (name: string) => map[name] ?? null

  it('parses rate-limit headers', () => {
    const rate = parseRateLimit(headers({
      'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '12', 'x-ratelimit-reset': '1700000000',
    }))
    expect(rate).toEqual({ limit: 60, remaining: 12, resetAt: 1700000000000 })
  })
  it('classifies 404 as not-found naming the user', () => {
    const err = classifyHttpError(404, headers({}), 'nobody-here')
    expect(err.kind).toBe('not-found')
    expect(err.message).toContain('nobody-here')
  })
  it('classifies 403 with remaining=0 as rate limit with reset time', () => {
    const now = 1700000000000
    const err = classifyHttpError(403, headers({
      'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(now / 1000 + 1800),
    }), 'octocat', now)
    expect(err.kind).toBe('rate-limit')
    expect(err.resetAt).toBe(now + 1800_000)
    expect(err.message).toContain('30 min')
  })
  it('classifies 429 with retry-after as rate limit', () => {
    const now = 1700000000000
    const err = classifyHttpError(429, headers({ 'retry-after': '120' }), 'octocat', now)
    expect(err.kind).toBe('rate-limit')
    expect(err.resetAt).toBe(now + 120_000)
  })
  it('does not call a bare 403 a rate limit', () => {
    expect(classifyHttpError(403, headers({ 'x-ratelimit-remaining': '40' }), 'octocat').kind).toBe('http')
  })
  it('classifies 401 as a bad token', () => {
    expect(classifyHttpError(401, headers({}), 'octocat').kind).toBe('bad-token')
  })
})

// --- fetchProfile with a stubbed fetch -------------------------------------

function jsonResponse(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  })
}

const rawProfile = {
  login: 'octocat', name: null, bio: null, avatar_url: 'https://a/b.png',
  html_url: 'https://github.com/octocat', followers: 1, following: 2,
  public_repos: 450, location: null, company: null, blog: '', created_at: null,
}

function rawRepo(id: number) {
  return {
    id, name: `repo-${id}`, description: null, language: 'TypeScript',
    stargazers_count: id, forks_count: 0, html_url: `https://github.com/octocat/repo-${id}`,
    updated_at: '2026-01-01T00:00:00Z', fork: false, archived: false, topics: [],
  }
}

describe('fetchProfile', () => {
  it('pages through repos up to the cap and reports truncation', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/repos')) {
        const page = Number(new URL(url).searchParams.get('page'))
        return jsonResponse(Array.from({ length: 100 }, (_, i) => rawRepo((page - 1) * 100 + i + 1)))
      }
      return jsonResponse(rawProfile, { headers: { 'x-ratelimit-remaining': '59', 'x-ratelimit-limit': '60' } })
    })
    const result = await fetchProfile('octocat', { fetchFn: fetchFn as unknown as typeof fetch })
    expect(result.repos).toHaveLength(300)
    expect(result.truncated).toBe(true) // 450 public repos, capped at 300 fetched
    expect(fetchFn).toHaveBeenCalledTimes(4) // profile + 3 pages
  })

  it('stops paging on a short page and is not truncated', async () => {
    const fetchFn = vi.fn(async (url: string) =>
      url.includes('/repos') ? jsonResponse([rawRepo(1), rawRepo(2)]) : jsonResponse({ ...rawProfile, public_repos: 2 }),
    )
    const result = await fetchProfile('octocat', { fetchFn: fetchFn as unknown as typeof fetch })
    expect(result.repos).toHaveLength(2)
    expect(result.truncated).toBe(false)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('sends the token only as an Authorization header to api.github.com', async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = []
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> })
      return url.includes('/repos') ? jsonResponse([]) : jsonResponse({ ...rawProfile, public_repos: 0 })
    })
    await fetchProfile('octocat', { token: 'test-token-value', fetchFn: fetchFn as unknown as typeof fetch })
    expect(seen.length).toBeGreaterThan(0)
    for (const call of seen) {
      expect(call.url.startsWith('https://api.github.com/')).toBe(true)
      expect(call.headers.Authorization).toBe('Bearer test-token-value')
    }
  })

  it('omits the Authorization header without a token', async () => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).Authorization).toBeUndefined()
      return url.includes('/repos') ? jsonResponse([]) : jsonResponse({ ...rawProfile, public_repos: 0 })
    })
    await fetchProfile('octocat', { fetchFn: fetchFn as unknown as typeof fetch })
  })

  it('throws a not-found GitHubError on 404', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ message: 'Not Found' }, { status: 404 }))
    await expect(fetchProfile('ghost-user', { fetchFn: fetchFn as unknown as typeof fetch }))
      .rejects.toMatchObject({ kind: 'not-found' })
  })

  it('rejects an invalid username before any request', async () => {
    const fetchFn = vi.fn()
    await expect(fetchProfile('a/b', { fetchFn: fetchFn as unknown as typeof fetch }))
      .rejects.toBeInstanceOf(GitHubError)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('propagates aborts so stale searches can be cancelled', async () => {
    const controller = new AbortController()
    const fetchFn = vi.fn(async (_url: string, init?: RequestInit) => {
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    await expect(fetchProfile('octocat', { signal: controller.signal, fetchFn: fetchFn as unknown as typeof fetch }))
      .rejects.toMatchObject({ name: 'AbortError' })
  })
})
