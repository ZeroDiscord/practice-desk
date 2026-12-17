/**
 * DEVELOPMENT-ONLY: starts the mock API. Imported dynamically from main.tsx,
 * and only when `import.meta.env.DEV && VITE_ENABLE_MOCKS === 'true'`.
 */
import { FetchInterceptor } from '@mswjs/interceptors/fetch'
import { XMLHttpRequestInterceptor } from '@mswjs/interceptors/XMLHttpRequest'
import { setupWorker } from 'msw/browser'
import { defineNetwork, InterceptorSource } from 'msw/experimental'
import { handlers } from './handlers'

export type MockTransport = 'service-worker' | 'in-page'

export async function startMockApi(): Promise<MockTransport> {
  let transport: MockTransport = 'service-worker'
  try {
    const worker = setupWorker(...handlers)
    await worker.start({
      quiet: true,
      onUnhandledFrame: 'bypass',
      serviceWorker: { url: '/mockServiceWorker.js' },
    })
  } catch (error) {
    // Some embedded browsers refuse to register service workers. Intercept
    // fetch and XHR inside the page instead; the handlers are identical.
    console.warn('Mock API: service worker unavailable, intercepting requests in the page instead.', error)
    const network = defineNetwork({
      sources: [new InterceptorSource({ interceptors: [new XMLHttpRequestInterceptor(), new FetchInterceptor()] })],
      handlers,
      onUnhandledFrame: 'bypass',
      context: { quiet: true },
    })
    await network.enable()
    transport = 'in-page'
  }
  console.info(
    `%cPractice Desk mock API is ON (${transport})%c Responses come from src/mocks, not the backend.`,
    'background:#b45309;color:#fff;padding:2px 6px;border-radius:4px',
    'color:inherit',
  )
  return transport
}
