import { Link, useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import {
  BookOpen,
  CalendarDays,
  Heart,
  LayoutDashboard,
  Leaf,
  Loader2,
  LogIn,
  LogOut,
  Package,
  Settings,
  ShoppingBag,
  Sparkles,
  Sprout,
  X,
} from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { usePantryItems } from '../../hooks/usePantry'

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, section: 'workspace' },
  { id: 'recipes', label: 'Explore Recipes', icon: BookOpen, section: 'workspace' },
  { id: 'assistant', label: 'AI Assistant', icon: Sparkles, section: 'workspace' },
  { id: 'ingredients', label: 'Ingredients', icon: Sprout, section: 'workspace' },
  { id: 'pantry', label: 'My Pantry', icon: Package, section: 'workspace' },
  { id: 'planner', label: 'Meal Planner', icon: CalendarDays, section: 'workspace' },
  { id: 'shopping', label: 'Shopping List', icon: ShoppingBag, section: 'workspace' },
  { id: 'favorites', label: 'Favorites', icon: Heart, section: 'workspace' },
  { id: 'settings', label: 'Settings', icon: Settings, section: 'preferences' },
]

const WORKSPACE_ITEMS = NAV_ITEMS.filter((item) => item.section === 'workspace')
const PREFERENCE_ITEMS = NAV_ITEMS.filter((item) => item.section === 'preferences')

function SidebarContent({ activePage, onNavigate, onCloseMobile }) {
  const navigate = useNavigate()
  const { user, isAuthenticated, isLoggingOut, logout } = useAuth()
  // Shares the exact query key used by PantryPage's total counter to avoid duplicate requests.
  const pantryCountQuery = usePantryItems(
    { page: 1, limit: 1 },
    { enabled: isAuthenticated },
  )
  const pantryTotal = pantryCountQuery.data?.meta?.total ?? 0
  const displayName = user?.name || 'Not signed in'
  const displayEmail = user?.email || 'Sign in to continue'
  const initials = user?.name
    ? user.name
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join('')
    : '?'

  const handleLogout = async () => {
    const result = await logout()
    onCloseMobile?.()
    if (result.ok) {
      toast.success('Signed out successfully')
    } else {
      toast('Signed out locally (server request failed)', { icon: '⚠️' })
    }
    navigate('/login', { replace: true })
  }

  return (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] transition-colors duration-200">
      {/* Branding */}
      <div className="h-[68px] px-5 flex items-center justify-between border-b border-[var(--border-subtle)] shrink-0">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard')
            onCloseMobile?.()
          }}
          className="flex items-center gap-2.5 cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] rounded-lg"
        >
          <span className="w-9 h-9 rounded-xl bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
            <Leaf className="w-5 h-5" aria-hidden="true" />
          </span>
          <span className="flex flex-col text-left leading-none">
            <span className="text-[17px] font-bold tracking-tight text-[var(--text-primary)]">
              Pantry<span className="text-[var(--brand-primary)]">AI</span>
            </span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--text-muted)] mt-1">
              Smart Kitchen
            </span>
          </span>
        </button>

        {onCloseMobile ? (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden h-8 w-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <X className="w-4.5 h-4.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Navigation */}
      <nav
        aria-label="Main navigation"
        className="flex-1 px-3 py-5 overflow-y-auto space-y-1"
      >
        <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Workspace
        </p>
        {WORKSPACE_ITEMS.map((item) => {
          const Icon = item.icon
          const isActive = activePage === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onNavigate(item.id)
                onCloseMobile?.()
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                isActive
                  ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'pantry' && isAuthenticated ? (
                <span
                  aria-label={`${pantryTotal} pantry items`}
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                    pantryTotal > 0
                      ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)]'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  {pantryTotal}
                </span>
              ) : null}
            </button>
          )
        })}

        <div className="pt-5 mt-5 border-t border-[var(--border-subtle)]">
          <p className="px-3 mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Preferences
          </p>
          {PREFERENCE_ITEMS.map((item) => {
            const Icon = item.icon
            const isActive = activePage === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onNavigate(item.id)
                  onCloseMobile?.()
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] ${
                  isActive
                    ? 'bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <Icon className="w-[18px] h-[18px] shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            )
          })}
        </div>
      </nav>

      {/* User profile & auth action section */}
      <div className="p-3 border-t border-[var(--border-subtle)] space-y-2 shrink-0">
        {isAuthenticated ? (
          <>
            <button
              type="button"
              onClick={() => {
                onNavigate('settings')
                onCloseMobile?.()
              }}
              className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer text-left"
            >
              <div
                className="w-9 h-9 rounded-full bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] flex items-center justify-center text-xs font-bold shrink-0"
                aria-hidden="true"
              >
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {displayName}
                </p>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {displayEmail}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="w-full flex items-center justify-center gap-2 h-9 px-3 rounded-xl text-xs font-semibold text-[var(--status-danger)] bg-[var(--status-danger-soft)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--status-danger)]"
            >
              {isLoggingOut ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Signing out…</span>
                </>
              ) : (
                <>
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Log out</span>
                </>
              )}
            </button>
          </>
        ) : (
          <Link
            to="/login"
            onClick={() => onCloseMobile?.()}
            className="w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-semibold bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] hover:bg-[var(--brand-primary-hover)] transition-colors"
          >
            <LogIn className="w-4 h-4" aria-hidden="true" />
            <span>Sign in</span>
          </Link>
        )}
      </div>
    </div>
  )
}

export function Sidebar({
  activePage,
  onNavigate,
  mobileOpen,
  onCloseMobile,
}) {
  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-[260px] z-30">
        <SidebarContent activePage={activePage} onNavigate={onNavigate} />
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen ? (
        <div
          className="lg:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-[2px] transition-opacity"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-[272px] max-w-[85vw] h-full shadow-xl z-10">
            <SidebarContent
              activePage={activePage}
              onNavigate={onNavigate}
              onCloseMobile={onCloseMobile}
            />
          </aside>
        </div>
      ) : null}
    </>
  )
}
