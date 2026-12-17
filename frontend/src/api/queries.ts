import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { api } from './adapter'
import { ApiError } from './http'
import type { ChatTurn, Client, DocumentRecord, Firm, Role, WorkspaceRef } from './types'

export const queryKeys = {
  me: ['me'] as const,
  firms: ['firms'] as const,
  members: (firmId: string) => ['firms', firmId, 'members'] as const,
  clients: (firmId: string) => ['firms', firmId, 'clients'] as const,
  workspace: (ws: WorkspaceRef) => ['ws', ws.firmId, ws.clientId] as const,
  documents: (ws: WorkspaceRef) => ['ws', ws.firmId, ws.clientId, 'documents'] as const,
  document: (ws: WorkspaceRef, id: string) => ['ws', ws.firmId, ws.clientId, 'documents', id] as const,
  extraction: (ws: WorkspaceRef, id: string) => ['ws', ws.firmId, ws.clientId, 'documents', id, 'extraction'] as const,
  file: (ws: WorkspaceRef, id: string) => ['ws', ws.firmId, ws.clientId, 'documents', id, 'file'] as const,
  chatHistory: (ws: WorkspaceRef) => ['ws', ws.firmId, ws.clientId, 'chat'] as const,
}

/** Retry transient failures only; never retry auth, permission or validation errors. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
  return failureCount < 2
}

export function isProcessing(status: DocumentRecord['status']) {
  return status === 'queued' || status === 'extracting' || status === 'indexing'
}

export function useFirms() {
  return useQuery({ queryKey: queryKeys.firms, queryFn: ({ signal }) => api.firms.list(signal) })
}

export function useFirmMembers(firmId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.members(firmId),
    queryFn: ({ signal }) => api.firms.members(firmId, signal),
    enabled,
  })
}

export function useClients(firmId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.clients(firmId ?? ''),
    queryFn: ({ signal }) => api.firms.clients(firmId ?? '', signal),
    enabled: !!firmId,
  })
}

export function useDocuments(ws: WorkspaceRef) {
  return useQuery({
    queryKey: queryKeys.documents(ws),
    queryFn: ({ signal }) => api.documents.list(ws, signal),
    // Poll only while something is still moving through the pipeline.
    refetchInterval: (query) => (query.state.data?.some((d) => isProcessing(d.status)) ? 2000 : false),
  })
}

export function useDocument(ws: WorkspaceRef, documentId: string) {
  const queryClient = useQueryClient()
  return useQuery<DocumentRecord, Error, DocumentRecord, ReturnType<typeof queryKeys.document>>({
    queryKey: queryKeys.document(ws, documentId),
    queryFn: ({ signal }) => api.documents.get(ws, documentId, signal),
    placeholderData: () =>
      queryClient.getQueryData<DocumentRecord[]>(queryKeys.documents(ws))?.find((d) => d.id === documentId),
    refetchInterval: (query) => (query.state.data && isProcessing(query.state.data.status) ? 2000 : false),
  })
}

export function useExtraction(ws: WorkspaceRef, documentId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.extraction(ws, documentId),
    queryFn: ({ signal }) => api.documents.extraction(ws, documentId, signal),
    enabled,
    staleTime: 60_000,
  })
}

export function useDocumentFile(ws: WorkspaceRef, documentId: string | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.file(ws, documentId ?? ''),
    queryFn: ({ signal }) => api.documents.file(ws, documentId ?? '', signal),
    enabled: enabled && !!documentId,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  })
}

export function useChatHistory(ws: WorkspaceRef) {
  return useQuery({
    queryKey: queryKeys.chatHistory(ws),
    queryFn: ({ signal }) => api.chat.history(ws, signal),
    staleTime: 30_000,
    // New turns are appended locally; a background refetch must not reorder or drop them mid-read.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

export function useCreateFirm() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string }) => api.firms.create(input),
    onSuccess: (firm) => {
      queryClient.setQueryData<Firm[]>(queryKeys.firms, (prev) => [...(prev ?? []).filter((f) => f.id !== firm.id), firm])
      void queryClient.invalidateQueries({ queryKey: queryKeys.firms })
    },
  })
}

export function useCreateClient(firmId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string }) => api.firms.createClient(firmId, input),
    onSuccess: (client) => {
      queryClient.setQueryData<Client[]>(queryKeys.clients(firmId), (prev) => [
        ...(prev ?? []).filter((c) => c.id !== client.id),
        client,
      ])
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients(firmId) })
    },
  })
}

export function useAssignMember(firmId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ clientId, userId }: { clientId: string; userId: string }) =>
      api.firms.assignMember(firmId, clientId, { user_id: userId }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.clients(firmId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.members(firmId) }),
      ]),
  })
}

export function useAddFirmMember(firmId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { email: string; role: Role }) => api.firms.addMember(firmId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.members(firmId) }),
  })
}

export function useDocumentJob(ws: WorkspaceRef, documentId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.document(ws, documentId), 'job'] as const,
    queryFn: ({ signal }) => api.documents.job(ws, documentId, signal),
    enabled,
    // The endpoint is optional for the UI: a backend without it simply shows less detail.
    retry: false,
    refetchInterval: 4000,
  })
}

export function useRetryDocument(ws: WorkspaceRef) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (documentId: string) => api.documents.retry(ws, documentId),
    onMutate: (documentId) => {
      // Optimistically move the row back into the queue so the user sees the effect immediately.
      queryClient.setQueryData<DocumentRecord[]>(queryKeys.documents(ws), (prev) =>
        prev?.map((d) => (d.id === documentId ? { ...d, status: 'queued', error: null, failure_stage: null } : d)),
      )
    },
    onSettled: (_data, _error, documentId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents(ws) })
      void queryClient.invalidateQueries({ queryKey: queryKeys.document(ws, documentId) })
    },
  })
}

export function appendChatTurn(queryClient: QueryClient, ws: WorkspaceRef, turn: ChatTurn) {
  queryClient.setQueryData<ChatTurn[]>(queryKeys.chatHistory(ws), (prev) => [...(prev ?? []), turn])
}
