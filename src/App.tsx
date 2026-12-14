import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import {
  GitHubError,
  MAX_REPO_PAGES,
  NO_LANGUAGE,
  REPOS_PER_PAGE,
  fetchProfile,
  filterByLanguage,
  isValidUsername,
  languageLabel,
  languageStats,
  sortRepos,
  type Profile,
  type RateLimit,
  type Repo,
  type SortKey,
} from './lib/github'
import {
  addRecentSearch,
  parseRecentSearches,
  parseUserParam,
  withUserParam,
} from './lib/share'

const TOKEN_STORAGE_KEY = 'github-profile-viewer:token'
const RECENT_STORAGE_KEY = 'github-profile-viewer:recent-searches'

const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: '#3178c6',
  JavaScript: '#f1e05a',
  Python: '#3572a5',
  Rust: '#dea584',
  Go: '#00add8',
  HTML: '#e34c26',
  CSS: '#563d7c',
  Java: '#b07219',
  'C++': '#f34b7d',
  C: '#a8b9cc',
  Ruby: '#701516',
  PHP: '#4f5d95',
  Swift: '#f05138',
  Kotlin: '#a97bff',
  Shell: '#89e051',
  Vue: '#41b883',
  Dart: '#00b4ab',
}

function languageColor(language: string | null): string {
  return (language && LANGUAGE_COLORS[language]) || '#64748b'
}

function loadToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

function loadRecentSearches(): string[] {
  try {
    return parseRecentSearches(localStorage.getItem(RECENT_STORAGE_KEY))
  } catch {
    return []
  }
}

function invalidUsernameMessage(name: string): string {
  return `"${name}" is not a valid GitHub username (letters, numbers and single hyphens, up to 39 characters).`
}

/** Reflect the searched user in the address bar so the link can be shared. */
function syncUserParam(name: string, mode: 'push' | 'replace') {
  const url = `${window.location.pathname}${withUserParam(window.location.search, name)}${window.location.hash}`
  if (mode === 'push') window.history.pushState(null, '', url)
  else window.history.replaceState(null, '', url)
}

function formatCount(value: number): string {
  return value.toLocaleString()
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? null
    : date.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })
}

