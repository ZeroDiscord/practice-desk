import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2, Plus } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { ApiError } from '@/api/http'
import { useCreateClient } from '@/api/queries'
import { useFirm, workspacePaths } from '@/app/workspace-context'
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

const schema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(120, 'Use at most 120 characters.'),
})

type Values = z.infer<typeof schema>

export function CreateClientDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { firm } = useFirm()
  const navigate = useNavigate()
  const createClient = useCreateClient(firm.id)
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '' } })

  const onSubmit = form.handleSubmit(async ({ name }) => {
    try {
      const client = await createClient.mutateAsync({ name })
      toast.success(`${client.name} created`, { description: 'Upload documents to start building its index.' })
      onOpenChange(false)
      form.reset()
      navigate(workspacePaths.documents({ firmId: firm.id, clientId: client.id }))
    } catch (error) {
      form.setError('name', {
        message:
          error instanceof ApiError && error.status === 409
            ? 'A client with this name already exists.'
            : error instanceof Error
              ? error.message
              : 'Could not create the client.',
      })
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
      <DialogContent className="sm:max-w-[420px]">
        <form onSubmit={onSubmit} noValidate className="grid gap-5">
          <DialogHeader>
            <DialogTitle className="text-[15px]">New client workspace</DialogTitle>
            <DialogDescription className="text-[13px]">
              In {firm.name}. Documents, extracted data and questions stay inside this workspace.
            </DialogDescription>
          </DialogHeader>
          <FormField label="Client name" error={form.formState.errors.name?.message}>
            {(field) => <Input {...field} autoFocus placeholder="Juniper Transit" {...form.register('name')} />}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={createClient.isPending}>
              {createClient.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Create client
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function CreateClientButton({ variant = 'default' }: { variant?: 'default' | 'outline' }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        New client
      </Button>
      <CreateClientDialog open={open} onOpenChange={setOpen} />
    </>
  )
}
