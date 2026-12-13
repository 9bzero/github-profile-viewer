# github-profile-viewer

Search any GitHub user and browse their profile and repositories — no sign-in,
just the public GitHub REST API from your browser.

![GitHub Profile Viewer showing a profile and its repositories](docs/screenshot.png)

## Features

- Profile card: avatar, name, bio, location, company, website, join date, and
  public repo / follower / following counts
- Repository grid with description, language, stars, forks, last-updated date,
  and fork/archived badges — every card links to the repo on GitHub
- Sort repositories by most stars, most forks, or recently updated
- Filter by language, from the dropdown or by clicking a language chip
  (including repositories with no detected language)
- Fetches up to 300 public repositories (3 pages of 100, most recently updated
  first) and says so plainly when an account has more than that
- Clear error messages: user not found, invalid username, bad token, and
  rate limiting with the time the limit resets
- Remaining API requests for the hour are shown after each search

## Rate limits and the optional token

Unauthenticated, GitHub allows 60 API requests/hour per IP address; a search
here uses 2–4 of them. If you hit the limit, open **Settings** and paste a
personal access token to raise it to 5,000/hour.

The token never leaves your browser except to `api.github.com`: it is stored
only in `localStorage`, is not sent to any other server, and is not logged
anywhere. A fine-grained token with no repository permissions is enough, since
only public data is read. You can clear it again in Settings at any time.

## Run it

```bash
npm ci
npm run dev
```

## Test and build

```bash
npm test        # vitest — sorting, filtering, language stats, API mapping, errors
npm run build   # type-check + production build into dist/
```

Set `VITE_BASE=/github-profile-viewer/` when building for a sub-path such as
GitHub Pages.

## How it works

`src/lib/github.ts` holds the testable core: username validation, mapping and
validating raw API payloads, sorting/filtering/language statistics, rate-limit
parsing and error classification, and the paginating fetch client (with
`AbortSignal` support so a new search cancels the previous one).
`src/App.tsx` is the UI on top of it. Built with React, TypeScript and Vite.
