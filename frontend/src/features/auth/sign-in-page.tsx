import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useLocation, useNavigate } from 'react-router'
import { z } from 'zod'
import { ApiError } from '@/api/http'
import { useSession } from '@/auth/session'
import { FormField } from '@/components/form-field'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { env } from '@/lib/env'
import { AuthLayout } from './auth-layout'

const schema = z.object({
  email: z.email('Enter a valid email address.'),
  password: z.string().min(1, 'Enter your password.'),
})

type Values = z.infer<typeof schema>

// Statically false in production builds, so the mock helper is never bundled.
const DemoAccounts = import.meta.env.DEV && env.mocksEnabled ? lazy(() => import('@/mocks/demo-accounts')) : null

export function SignInPage() {
  const { signIn, notice } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const [formError, setFormError] = useState<string | null>(null)
  const from = (location.state as { from?: string } | null)?.from

  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } })
  const { errors, isSubmitting } = form.formState

  const onSubmit = form.handleSubmit(async (values) => {
    setFormError(null)
    try {
      await signIn({ email: values.email.trim().toLowerCase(), password: values.password })
      navigate(from && from !== '/sign-in' ? from : '/', { replace: true })
    } catch (error) {
      setFormError(
        error instanceof ApiError && (error.status === 401 || error.status === 422)
          ? 'Incorrect email or password.'
          : error instanceof Error
            ? error.message
            : 'Sign in failed.',
      )
    }
  })

  return (
    <AuthLayout
      title="Sign in"
      description="Review client paperwork and ask evidence-backed questions."
      footer={
        <>
          New to Practice Desk?{' '}
          <Link to="/sign-up" className="font-medium text-foreground underline-offset-4 hover:underline">
            Create an account
          </Link>
        </>
      }
    >
      {notice === 'expired' && !formError && (
        <Alert className="mb-4 py-2.5 text-[13px]">
          <AlertDescription>Your session ended. Sign in again to continue.</AlertDescription>
        </Alert>
      )}
      {formError && (
        <Alert variant="destructive" className="mb-4 py-2.5 text-[13px]" role="alert">
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <FormField label="Email" error={errors.email?.message}>
          {(field) => <Input {...field} type="email" autoComplete="email" autoFocus {...form.register('email')} />}
        </FormField>
        <FormField label="Password" error={errors.password?.message}>
          {(field) => <Input {...field} type="password" autoComplete="current-password" {...form.register('password')} />}
        </FormField>
        <Button type="submit" className="mt-1 w-full" disabled={isSubmitting}>
          {isSubmitting && <Loader2 className="animate-spin" aria-hidden="true" />}
          Sign in
        </Button>
      </form>
      {DemoAccounts && (
        <Suspense fallback={null}>
          <DemoAccounts
            onPick={(email, password) => {
              form.setValue('email', email, { shouldValidate: true })
              form.setValue('password', password, { shouldValidate: true })
            }}
          />
        </Suspense>
      )}
    </AuthLayout>
  )
}
