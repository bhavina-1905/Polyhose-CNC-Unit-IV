import { useSyncExternalStore } from 'react'

function snapshot(): string { return window.location.hash || '#/' }
function subscribe(cb: () => void): () => void {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export interface Route { path: string; params: URLSearchParams }

export function parse(hash: string): Route {
  const [p, q = ''] = hash.replace(/^#/, '').split('?')
  return { path: p || '/', params: new URLSearchParams(q) }
}

export function useRoute(): Route & { hash: string } {
  const hash = useSyncExternalStore(subscribe, snapshot)
  return { ...parse(hash), hash }
}

export function href(path: string, params?: Record<string, string | undefined>): string {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(params ?? {})) if (v) q.set(k, v)
  const s = q.toString()
  return `#${path}${s ? `?${s}` : ''}`
}

/** Time range + machine scope. Lives in the URL so any view can be bookmarked or shared. */
export interface Selection { r: string; from: string; to: string; scope: string }
export function selectionFrom(params: URLSearchParams): Selection {
  return { r: params.get('r') ?? 'current-shift', from: params.get('from') ?? '', to: params.get('to') ?? '', scope: params.get('scope') ?? 'all' }
}
export function selectionQuery(s: Selection): string {
  const q = new URLSearchParams({ r: s.r, scope: s.scope })
  if (s.r === 'custom' && s.from && s.to) { q.set('from', s.from); q.set('to', s.to) }
  return q.toString()
}
export function withSelection(path: string, s: Selection, extra?: Record<string, string>): string {
  const q = new URLSearchParams(selectionQuery(s))
  for (const [k, v] of Object.entries(extra ?? {})) q.set(k, v)
  return `#${path}?${q.toString()}`
}
/** Navigate to the current page with a new time range, keeping every other URL parameter. */
export function applyRange(r: string, from?: number, to?: number): void {
  const cur = parse(window.location.hash || '#/')
  cur.params.set('r', r)
  if (r === 'custom' && from && to) { cur.params.set('from', String(from)); cur.params.set('to', String(to)) }
  else { cur.params.delete('from'); cur.params.delete('to') }
  window.location.hash = `${cur.path}?${cur.params.toString()}`
}
