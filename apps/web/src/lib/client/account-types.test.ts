import { expect, it } from 'vitest'
import type { HeardPost } from '@heard/core'
import { excludedAccount, filterAccounts } from './herd-feed'
import { accountType } from '../account-type'

it('distinguishes automatic feeds from Heard AI, groups, organisations and unknown profiles', () => {
  const local = new Map([
    ['@news:test', 'automated'],
    ['@org:test', 'organisation'],
    ['@club:test', 'group'],
  ] as const)
  const nasa = 'https://social.beachcom.org/users/nasa'
  const remote = new Set([nasa])
  const hide = (author?: string) => excludedAccount(author, false, true, local, remote)
  const humans = (author?: string) => excludedAccount(author, true, false, local, remote)
  const authors = [
    '@news:test',
    '@org:test',
    '@club:test',
    '@ai.summer:test',
    '@river:test',
    nasa,
    'https://town.example/users/ai.river',
  ]
  expect(authors.filter(hide)).toEqual(['@news:test', nasa])
  expect(authors.filter(humans)).toEqual([
    '@news:test',
    '@org:test',
    '@club:test',
    '@ai.summer:test',
    nasa,
  ])
  expect(accountType('https://town.example/ap/ai.summer', 'automated')).toBe('ai')
  expect(accountType('https://town.example/users/ai.river')).toBeUndefined()
  const posts = [
    { author: '@river:test' },
    { author: '@river:test', repost: { author: '@news:test' } },
    { author: '@river:test', remote: { repostedBy: { actor: nasa } } },
  ] as HeardPost[]
  expect(filterAccounts(posts, hide)).toEqual([posts[0]])
})