export default function App() {
  // A shared link (?user=…) pre-fills the box and is searched on load; an
  // invalid value is reported immediately, without spending an API request.
  const [initialUser] = useState(() => parseUserParam(window.location.search))
  const [username, setUsername] = useState(initialUser ?? '9bzero')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [repos, setRepos] = useState<Repo[]>([])
  const [truncated, setTruncated] = useState(false)
  const [rateLimit, setRateLimit] = useState<RateLimit | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(() =>
    initialUser && !isValidUsername(initialUser) ? invalidUsernameMessage(initialUser) : '',
  )
  const [recentSearches, setRecentSearches] = useState<string[]>(loadRecentSearches)
  const [sortKey, setSortKey] = useState<SortKey>('stars')
  const [language, setLanguage] = useState<string | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [token, setToken] = useState<string>(loadToken)
  const [tokenDraft, setTokenDraft] = useState('')
  const [tokenSaved, setTokenSaved] = useState(false)

  // Cancels the previous search so a slow response can never overwrite a newer one.
  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => () => abortRef.current?.abort(), [])

  const stats = useMemo(() => languageStats(repos), [repos])
  const visibleRepos = useMemo(
    () => sortRepos(filterByLanguage(repos, language), sortKey),
    [repos, language, sortKey],
  )

  async function searchFor(rawName: string, urlMode: 'push' | 'replace' | 'none') {
    const name = rawName.trim()
    if (!name) {
      setError('Enter a GitHub username first.')
      return
    }
    if (!isValidUsername(name)) {
      // No API request for a name GitHub could never accept.
      setError(invalidUsernameMessage(name))
      return
    }
    if (urlMode !== 'none' && parseUserParam(window.location.search) !== name) {
      syncUserParam(name, urlMode)
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError('')
    try {
      const result = await fetchProfile(name, { token: token || null, signal: controller.signal })
      if (controller.signal.aborted) return
      setProfile(result.profile)
      setRepos(result.repos)
      setTruncated(result.truncated)
      setRateLimit(result.rateLimit)
      setLanguage(null)
      // Remember successful searches (canonical login casing) as shortcuts.
      setRecentSearches((previous) => {
        const next = addRecentSearch(previous, result.profile.login)
        try {
          localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next))
        } catch {
          // Storage unavailable — shortcuts just won't persist.
        }
        return next
      })
    } catch (caught) {
      if (controller.signal.aborted) return
      if (caught instanceof Error && caught.name === 'AbortError') return
      setError(caught instanceof GitHubError ? caught.message : 'Something went wrong. Please try again.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  function search(event: FormEvent) {
    event.preventDefault()
    void searchFor(username, 'push')
  }

  function searchRecent(name: string) {
    setUsername(name)
    void searchFor(name, 'push')
  }

  function clearRecentSearches() {
    try {
      localStorage.removeItem(RECENT_STORAGE_KEY)
    } catch {
      // Nothing to clear if storage is unavailable.
    }
    setRecentSearches([])
  }

  // Load a shared ?user= link automatically, exactly once (StrictMode-safe).
  const initialSearchDone = useRef(false)
  useEffect(() => {
    if (initialSearchDone.current) return
    initialSearchDone.current = true
    if (initialUser && isValidUsername(initialUser)) {
      void searchFor(initialUser, 'none')
    }
    // searchFor/initialUser are from the first render by design.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Back/forward: follow the user named in the URL.
  useEffect(() => {
    function onPopState() {
      const name = parseUserParam(window.location.search)
      if (!name) return
      setUsername(name)
      if (isValidUsername(name)) void searchFor(name, 'none')
      else setError(invalidUsernameMessage(name))
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
    // Re-register when the token changes so searches use the current one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  function saveToken() {
    const value = tokenDraft.trim()
    try {
      if (value) localStorage.setItem(TOKEN_STORAGE_KEY, value)
      else localStorage.removeItem(TOKEN_STORAGE_KEY)
    } catch {
      // Storage unavailable (private mode etc.) — keep it for this session only.
    }
    setToken(value)
    setTokenDraft('')
    setTokenSaved(true)
  }

  function clearToken() {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    } catch {
      // Nothing to clear if storage is unavailable.
    }
    setToken('')
    setTokenDraft('')
    setTokenSaved(false)
  }

  const joined = profile ? formatDate(profile.createdAt) : null

  return (
    <div className="page">
      <div className="container">
        <header className="header">
          <h1>GitHub Profile Viewer</h1>
          <p>Search any GitHub user and browse their profile and repositories.</p>
        </header>

        <form className="search" onSubmit={search}>
          <label className="visually-hidden" htmlFor="username">GitHub username</label>
          <input
            id="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="GitHub username…"
            autoComplete="off"
            spellCheck={false}
          />
          <button type="submit" className="primary">{loading ? 'Searching…' : 'Search'}</button>
          <button
            type="button"
            className="ghost"
            aria-expanded={showSettings}
            onClick={() => setShowSettings((open) => !open)}
          >
            Settings{token ? ' •' : ''}
          </button>
        </form>

        {recentSearches.length > 0 && (
          <div className="recent" aria-label="Recent searches">
            <span className="recent-label">Recent:</span>
            {recentSearches.map((name) => (
              <button
                key={name.toLowerCase()}
                type="button"
                className="chip"
                onClick={() => searchRecent(name)}
              >
                @{name}
              </button>
            ))}
            <button type="button" className="link" onClick={clearRecentSearches}>
              Clear
            </button>
          </div>
        )}

        {showSettings && (
          <section className="settings" aria-label="Settings">
            <h2>Personal access token (optional)</h2>
            <p>
              Without a token GitHub allows 60 API requests/hour from your IP; with one it is
              5,000/hour. The token is stored only in this browser&apos;s local storage and is
              sent only to <code>api.github.com</code> — never to any other server, and it is
              not logged anywhere. A fine-grained token with no repository permissions is
              enough for public data. Clear it here at any time.
            </p>
            <div className="token-row">
              <label className="visually-hidden" htmlFor="token">Personal access token</label>
              <input
                id="token"
                type="password"
                value={tokenDraft}
                onChange={(e) => { setTokenDraft(e.target.value); setTokenSaved(false) }}
                placeholder={token ? 'Token saved — paste a new one to replace it' : 'github_pat_… or ghp_…'}
                autoComplete="off"
                spellCheck={false}
              />
              <button type="button" className="primary" onClick={saveToken}>Save token</button>
              {token && (
                <button type="button" className="ghost" onClick={clearToken}>Clear token</button>
              )}
            </div>
            {tokenSaved && <p className="saved" role="status">Saved. It will be used on the next search.</p>}
            {token && !tokenSaved && <p className="saved" role="status">A token is currently saved in this browser.</p>}
          </section>
        )}

        {rateLimit?.remaining !== null && rateLimit?.remaining !== undefined && (
          <p className="rate-limit" role="status">
            API requests remaining this hour: {formatCount(rateLimit.remaining)}
            {rateLimit.limit !== null ? ` of ${formatCount(rateLimit.limit)}` : ''}
          </p>
        )}

        {error && <div className="error" role="alert">{error}</div>}

        {loading && !profile && <p className="status" role="status">Loading profile…</p>}

        {profile && (
          <>
            <section className="profile" aria-label={`Profile of ${profile.login}`}>
              <img src={profile.avatarUrl} alt={`Avatar of ${profile.login}`} width={88} height={88} />
              <div className="profile-main">
                <h2>{profile.name ?? profile.login}</h2>
                <a className="login" href={profile.htmlUrl} target="_blank" rel="noopener noreferrer">
                  @{profile.login}
                </a>
                {profile.bio && <p className="bio">{profile.bio}</p>}
                <ul className="meta">
                  {profile.location && <li>📍 {profile.location}</li>}
                  {profile.company && <li>🏢 {profile.company}</li>}
                  {profile.blog && (
                    <li>
                      🔗{' '}
                      <a href={profile.blog} target="_blank" rel="noopener noreferrer">
                        {profile.blog.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                      </a>
                    </li>
                  )}
                  {joined && <li>Joined {joined}</li>}
                </ul>
                <div className="stats">
                  {[
                    { label: 'Public repos', value: profile.publicRepos },
                    { label: 'Followers', value: profile.followers },
                    { label: 'Following', value: profile.following },
                  ].map(({ label, value }) => (
                    <div key={label} className="stat">
                      <span className="stat-value">{formatCount(value)}</span>
                      <span className="stat-label">{label}</span>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {stats.length > 0 && (
              <div className="languages" aria-label="Languages">
                {stats.slice(0, 8).map(({ language: lang, count }) => (
                  <button
                    key={lang}
                    type="button"
                    className={language === lang ? 'chip active' : 'chip'}
                    style={{ borderColor: languageColor(lang === NO_LANGUAGE ? null : lang) }}
                    aria-pressed={language === lang}
                    onClick={() => setLanguage(language === lang ? null : lang)}
                  >
                    <span className="dot" style={{ background: languageColor(lang === NO_LANGUAGE ? null : lang) }} />
                    {languageLabel(lang)} ({count})
                  </button>
                ))}
              </div>
            )}

            <div className="controls">
              <label>
                Sort by{' '}
                <select value={sortKey} onChange={(e) => setSortKey(e.target.value as SortKey)}>
                  <option value="stars">Most stars</option>
                  <option value="forks">Most forks</option>
                  <option value="updated">Recently updated</option>
                </select>
              </label>
              <label>
                Language{' '}
                <select
                  value={language ?? ''}
                  onChange={(e) => setLanguage(e.target.value === '' ? null : e.target.value)}
                >
                  <option value="">All languages</option>
                  {stats.map(({ language: lang, count }) => (
                    <option key={lang} value={lang}>
                      {languageLabel(lang)} ({count})
                    </option>
                  ))}
                </select>
              </label>
              <span className="showing" role="status">
                Showing {visibleRepos.length} of {repos.length} fetched repositories
                {truncated
                  ? ` — this account has ${formatCount(profile.publicRepos)} public repos; only the ${MAX_REPO_PAGES * REPOS_PER_PAGE} most recently updated were fetched.`
                  : '.'}
              </span>
            </div>

            {repos.length === 0 ? (
              <p className="status">This user has no public repositories.</p>
            ) : visibleRepos.length === 0 ? (
              <p className="status">
                No repositories match this language filter.{' '}
                <button type="button" className="link" onClick={() => setLanguage(null)}>
                  Clear the filter
                </button>
              </p>
            ) : (
              <div className="repos">
                {visibleRepos.map((repo) => (
                  <a
                    key={repo.id}
                    className="repo"
                    href={repo.htmlUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <span className="repo-name">
                      {repo.name}
                      {repo.fork && <span className="badge">fork</span>}
                      {repo.archived && <span className="badge">archived</span>}
                    </span>
                    <span className="repo-desc">{repo.description ?? 'No description'}</span>
                    <span className="repo-meta">
                      {repo.language && (
                        <span>
                          <span className="dot" style={{ background: languageColor(repo.language) }} />
                          {repo.language}
                        </span>
                      )}
                      <span>★ {formatCount(repo.stars)}</span>
                      <span>⑂ {formatCount(repo.forks)}</span>
                      {formatDate(repo.updatedAt) && <span>Updated {formatDate(repo.updatedAt)}</span>}
                    </span>
                  </a>
                ))}
              </div>
            )}
          </>
        )}

        {!profile && !loading && !error && (
          <div className="empty">
            <p>Enter a GitHub username to explore their profile and repositories.</p>
          </div>
        )}
      </div>
    </div>
  )
}
