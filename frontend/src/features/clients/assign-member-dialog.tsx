import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { useAssignMember } from '@/api/queries'
import { assignedMemberIds } from './assignment'
import type { Client, FirmMember } from '@/api/types'
import { useFirm } from '@/app/workspace-context'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ROLE_LABEL } from '@/lib/format'

export function AssignMemberDialog({
  client,
  members,
  open,
  onOpenChange,
}: {
  client: Client | null
  members: FirmMember[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { firm } = useFirm()
  const assign = useAssignMember(firm.id)
  const [userId, setUserId] = useState('')
  const assigned = new Set((client && assignedMemberIds(client, members)) ?? [])
  // Owners and admins already see every client; assignment matters for accountants and client users.
  const candidates = members.filter((m) => m.role !== 'owner' && m.role !== 'admin')

  const submit = async () => {
    if (!client || !userId) return
    try {
      await assign.mutateAsync({ clientId: client.id, userId })
      const member = members.find((m) => m.user_id === userId)
      toast.success(`${member?.full_name ?? member?.email ?? 'Member'} assigned to ${client.name}`)
      setUserId('')
      onOpenChange(false)
    } catch (error) {
      toast.error('Could not assign member', { description: error instanceof Error ? error.message : undefined })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setUserId('')
      }}
    >
      <DialogContent className="sm:max-w-[440px]">
        <DialogHeader>
          <DialogTitle className="text-[15px]">Assign to {client?.name}</DialogTitle>
          <DialogDescription className="text-[13px]">
            Assigned members can open this workspace, upload documents and ask questions. Other members of {firm.name} cannot.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="assign-member" className="text-[13px]">
            Practice member
          </Label>
          <Select value={userId} onValueChange={setUserId}>
            <SelectTrigger id="assign-member" className="w-full">
              <SelectValue placeholder={candidates.length ? 'Choose a member' : 'No members to assign'} />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((member) => (
                <SelectItem key={member.user_id} value={member.user_id} disabled={assigned.has(member.user_id)}>
                  <span className="truncate">{member.full_name ?? member.email}</span>
                  <span className="text-muted-foreground">
                    {ROLE_LABEL[member.role]}
                    {assigned.has(member.user_id) ? ' · assigned' : ''}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[12px] text-muted-foreground">
            Owners and admins already have access to every client in the practice.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={!userId || assign.isPending}>
            {assign.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Assign
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
