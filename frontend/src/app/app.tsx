import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router'
import { shouldRetry } from '@/api/queries'
import { SessionProvider } from '@/auth/session'
import { FileQuestion } from 'lucide-react'
import { EmptyState, FullPageLoader } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SignInPage } from '@/features/auth/sign-in-page'
import { SignUpPage } from '@/features/auth/sign-up-page'
import { ClientsPage } from '@/features/clients/clients-page'
import { DocumentsPage } from '@/features/documents/documents-page'
import { CreatePracticePage } from '@/features/onboarding/create-practice-page'
import { FirmHome, FirmLayout, WorkspaceLayout } from './firm-layout'
import { HomeRedirect, PublicOnly, RequireAuth } from './guards'

// pdf.js is heavy: the viewer and the chat (which embeds it) load on demand.
const DocumentPage = lazy(() => import('@/features/viewer/document-page').then((m) => ({ default: m.DocumentPage })))
const AskPage = lazy(() => import('@/features/chat/ask-page').then((m) => ({ default: m.AskPage })))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: shouldRetry, staleTime: 15_000, refetchOnWindowFocus: true },
    mutations: { retry: false },
  },
})

function PageSuspense({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="grid gap-3 p-6" role="status" aria-label="Loading">
          <Skeleton className="h-6 w-56" />
          <Skeleton className="h-[60vh] w-full" />
        </div>
      }
    >
      {children}
    </Suspense>
  )
}

function NotFound() {
  return (
    <EmptyState
      className="min-h-[60vh] flex-1"
      icon={FileQuestion}
      title="Page not found"
      description="The link may be mistyped, or the page has moved."
      action={
        <Button asChild variant="outline" size="sm">
          <Link to="/">Go to my workspaces</Link>
        </Button>
      }
    />
  )
}

function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicOnly />}>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/sign-up" element={<SignUpPage />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/onboarding" element={<CreatePracticePage />} />
        <Route path="/f/:firmId" element={<FirmLayout />}>
          <Route index element={<FirmHome />} />
          <Route path="clients" element={<ClientsPage />} />
          <Route path="c/:clientId" element={<WorkspaceLayout />}>
            <Route index element={<Navigate to="documents" replace />} />
            <Route path="documents" element={<DocumentsPage />} />
            <Route
              path="documents/:documentId"
              element={
                <PageSuspense>
                  <DocumentPage />
                </PageSuspense>
              }
            />
            <Route
              path="ask"
              element={
                <PageSuspense>
                  <AskPage />
                </PageSuspense>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Route>
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={350} skipDelayDuration={250}>
        <BrowserRouter>
          <SessionProvider>
            <Suspense fallback={<FullPageLoader />}>
              <AppRoutes />
            </Suspense>
          </SessionProvider>
        </BrowserRouter>
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </QueryClientProvider>
  )
}
