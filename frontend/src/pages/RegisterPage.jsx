import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AlertCircle, Loader2, Mail, User } from 'lucide-react'
import toast from 'react-hot-toast'
import { register as registerApi } from '../api/authApi'
import { useAuth } from '../context/useAuth'
import { AuthLayout } from '../components/auth/AuthLayout'
import { PasswordInput } from '../components/auth/PasswordInput'
import { PasswordStrengthMeter } from '../components/auth/PasswordStrengthMeter'
import { Button } from '../components/ui/Button'
import mediterraneanBowlImg from '../assets/recipes/mediterranean-bowl.jpg'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function validateRegister({ name, email, password, confirmPassword }) {
  const errors = {}
  const trimmedName = name.trim()
  const trimmedEmail = email.trim()

  if (!trimmedName) {
    errors.name = 'Full name is required.'
  } else if (trimmedName.length > 100) {
    errors.name = 'Name cannot exceed 100 characters.'
  }

  if (!trimmedEmail) {
    errors.email = 'Email is required.'
  } else if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
    errors.email = 'Please enter a valid email address.'
  }

  // Passwords are intentionally never trimmed or lowercased.
  if (!password) {
    errors.password = 'Password is required.'
  } else if (password.length < 12) {
    errors.password = 'Password must be at least 12 characters long.'
  } else if (password.length > 128) {
    errors.password = 'Password cannot exceed 128 characters.'
  } else if (password.trim().length === 0) {
    errors.password = 'Password cannot contain only whitespace.'
  }

  if (!confirmPassword) {
    errors.confirmPassword = 'Please confirm your password.'
  } else if (confirmPassword !== password) {
    errors.confirmPassword = 'Passwords do not match.'
  }

  return errors
}

function getApiErrorMessage(error) {
  const fieldErrors = error?.response?.data?.errors
  if (Array.isArray(fieldErrors) && fieldErrors.length > 0) {
    return fieldErrors[0].message
  }
  const apiMessage = error?.response?.data?.message
  if (typeof apiMessage === 'string' && apiMessage.trim().length > 0) {
    return apiMessage
  }
  if (!error?.response) {
    return 'Unable to reach the server. Please check your connection and try again.'
  }
  return 'Could not create your account. Please review your details and try again.'
}

export function RegisterPage() {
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

  const [form, setForm] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  })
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
    const validationErrors = validateRegister(form)
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors)
      return
    }

    setIsSubmitting(true)
    setFormError('')

    try {
      const payload = await registerApi({
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
      })
      const { user, accessToken } = payload.data
      login({ user, accessToken })
      toast.success(`Welcome to PantryAI, ${user.name.split(' ')[0]}!`)
      navigate(destination, { replace: true })
    } catch (error) {
      setFormError(getApiErrorMessage(error))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout
      image={mediterraneanBowlImg}
      imageAlt="Roasted Mediterranean chickpea and avocado bowl with herbed tahini drizzle"
      panelTitle="Turn everyday ingredients into memorable meals."
      panelSubtitle="Create your free PantryAI kitchen account to organize your pantry, reduce food waste, and cook with confidence."
    >
      <div className="space-y-6">
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-[var(--text-primary)]">
            Create your account
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Start managing your pantry and planning meals in minutes.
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
              htmlFor="register-name"
              className="block text-sm font-medium text-[var(--text-primary)]"
            >
              Full name
            </label>
            <div className="relative flex items-center">
              <User
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="register-name"
                name="name"
                type="text"
                value={form.name}
                onChange={handleChange}
                placeholder="Alex Morgan"
                autoComplete="name"
                required
                disabled={isSubmitting}
                aria-invalid={Boolean(errors.name)}
                aria-describedby={errors.name ? 'register-name-error' : undefined}
                className={`w-full h-11 pl-10 pr-4 rounded-xl bg-[var(--bg-surface)] border text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-all duration-200 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${
                  errors.name
                    ? 'border-[var(--status-danger)] focus:border-[var(--status-danger)] focus:ring-3 focus:ring-[var(--status-danger-soft)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)] focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)]'
                }`}
              />
            </div>
            {errors.name ? (
              <p
                id="register-name-error"
                role="alert"
                className="text-xs font-medium text-[var(--status-danger)]"
              >
                {errors.name}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="register-email"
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
                id="register-email"
                name="email"
                type="email"
                value={form.email}
                onChange={handleChange}
                placeholder="you@example.com"
                autoComplete="email"
                required
                disabled={isSubmitting}
                aria-invalid={Boolean(errors.email)}
                aria-describedby={errors.email ? 'register-email-error' : undefined}
                className={`w-full h-11 pl-10 pr-4 rounded-xl bg-[var(--bg-surface)] border text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-all duration-200 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed ${
                  errors.email
                    ? 'border-[var(--status-danger)] focus:border-[var(--status-danger)] focus:ring-3 focus:ring-[var(--status-danger-soft)]'
                    : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)] focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)]'
                }`}
              />
            </div>
            {errors.email ? (
              <p
                id="register-email-error"
                role="alert"
                className="text-xs font-medium text-[var(--status-danger)]"
              >
                {errors.email}
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <PasswordInput
              id="register-password"
              name="password"
              label="Password"
              value={form.password}
              onChange={handleChange}
              placeholder="At least 12 characters"
              autoComplete="new-password"
              error={errors.password}
              describedBy="register-password-strength"
              disabled={isSubmitting}
            />
            <PasswordStrengthMeter
              id="register-password-strength"
              password={form.password}
            />
          </div>

          <PasswordInput
            id="register-confirm-password"
            name="confirmPassword"
            label="Confirm password"
            value={form.confirmPassword}
            onChange={handleChange}
            placeholder="Re-enter your password"
            autoComplete="new-password"
            error={errors.confirmPassword}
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
                <span>Creating account…</span>
              </>
            ) : (
              'Create account'
            )}
          </Button>
        </form>

        <p className="text-sm text-center text-[var(--text-secondary)]">
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-semibold text-[var(--brand-primary)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] rounded"
          >
            Sign in
          </Link>
        </p>
      </div>
    </AuthLayout>
  )
}
