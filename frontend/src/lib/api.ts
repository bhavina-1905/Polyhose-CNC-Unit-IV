import { useCallback, useEffect, useRef, useState } from 'react'

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
    method: init?.method ?? 'GET',
    headers: init?.method && init.method !== 'GET' ? { 'Content-Type': 'application/json', 'X-Polyhose': '1' } : undefined,
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  })
  const json = await res.json().catch(() => ({ error: `HTTP ${res.status}` }))
  if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('ph:unauthorized')) // session expired
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`)
  return json as T
}

export interface Polled<T> {
  data: T | null
  error: string | null
  loading: boolean // first load only
  reload: () => void
}

/** Fetch `path` now and every `ms` ms. Keeps the last good data while refreshing or after an error. */
export function usePoll<T>(path: string | null, ms = 0): Polled<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(path !== null)
  const [tick, setTick] = useState(0)
  const seq = useRef(0)
  const lastPath = useRef<string | null>(null)

  useEffect(() => {
    if (path === null) { setData(null); setLoading(false); return }
    if (lastPath.current !== path) { setLoading(true); setData(null); lastPath.current = path }
    let stop = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = async () => {
      const id = ++seq.current
      try {
        const d = await api<T>(path)
        if (!stop && id === seq.current) { setData(d); setError(null) }
      } catch (e) {
        if (!stop && id === seq.current) setError(e instanceof Error ? e.message : 'Request failed')
      } finally {
        if (!stop && id === seq.current) setLoading(false)
        if (!stop && ms > 0) timer = setTimeout(run, ms)
      }
    }
    run()
    return () => { stop = true; if (timer) clearTimeout(timer) }
  }, [path, ms, tick])

  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, loading, reload }
}
