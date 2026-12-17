import { FlaskConical } from 'lucide-react'
import { env } from '@/lib/env'

/** Always visible in mock mode so simulated data is never mistaken for the real backend. */
export function MockBanner() {
  if (!env.mocksEnabled) return null
  return (
    <div
      role="note"
      className="flex h-7 shrink-0 items-center justify-center gap-1.5 border-b border-warning/25 bg-warning-soft px-3 text-[12px] text-[oklch(0.42_0.1_60)]"
    >
      <FlaskConical className="size-3.5" aria-hidden="true" />
      <span className="truncate">
        <span className="font-medium">Mock API.</span> Responses are simulated in your browser; this is not the backend
        integration.
      </span>
    </div>
  )
}
