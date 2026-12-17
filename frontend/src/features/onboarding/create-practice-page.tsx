import { zodResolver } from '@hookform/resolvers/zod'
import { Building2, Loader2 } from 'lucide-react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { z } from 'zod'
import { useCreateFirm, useFirms } from '@/api/queries'
import { useSession } from '@/auth/session'
import { FormField } from '@/components/form-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AuthLayout } from '@/features/auth/auth-layout'

const schema = z.object({
  name: z.string().trim().min(2, 'Use at least 2 characters.').max(120, 'Use at most 120 characters.'),
})

type Values = z.infer<typeof schema>

export function CreatePracticePage() {
  const navigate = useNavigate()
  const { user, signOut } = useSession()
  const firms = useFirms()
  const createFirm = useCreateFirm()
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '' } })
  const { errors } = form.formState
  const hasFirms = (firms.data?.length ?? 0) > 0

  const onSubmit = form.handleSubmit(async ({ name }) => {
    try {
      const firm = await createFirm.mutateAsync({ name })
      toast.success(`${firm.name} is ready`, { description: 'Create a client workspace to start uploading.' })
      navigate(`/f/${firm.id}`, { replace: true })
    } catch (error) {
      form.setError('name', { message: error instanceof Error ? error.message : 'Could not create the practice.' })
    }
  })

  return (
    <AuthLayout
      title="Set up your practice"
      description="A practice is your firm's private tenant. Its clients, members and documents are isolated from every other practice."
      footer={
        hasFirms ? (
          <Link to="/" className="font-medium text-foreground underline-offset-4 hover:underline">
            Back to my workspaces
          </Link>
        ) : (
          <>
            Signed in as {user?.email}.{' '}
            <button type="button" onClick={() => void signOut()} className="cursor-pointer font-medium text-foreground underline-offset-4 hover:underline">
              Sign out
            </button>
          </>
        )
      }
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <FormField
          label="Practice name"
          error={errors.name?.message}
          hint="For example, your firm's trading name. Solo accountants can use their own name."
        >
          {(field) => (
            <div className="relative">
              <Building2 className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input {...field} className="pl-8" autoFocus placeholder="Practice or firm name" {...form.register('name')} />
            </div>
          )}
        </FormField>
        <p className="rounded-md bg-muted px-3 py-2 text-[12px] text-muted-foreground">
          You will be the owner. Owners create client workspaces and assign accountants to them.
        </p>
        <Button type="submit" className="w-full" disabled={createFirm.isPending}>
          {createFirm.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
          Create practice
        </Button>
      </form>
    </AuthLayout>
  )
}
