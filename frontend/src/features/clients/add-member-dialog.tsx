import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2, UserPlus } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm, useWatch } from 'react-hook-form'
import { toast } from 'sonner'
import { z } from 'zod'
import { ApiError } from '@/api/http'
import { useAddFirmMember } from '@/api/queries'
import { useFirm } from '@/app/workspace-context'
import { FormField } from '@/components/form-field'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const schema = z.object({
  email: z.email('Enter a valid email address.'),
  role: z.enum(['admin', 'accountant', 'client']),
})

type Values = z.infer<typeof schema>

const ROLE_HELP: Record<Values['role'], string> = {
  admin: 'Manages clients and access, and sees every client workspace.',
  accountant: 'Works only in the client workspaces they are assigned to.',
  client: 'A client contact. Limited to one assigned workspace in this practice.',
}

function AddMemberDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { firm } = useFirm()
  const add = useAddFirmMember(firm.id)
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', role: 'accountant' } })
  const role = useWatch({ control: form.control, name: 'role' })

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const member = await add.mutateAsync(values)
      toast.success(`${member.full_name ?? member.email} added to ${firm.name}`)
      onOpenChange(false)
      form.reset()
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        form.setError('email', { message: 'No account uses this email yet. Ask them to sign up first, then add them.' })
      } else if (error instanceof ApiError && error.status === 409) {
        form.setError('role', { message: 'This person is already a member with a different role.' })
      } else {
        toast.error('Could not add member', { description: error instanceof Error ? error.message : undefined })
      }
    }
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) form.reset()
      }}
    >
      <DialogContent className="sm:max-w-[440px]">
        <form onSubmit={onSubmit} noValidate className="grid gap-5">
          <DialogHeader>
            <DialogTitle className="text-[15px]">Add a practice member</DialogTitle>
            <DialogDescription className="text-[13px]">
              They need a Practice Desk account. Accountants and client users then see only the clients you assign.
            </DialogDescription>
          </DialogHeader>
          <FormField label="Email" error={form.formState.errors.email?.message}>
            {(field) => (
              <Input {...field} type="email" autoComplete="off" autoFocus placeholder="name@practice.com" {...form.register('email')} />
            )}
          </FormField>
          <FormField label="Role" error={form.formState.errors.role?.message} hint={ROLE_HELP[role]}>
            {(field) => (
              <Controller
                control={form.control}
                name="role"
                render={({ field: control }) => (
                  <Select value={control.value} onValueChange={control.onChange}>
                    <SelectTrigger {...field} className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="accountant">Accountant</SelectItem>
                      <SelectItem value="client">Client user</SelectItem>
                      {firm.role === 'owner' && <SelectItem value="admin">Admin</SelectItem>}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={add.isPending}>
              {add.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Add member
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AddMemberButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)} data-testid="add-member">
        <UserPlus aria-hidden="true" />
        Add member
      </Button>
      <AddMemberDialog open={open} onOpenChange={setOpen} />
    </>
  )
}
