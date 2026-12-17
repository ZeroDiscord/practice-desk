import type { Client, FirmMember } from '@/api/types'

/**
 * Members assigned to a client. The API may report assignments on the client
 * (`member_ids`) or on each member (`client_ids`); null when neither is known.
 */
export function assignedMemberIds(client: Client, members: FirmMember[] | undefined): string[] | null {
  if (client.member_ids) return client.member_ids
  if (members?.some((m) => m.client_ids !== null)) {
    return members.filter((m) => m.client_ids?.includes(client.id)).map((m) => m.user_id)
  }
  return null
}
