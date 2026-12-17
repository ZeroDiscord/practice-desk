import { createContext, useContext } from 'react'
import { useMatch } from 'react-router'
import { useClients } from '@/api/queries'
import type { Client, Firm, WorkspaceRef } from '@/api/types'

export interface FirmContextValue {
  firm: Firm
  firms: Firm[]
  isAdmin: boolean
}

export interface WorkspaceContextValue {
  firm: Firm
  client: Client
  ws: WorkspaceRef
}

export const FirmContext = createContext<FirmContextValue | null>(null)
export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)

export function useFirm(): FirmContextValue {
  const value = useContext(FirmContext)
  if (!value) throw new Error('useFirm must be used inside a firm route')
  return value
}

/** Null outside a client workspace (e.g. on the clients page). */
export function useOptionalWorkspace(): WorkspaceContextValue | null {
  return useContext(WorkspaceContext)
}

export function useWorkspace(): WorkspaceContextValue {
  const value = useContext(WorkspaceContext)
  if (!value) throw new Error('useWorkspace must be used inside a client workspace route')
  return value
}

/**
 * The client selected in the URL, resolved against the clients this member can
 * see. Works outside WorkspaceContext, e.g. in the sidebar, which is rendered
 * by the firm layout above the client routes.
 */
export function useSelectedClient(): { client: Client | null; ws: WorkspaceRef | null } {
  const { firm } = useFirm()
  const match = useMatch('/f/:firmId/c/:clientId/*')
  const clients = useClients(firm.id)
  const clientId = match?.params.clientId
  const client = (clientId && clients.data?.find((c) => c.id === clientId)) || null
  return { client, ws: client ? { firmId: firm.id, clientId: client.id } : null }
}

export const workspacePaths = {
  documents: (ws: WorkspaceRef) => `/f/${ws.firmId}/c/${ws.clientId}/documents`,
  document: (ws: WorkspaceRef, documentId: string) => `/f/${ws.firmId}/c/${ws.clientId}/documents/${documentId}`,
  ask: (ws: WorkspaceRef) => `/f/${ws.firmId}/c/${ws.clientId}/ask`,
  clients: (firmId: string) => `/f/${firmId}/clients`,
}
