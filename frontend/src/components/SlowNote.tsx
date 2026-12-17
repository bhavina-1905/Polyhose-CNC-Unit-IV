import { useEffect, useState } from 'react'

/** After a few seconds of loading, explain why: the first look at a period builds and stores its history once. */
export function SlowNote({ loading }: { loading: boolean }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!loading) { setSlow(false); return }
    const t = setTimeout(() => setSlow(true), 4000)
    return () => clearTimeout(t)
  }, [loading])
  return slow ? <div className="note" role="status">First time looking at this period: the history is being built from the machines and saved. This can take up to a minute; next time it opens instantly.</div> : null
}
