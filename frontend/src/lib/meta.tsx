import { createContext, useContext } from 'react'
import type { MetaResponse } from '../../shared/types.ts'

export const MetaCtx = createContext<MetaResponse | null>(null)
export function useMeta(): MetaResponse {
  const m = useContext(MetaCtx)
  if (!m) throw new Error('meta not loaded')
  return m
}
