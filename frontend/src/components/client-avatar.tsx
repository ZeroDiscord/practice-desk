import { initials } from '@/lib/format'
import { cn } from '@/lib/utils'

function hueFor(text: string) {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  // Stay within calm blues, teals and violets.
  return 190 + (hash % 110)
}

/** Small, low-chroma identity tile so clients are recognisable at a glance. */
export function ClientAvatar({ name, className }: { name: string; className?: string }) {
  const hue = hueFor(name)
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-[10px] font-semibold tracking-wide',
        className,
      )}
      style={{ background: `oklch(0.94 0.03 ${hue})`, color: `oklch(0.38 0.09 ${hue})` }}
    >
      {initials(name)}
    </span>
  )
}
