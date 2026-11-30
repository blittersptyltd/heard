'use client'
import type { HeardClient } from '@heard/core'
import { localpart } from '@heard/core'
import { useEffect, useState } from 'react'

export interface PostReference {
  room_id: string
  event_id: string
  author: string
  herd: boolean
}
export interface Bookmark extends PostReference {
  saved_at: string
}
export function postPath(post: PostReference) {
  const page = post.herd
    ? '/g/' + encodeURIComponent(post.room_id)
    : '/u/' + encodeURIComponent(localpart(post.author))
  return page + '?post=' + encodeURIComponent(post.event_id)
}

async function request(heard: HeardClient, path: string, method = 'GET', bookmark?: PostReference) {
  const response = await fetch('/api/bookmarks' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + heard.matrix.getAccessToken(),
      'Content-Type': 'application/json',
    },
    body: bookmark ? JSON.stringify(bookmark) : undefined,
    cache: 'no-store',
  })
  if (!response.ok) throw Error('Could not access saved posts.')
  return response
}

async function readBookmarks(heard: HeardClient) {
  const all: Bookmark[] = []
  let page: Bookmark[]
  do {
    const cursor = all.at(-1)?.event_id
    page = await (await request(heard, cursor ? '?after=' + encodeURIComponent(cursor) : '')).json()
    all.push(...page)
  } while (page.length === 200)
  return all.sort((a, b) => b.saved_at.localeCompare(a.saved_at))
}

const loads = new WeakMap<HeardClient, Promise<Bookmark[]>>()
const updates = new EventTarget()
const lastRefreshed = new WeakMap<HeardClient, number>()
export function useBookmarks(heard: HeardClient | null) {
  const [state, set] = useState<{ heard: HeardClient; rows: Bookmark[] | null; error: boolean }>()
  useEffect(() => {
    if (!heard) return
    let active = true
    let sequence = 0
    function refresh() {
      const seq = ++sequence
      const client = heard!
      const load = loads.get(client) ?? readBookmarks(client)
      loads.set(client, load)
      load.then(
        (rows) => {
          if (active && seq === sequence) set({ heard: client, rows, error: false })
        },
        () => {
          if (loads.get(client) === load) loads.delete(client)
          if (active && seq === sequence) set({ heard: client, rows: null, error: true })
        },
      )
    }
    function onFocus() {
      if (Date.now() - (lastRefreshed.get(heard!) ?? 0) < 1000) return
      lastRefreshed.set(heard!, Date.now())
      refreshBookmarks(heard!)
    }
    window.addEventListener('focus', onFocus)
    refresh()
    updates.addEventListener('changed', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', onFocus)
      updates.removeEventListener('changed', refresh)
    }
  }, [heard])
  return state?.heard === heard ? state : undefined
}

export function refreshBookmarks(heard: HeardClient) {
  loads.delete(heard)
  updates.dispatchEvent(new Event('changed'))
}
export async function setBookmark(heard: HeardClient, post: PostReference, save: boolean) {
  if (save) await request(heard, '', 'PUT', post)
  else await request(heard, '?event=' + encodeURIComponent(post.event_id), 'DELETE')
  refreshBookmarks(heard)
}
