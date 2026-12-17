import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@/app/app'
import { env } from '@/lib/env'
import './index.css'

async function bootstrap() {
  // import.meta.env.DEV is statically false in production builds, so this
  // branch and the whole src/mocks tree are removed from the bundle.
  if (import.meta.env.DEV && env.mocksEnabled) {
    const { startMockApi } = await import('./mocks/browser')
    await startMockApi()
  }
  const root = document.getElementById('root')
  if (!root) throw new Error('Missing #root element')
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void bootstrap()
