import { useState } from 'react'
import { api } from '../lib/api.ts'

export function LoginPage({ misconfigured, onDone }: { misconfigured: boolean; onDone: () => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try { await api('/auth/login', { method: 'POST', body: { code } }); setCode(''); onDone() }
    catch (x) { setErr(x instanceof Error ? x.message : 'Sign-in failed') }
    finally { setBusy(false) }
  }

  return (
    <main className="login">
      <form className="card login-card" onSubmit={submit} aria-label="Sign in">
        <img src={`${import.meta.env.BASE_URL}brand/logo-full.png`} alt="Polyhose" height={40} />
        <div>
          <div className="eyebrow">Unit IV</div>
          <h1 style={{ fontSize: 26, marginTop: 4 }}>CNC Division</h1>
        </div>
        {misconfigured ? (
          <div className="note err">The server has no access code configured (<code>APP_ACCESS_CODE</code>), so it refuses to show data. Ask the administrator to set it.</div>
        ) : (
          <>
            <label className="stack" style={{ gap: 6 }}>
              <span style={{ fontWeight: 600 }}>Access code</span>
              <input type="password" value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="off" required aria-label="Access code" placeholder="Enter the access code" style={{ height: 44 }} />
            </label>
            {err && <div className="note err" role="alert">{err}</div>}
            <button className="btn primary" type="submit" disabled={busy || !code} style={{ height: 44 }}>{busy ? 'Checking…' : 'Sign in'}</button>
          </>
        )}
      </form>
    </main>
  )
}
