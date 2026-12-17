import type { ReactNode } from 'react'
import { Brand } from '@/components/brand'
import { MockBanner } from '@/components/mock-banner'

export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="flex min-h-svh flex-col desk-surface">
      <header className="flex h-14 items-center justify-between px-6">
        <Brand />
        <MockBanner />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-[8vh] pb-16">
        <div className="w-full max-w-[380px]">
          <div className="glass-card rounded-2xl border p-6 sm:p-7">
            <h1 className="text-[17px] font-semibold tracking-tight">{title}</h1>
            {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
            <div className="mt-5">{children}</div>
          </div>
          {footer && <div className="mt-4 text-center text-[13px] text-muted-foreground">{footer}</div>}
        </div>
      </main>
    </div>
  )
}
