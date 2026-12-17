import { createContext, useContext } from 'react'
import type { LiveMachine } from '../../shared/types.ts'

export interface LiveCtxValue { data: LiveMachine[] | null; error: string | null }
export const LiveCtx = createContext<LiveCtxValue>({ data: null, error: null })
export const useLive = (): LiveCtxValue => useContext(LiveCtx)
