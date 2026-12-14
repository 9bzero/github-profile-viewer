import { describe, expect, it } from 'vitest'
import {
  RECENT_SEARCH_LIMIT,
  addRecentSearch,
  parseRecentSearches,
  parseUserParam,
  withUserParam,
} from './share'

describe('parseUserParam', () => {
  it('reads the user parameter with or without the leading ?', () => {
    expect(parseUserParam('?user=9bzero')).toBe('9bzero')
    expect(parseUserParam('user=octo-cat')).toBe('octo-cat')
  })
  it('decodes percent-encoding and trims whitespace', () => {
    expect(parseUserParam('?user=%20octo-cat%20')).toBe('octo-cat')
  })
  it('returns null when absent or blank', () => {
    expect(parseUserParam('')).toBeNull()
    expect(parseUserParam('?sort=stars')).toBeNull()
    expect(parseUserParam('?user=')).toBeNull()
    expect(parseUserParam('?user=%20%20')).toBeNull()
  })
  it('returns an invalid value as-is so the UI can report it', () => {
    expect(parseUserParam('?user=not%20valid!')).toBe('not valid!')
  })
})

describe('withUserParam', () => {
  it('sets the parameter on an empty search string', () => {
    expect(withUserParam('', '9bzero')).toBe('?user=9bzero')
  })
  it('replaces an existing user and preserves other parameters', () => {
    expect(withUserParam('?user=old&sort=stars', 'new')).toBe('?user=new&sort=stars')
  })
  it('removes the parameter for null or blank usernames', () => {
    expect(withUserParam('?user=old&sort=stars', null)).toBe('?sort=stars')
    expect(withUserParam('?user=old', '  ')).toBe('')
  })
  it('round-trips through parseUserParam', () => {
    expect(parseUserParam(withUserParam('?x=1', 'octo-cat'))).toBe('octo-cat')
  })
})

describe('addRecentSearch', () => {
  it('puts the newest search first', () => {
    expect(addRecentSearch(['a', 'b'], 'c')).toEqual(['c', 'a', 'b'])
  })
  it('de-duplicates case-insensitively, keeping the newest casing', () => {
    expect(addRecentSearch(['Octo-Cat', 'b'], 'octo-cat')).toEqual(['octo-cat', 'b'])
  })
  it('caps the list at the limit', () => {
    const full = ['a', 'b', 'c', 'd', 'e']
    expect(full).toHaveLength(RECENT_SEARCH_LIMIT)
    expect(addRecentSearch(full, 'f')).toEqual(['f', 'a', 'b', 'c', 'd'])
  })
  it('ignores invalid names and does not mutate the input', () => {
    const recent = ['a']
    expect(addRecentSearch(recent, 'not valid!')).toEqual(['a'])
    addRecentSearch(recent, 'b')
    expect(recent).toEqual(['a'])
  })
})

describe('parseRecentSearches', () => {
  it('parses a stored list', () => {
    expect(parseRecentSearches('["9bzero","octo-cat"]')).toEqual(['9bzero', 'octo-cat'])
  })
  it('degrades to empty on missing or broken data', () => {
    expect(parseRecentSearches(null)).toEqual([])
    expect(parseRecentSearches('')).toEqual([])
    expect(parseRecentSearches('not json')).toEqual([])
    expect(parseRecentSearches('{"user":"x"}')).toEqual([])
  })
  it('drops invalid, non-string and duplicate entries, and caps the list', () => {
    const raw = JSON.stringify(['ok', 'bad name!', 42, 'OK', 'a', 'b', 'c', 'd', 'e'])
    expect(parseRecentSearches(raw)).toEqual(['ok', 'a', 'b', 'c', 'd'])
  })
})
