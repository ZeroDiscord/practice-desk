import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate } from 'react-router'
import { z } from 'zod'
import { ApiError } from '@/api/http'
import { useSession } from '@/auth/session'
import { FormField } from '@/components/form-field'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AuthLayout } from './auth-layout'

const schema = z.object({
  full_name: z.string().trim().min(2, 'Enter your full name.').max(120, 'Use at most 120 characters.'),
  email: z.email('Enter a valid email address.'),
  password: z
    .string()
    .min(8, 'Use at least 8 characters.')
    .max(128, 'Use at most 128 characters.'),
})

type Values = z.infer<typeof schema>

export function SignUpPage() {
  const { signUp } = useSession()
  const navigate = useNavigate()
  const [formError, setFormError] = useState<string | null>(null)
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { full_name: '', email: '', password: '' },
  })
  const { errors, isSubmitting } = form.formState

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null)
    try {
      await signUp({ ...values, email: values.email.trim().toLowerCase() })
      // A new account never joins an existing firm: it starts by creating its own practice.
      navigate('/onboarding', { replace: true })
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        form.setError('email', { message: 'An account with this email already exists.' })
        return
      }
      setFormError(error instanceof Error ? error.message : 'Could not create the account.')
    }
  })

  return (
    <AuthLayout
      title="Create your account"
      description="Set up a practice for yourself or your firm in a minute."
      footer={
        <>
          Already have an account?{' '}
          <Link to="/sign-in" className="font-medium text-foreground underline-offset-4 hover:underline">
            Sign in
          </Link>
        </>
      }
    >
      {formError && (
        <Alert variant="destructive" className="mb-4 py-2.5 text-[13px]">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <FormField label="Full name" error={errors.full_name?.message}>
          {(field) => <Input {...field} autoComplete="name" autoFocus {...form.register('full_name')} />}
        </FormField>
        <FormField label="Work email" error={errors.email?.message}>
          {(field) => <Input {...field} type="email" autoComplete="email" {...form.register('email')} />}
        </FormField>
        <FormField label="Password" error={errors.password?.message} hint="At least 8 characters.">
          {(field) => <Input {...field} type="password" autoComplete="new-password" {...form.register('password')} />}
        </FormField>
        <Button type="submit" className="mt-1 w-full" disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
          Create account
        </Button>
      </form>
    </AuthLayout>
  )
}
