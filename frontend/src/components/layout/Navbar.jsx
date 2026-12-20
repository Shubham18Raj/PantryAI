import { Link } from 'react-router-dom'
import { Bell, LogIn, Menu } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { SearchInput } from '../ui/SearchInput'
import { ThemeToggle } from '../ui/ThemeToggle'

export function Navbar({
  searchQuery,
  onSearchChange,
  onClearSearch,
  onOpenMobileMenu,
  onNotificationClick,
}) {
  const { isAuthenticated } = useAuth()
  return (
    <header className="sticky top-0 z-20 h-[68px] bg-[var(--bg-canvas)]/88 backdrop-blur-md border-b border-[var(--border-subtle)] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 transition-colors duration-200">
      <div className="flex items-center gap-3 flex-1 max-w-lg min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden h-10 w-10 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0 transition-colors"
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
        </button>

        <SearchInput
          value={searchQuery}
          onChange={onSearchChange}
          onClear={onClearSearch}
          placeholder="Search recipes, pantry items…"
          ariaLabel="Search recipes and pantry items"
          className="hidden sm:flex"
        />
        <span className="sm:hidden text-base font-bold tracking-tight text-[var(--text-primary)] truncate">
          Pantry<span className="text-[var(--brand-primary)]">AI</span>
        </span>
      </div>

      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        <ThemeToggle />

        <button
          type="button"
          onClick={onNotificationClick}
          aria-label="Expiring ingredient notifications"
          className="relative inline-flex items-center justify-center h-10 w-10 rounded-xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-all duration-200"
        >
          <Bell className="w-[18px] h-[18px]" aria-hidden="true" />
          <span
            className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[var(--accent-terracotta)] ring-2 ring-[var(--bg-subtle)]"
            aria-hidden="true"
          />
        </button>

        {!isAuthenticated ? (
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-sm font-semibold hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
          >
            <LogIn className="w-4 h-4" aria-hidden="true" />
            <span className="hidden sm:inline">Sign in</span>
          </Link>
        ) : null}
      </div>
    </header>
  )
}
