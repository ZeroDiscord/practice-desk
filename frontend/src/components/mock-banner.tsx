import { env } from '@/lib/env'

export function MockBanner() {
  if (!env.mocksEnabled) return null
  return (
    <span
      role="note"
      title="Responses are simulated in this browser"
      className="inline-flex shrink-0 items-center rounded-full border border-primary/15 bg-info-soft px-2 py-0.5 text-[11px] font-medium text-primary"
    >
      Mock API
    </span>
  )
}
