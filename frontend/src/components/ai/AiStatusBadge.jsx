import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  PowerOff,
  RefreshCw,
} from 'lucide-react'

function getStatusMeta({ data, isLoading, isError }) {
  if (isLoading) {
    return {
      key: 'loading',
      label: 'Checking assistant',
      detail: 'Checking local LLM service availability.',
      icon: Loader2,
      spin: true,
      badgeClass:
        'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
      dotClass: 'bg-[var(--text-muted)] animate-pulse',
    }
  }

  if (isError) {
    return {
      key: 'error',
      label: 'Status unavailable',
      detail:
        'Could not check local LLM status. Verified pantry summaries may still respond.',
      icon: AlertCircle,
      spin: false,
      badgeClass:
        'bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] border-[var(--accent-terracotta)]/25',
      dotClass: 'bg-[var(--accent-terracotta)]',
    }
  }

  if (!data || data.enabled === false) {
    return {
      key: 'disabled',
      label: 'AI disabled',
      detail:
        'The local LLM service is disabled. This reflects LLM availability only, not every backend response.',
      icon: PowerOff,
      spin: false,
      badgeClass:
        'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-strong)]',
      dotClass: 'bg-[var(--text-muted)]',
    }
  }

  if (data.ollamaAvailable === false) {
    return {
      key: 'unavailable',
      label: 'Ollama unavailable',
      detail:
        'The local Ollama LLM service is offline. Deterministic pantry checks remain available.',
      icon: AlertTriangle,
      spin: false,
      badgeClass:
        'bg-[var(--status-warning-soft)] text-[var(--status-warning)] border-[var(--status-warning)]/25',
      dotClass: 'bg-[var(--status-warning)]',
    }
  }

  if (data.modelInstalled === false) {
    const modelLabel =
      typeof data.model === 'string' && data.model.trim()
        ? data.model.trim()
        : 'configured model'
    return {
      key: 'missing-model',
      label: 'Model missing',
      detail: `The configured model (${modelLabel}) is not installed locally. Deterministic pantry checks remain available.`,
      icon: AlertTriangle,
      spin: false,
      badgeClass:
        'bg-[var(--status-warning-soft)] text-[var(--status-warning)] border-[var(--status-warning)]/25',
      dotClass: 'bg-[var(--status-warning)]',
    }
  }

  if (
    data.enabled === true &&
    data.ollamaAvailable === true &&
    data.modelInstalled === true
  ) {
    return {
      key: 'ready',
      label: 'Assistant ready',
      detail:
        typeof data.model === 'string' && data.model.trim()
          ? `Local LLM ready (${data.model.trim()}).`
          : 'Local LLM service is ready.',
      icon: CheckCircle2,
      spin: false,
      badgeClass:
        'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] border-[var(--brand-primary)]/20',
      dotClass: 'bg-[var(--brand-primary)]',
    }
  }

  return {
    key: 'unknown',
    label: 'Status unknown',
    detail: 'Assistant status could not be confirmed.',
    icon: AlertCircle,
    spin: false,
    badgeClass:
      'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
    dotClass: 'bg-[var(--text-muted)]',
  }
}

export function AiStatusBadge({
  data,
  isLoading = false,
  isFetching = false,
  isError = false,
  onRefresh,
  className = '',
}) {
  const status = getStatusMeta({ data, isLoading, isError })
  const StatusIcon = status.icon
  const showModel =
    !isLoading &&
    !isError &&
    typeof data?.model === 'string' &&
    data.model.trim().length > 0

  return (
    <div
      className={`inline-flex items-center flex-wrap gap-1.5 ${className}`}
      role="status"
      aria-live="polite"
    >
      <span
        title={status.detail}
        className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border text-xs font-semibold transition-colors duration-200 ${status.badgeClass}`}
      >
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${status.dotClass}`}
          aria-hidden="true"
        />
        <StatusIcon
          className={`w-3.5 h-3.5 shrink-0 ${status.spin ? 'animate-spin' : ''}`}
          aria-hidden="true"
        />
        <span>{status.label}</span>
        {showModel ? (
          <span className="hidden sm:inline font-medium opacity-80 border-l border-current/25 pl-1.5 ml-0.5">
            {data.model.trim()}
          </span>
        ) : null}
      </span>

      {onRefresh ? (
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoading || isFetching}
          aria-label="Refresh assistant availability status"
          title="Refresh assistant availability status"
          className="inline-flex items-center justify-center h-8 w-8 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isLoading || isFetching ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
        </button>
      ) : null}
    </div>
  )
}
