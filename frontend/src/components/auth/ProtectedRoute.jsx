import { Navigate, useLocation } from 'react-router-dom'
import { Leaf } from 'lucide-react'
import { useAuth } from '../../context/useAuth'

export function AuthLoadingScreen() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col items-center justify-center px-6 transition-colors duration-200"
    >
      <div className="flex flex-col items-center gap-4 animate-fade-in-up">
        <div className="relative">
          <div className="w-14 h-14 rounded-2xl bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] flex items-center justify-center shadow-md">
            <Leaf className="w-7 h-7" aria-hidden="true" />
          </div>
          <span
            aria-hidden="true"
            className="absolute -inset-1.5 rounded-[20px] border-2 border-[var(--brand-primary)]/25 border-t-[var(--brand-primary)] animate-spin"
          />
        </div>
        <div className="text-center space-y-1">
          <p className="text-base font-bold tracking-tight text-[var(--text-primary)]">
            Pantry<span className="text-[var(--brand-primary)]">AI</span>
          </p>
          <p className="text-xs text-[var(--text-secondary)]">
            Restoring your kitchen workspace…
          </p>
        </div>
      </div>
    </div>
  )
}

export function ProtectedRoute({ children }) {
  const { isAuthenticated, isLoading } = useAuth()
  const location = useLocation()

  if (isLoading) {
    return <AuthLoadingScreen />
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  return children
}
