import type { ReactNode } from 'react'

function Svg({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  )
}
/** Availability: a clock (time the machine is available). */
export const ClockIcon = ({ size }: { size?: number }) => <Svg size={size}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></Svg>
/** Performance: a speedometer. */
export const GaugeIcon = ({ size }: { size?: number }) => <Svg size={size}><path d="M4 18a9 9 0 1 1 16 0" /><path d="M12 14l4-5" /><circle cx="12" cy="14" r="1.2" /></Svg>
/** Quality: a check-badge. */
export const BadgeCheckIcon = ({ size }: { size?: number }) => <Svg size={size}><path d="M12 3l2.4 1.7 2.9-.1 1 2.7 2.4 1.7-.9 2.8.9 2.8-2.4 1.7-1 2.7-2.9-.1L12 21l-2.4-1.7-2.9.1-1-2.7L3.3 15l.9-2.8-.9-2.8 2.4-1.7 1-2.7 2.9.1z" /><path d="M8.7 12.2l2.3 2.3 4.3-4.6" /></Svg>
export const SearchIcon = ({ size }: { size?: number }) => <Svg size={size}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></Svg>
export const CalendarIcon = ({ size }: { size?: number }) => <Svg size={size}><rect x="3.5" y="5" width="17" height="15" rx="2.5" /><path d="M8 3v4M16 3v4M3.5 10h17" /></Svg>
export const ChevronIcon = ({ size, dir = 'right' }: { size?: number; dir?: 'left' | 'right' }) => <Svg size={size}><path d={dir === 'right' ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} /></Svg>
export const ResetIcon = ({ size }: { size?: number }) => <Svg size={size}><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></Svg>

export const KPI_ICON = { availability: ClockIcon, performance: GaugeIcon, quality: BadgeCheckIcon }
