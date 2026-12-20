const TONE_MAP = {
  forest: {
    iconBg: 'bg-[var(--brand-primary-soft)]',
    iconColor: 'text-[var(--brand-primary)]',
  },
  sage: {
    iconBg: 'bg-[var(--brand-sage-soft)]',
    iconColor: 'text-[var(--brand-sage)]',
  },
  terracotta: {
    iconBg: 'bg-[var(--accent-terracotta-soft)]',
    iconColor: 'text-[var(--accent-terracotta)]',
  },
  warning: {
    iconBg: 'bg-[var(--status-warning-soft)]',
    iconColor: 'text-[var(--status-warning)]',
  },
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'forest',
  badge,
  onClick,
}) {
  const styles = TONE_MAP[tone] || TONE_MAP.forest
  const Wrapper = onClick ? 'button' : 'div'

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`surface-card surface-card-hover rounded-2xl p-5 text-left w-full ${onClick ? 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]' : ''}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${styles.iconBg} ${styles.iconColor}`}
        >
          {Icon ? <Icon className="w-5 h-5" aria-hidden="true" /> : null}
        </div>
        {badge ? (
          <span
            className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${styles.iconBg} ${styles.iconColor}`}
          >
            {badge}
          </span>
        ) : null}
      </div>
      <div className="mt-4">
        <p className="text-2xl sm:text-[28px] font-bold tracking-tight text-[var(--text-primary)] leading-none">
          {value}
        </p>
        <p className="text-sm font-medium text-[var(--text-secondary)] mt-2">
          {label}
        </p>
        {hint ? (
          <p className="text-xs text-[var(--text-muted)] mt-1">{hint}</p>
        ) : null}
      </div>
    </Wrapper>
  )
}
