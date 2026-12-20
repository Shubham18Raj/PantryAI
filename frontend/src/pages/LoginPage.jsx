import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AlertCircle, Loader2, Mail } from 'lucide-react'
import toast from 'react-hot-toast'
import { login as loginApi } from '../api/authApi'
import { useAuth } from '../context/useAuth'
import { AuthLayout } from '../components/auth/AuthLayout'
import { PasswordInput } from '../components/auth/PasswordInput'
import { Button } from '../components/ui/Button'
import herbSalmonImg from '../assets/recipes/herb-salmon.jpg'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validateLogin({ email, password }) {
  const errors = {}
  const trimmedEmail = email.trim()

  if (!trimmedEmail) {
    errors.email = 'Email is required.'
  } else if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
    errors.email = 'Please enter a valid email address.'
  }

  if (!password) {
    errors.password = 'Password is required.'
  } else if (password.length > 128) {
    errors.password = 'Password cannot exceed 128 characters.'
  }

  return errors
}

function getApiErrorMessage(error) {
  const apiMessage = error?.response?.data?.message
  if (typeof apiMessage === 'string' && apiMessage.trim().length > 0) {
    return apiMessage
  }
  if (!error?.response) {
    return 'Unable to reach the server. Please check your connection and try again.'
  }
  return 'Sign in failed. Please check your credentials and try again.'
}

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { login } = useAuth()

  const fromPath = location.state?.from?.pathname
  const fromSearch = location.state?.from?.search || ''
  const destination =
    typeof fromPath === 'string' &&
    fromPath.startsWith('/') &&
    !fromPath.startsWith('//') &&
    fromPath !== '/login' &&
    fromPath !== '/register'
      ? `${fromPath}${fromSearch}`
      : '/'

  const [form, setForm] = useState({ email: '', password: '' })
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleChange = (event) => {
    const { name, value } = event.target
    setForm((prev) => ({ ...prev, [name]: value }))
    setFormError('')
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: '' }))
    }
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    const validationErrors = validateLogin(form)
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors)
      return
    }

    setIsSubmitting(true)
    setFormError('')

    try {
      const payload = await loginApi({
        email: form.email.trim().toLowerCase(),
        password: form.password,
      })
      const { user, accessToken } = payload.data
      login({ user, accessToken })
      toast.success(`Welcome back, ${user.name.split(' ')[0]}!`)
      navigate(destination, { replace: true })
    } catch (error) {
      setFormError(getApiErrorMessage(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout
      image={herbSalmonImg}
      imageAlt="Herb-crusted salmon with roasted baby potatoes and charred asparagus"
      panelTitle="Cook smarter with what you already have."
      panelSubtitle="Track pantry freshness, discover recipes that match your ingredients, and plan stress-free weeknight meals."
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[var(--text-primary)]">
            Welcome back
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Sign in to your PantryAI account to access your kitchen workspace.
          </p>
        </div>

        {formError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[var(--status-danger-soft)] border border-[var(--status-danger)]/25 text-sm text-[var(--status-danger)]"
          >
            <AlertCircle className="w-4.5 h-4.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{formError}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="login-email"
              className="block text-sm font-medium text-[var(--text-primary)]"
            >
              Email address
            </label>
            <div className="relative flex items-center">
              <Mail
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="login-email"
                name="email"
                type="email"
                value={form.email}
                onChange={handleChange}
                placeholder="you@example.com"
                autoComplete="email"
                required
                disabled={isSubmitting}
                aria-invalid={Boolean(errors.email)}
                aria-describedby={errors.email ? 'login-email-error' : undefined}
                className={`w-full h-11 pl-10 pr-4 rounded-xl bg-[var(--bg-surface)] border text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-all duration-200 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${
                  errors.email
                    ? 'border-[var(--status-danger)] focus:border-[var(--status-danger)] focus:ring-3 focus:ring-[var(--status-danger-soft)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)] focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)]'
                }`}
              />
            </div>
            {errors.email ? (
              <p
                id="login-email-error"
                role="alert"
                className="text-xs font-medium text-[var(--status-danger)]"
              >
                {errors.email}
              </p>
            ) : null}
          </div>

          <PasswordInput
            id="login-password"
            name="password"
            label="Password"
            value={form.password}
            onChange={handleChange}
            placeholder="Enter your password"
            autoComplete="current-password"
            error={errors.password}
            disabled={isSubmitting}
          />

          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={isSubmitting}
            className="w-full mt-2"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Signing in…</span>
              </>
            ) : (
              'Sign in'
            )}
          </Button>
        </form>

        <p className="text-sm text-center text-[var(--text-secondary)]">
          New to PantryAI?{' '}
          <Link
            to="/register"
            className="font-semibold text-[var(--brand-primary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] rounded"
          >
            Create an account
          </Link>
        </p>
      </div>
    </AuthLayout>
  )
}
