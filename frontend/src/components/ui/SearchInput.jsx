import { Search, X } from 'lucide-react'

export function SearchInput({
  value,
  onChange,
  onClear,
  placeholder = 'Search recipes, ingredients, or meals…',
  className = '',
  ariaLabel = 'Search',
}) {
  return (
    <div className={`relative flex items-center w-full ${className}`}>
      <Search
        className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 pointer-events-none"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="w-full h-10 pl-10 pr-9 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)] focus:ring-3 focus:ring-[var(--brand-primary-soft)] transition-all duration-200"
      />
      {value && onClear ? (
        <button
          type="button"
          onClick={onClear}
          aria-label="Clear search"
          className="absolute right-2.5 p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}
