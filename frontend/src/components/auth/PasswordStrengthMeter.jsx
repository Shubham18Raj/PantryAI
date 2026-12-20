function evaluateStrength(password) {
  if (!password) {
    return { score: 0, label: '', tone: 'bg-[var(--bg-subtle)]', text: 'text-[var(--text-muted)]' }
  }

  let score = 0
  if (password.length >= 12) score += 1
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1
  if (/\d/.test(password)) score += 1
  if (/[^a-zA-Z0-9\s]/.test(password)) score += 1

  if (password.length < 12) {
    score = Math.min(score, 1)
  }

  const levels = [
    { label: 'Very weak', tone: 'bg-[var(--status-danger)]', text: 'text-[var(--status-danger)]' },
    { label: 'Weak', tone: 'bg-[var(--accent-terracotta)]', text: 'text-[var(--accent-terracotta)]' },
    { label: 'Fair', tone: 'bg-[var(--status-warning)]', text: 'text-[var(--status-warning)]' },
    { label: 'Good', tone: 'bg-[var(--brand-sage)]', text: 'text-[var(--brand-sage)]' },
    { label: 'Strong', tone: 'bg-[var(--status-success)]', text: 'text-[var(--status-success)]' },
  ]

  return { score, ...levels[score] }
}

export function PasswordStrengthMeter({ id, password }) {
  if (!password) {
    return (
      <p id={id} className="text-xs text-[var(--text-muted)]">
        Use at least 12 characters. Mix upper &amp; lowercase letters, numbers, and symbols for a stronger password.
      </p>
    )
  }

  const { score, label, tone, text } = evaluateStrength(password)
  const activeSegments = Math.max(1, score)

  return (
    <div id={id} className="space-y-1.5 pt-0.5" aria-live="polite">
      <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
        {[1, 2, 3, 4].map((segment) => (
          <div
            key={segment}
            className={`h-1.5 rounded-full transition-colors duration-200 ${
              segment <= activeSegments ? tone : 'bg-[var(--bg-subtle)]'
            }`}
          />
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={`font-semibold ${text}`}>Strength: {label}</span>
        <span className="text-[var(--text-muted)]">
          {password.length < 12 ? `${12 - password.length} more chars needed` : 'Meets 12-char minimum'}
        </span>
      </div>
    </div>
  )
}
