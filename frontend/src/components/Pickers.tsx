import type { AppConfig } from '../../shared/types.ts'
import type { Selection } from '../lib/router.ts'

export function ScopePicker({ sel, cfg, onChange }: { sel: Selection; cfg: AppConfig; onChange: (s: Selection) => void }) {
  return (
    <select aria-label="Scope" value={sel.scope} onChange={(e) => onChange({ ...sel, scope: e.target.value })}>
      <option value="all">All machines</option>
      <option value="CT">CT machines</option>
      <option value="SH">SH machines</option>
      {cfg.lines.map((l) => <option key={l.id} value={`line:${l.id}`}>Line: {l.name}</option>)}
    </select>
  )
}
