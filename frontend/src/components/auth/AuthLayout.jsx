import { Link } from 'react-router-dom'
import { ArrowLeft, Leaf, ShieldCheck, Sparkles, UtensilsCrossed } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { ThemeToggle } from '../ui/ThemeToggle'

const HIGHLIGHTS = [
  {
    icon: Sparkles,
    text: 'Match recipes to what is already in your kitchen',
  },
  {
    icon: UtensilsCrossed,
    text: 'Plan weekly meals with smart shopping lists',
  },
  {
    icon: ShieldCheck,
    text: 'Hard allergy exclusions built into recommendations',
  },
]

export function AuthLayout({
  image,
  imageAlt,
  panelTitle,
  panelSubtitle,
  children,
}) {
  const { isAuthenticated } = useAuth()
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] grid grid-cols-1 lg:grid-cols-2 transition-colors duration-200">
      {/* Desktop Split-Screen Editorial Panel */}
      <aside className="hidden lg:flex relative overflow-hidden bg-[#163026] text-white flex-col justify-between p-12">
        <img
          src={image}
          alt={imageAlt}
          className="absolute inset-0 w-full h-full object-cover object-center scale-[1.01]"
        />
        <div
          className="absolute inset-0 bg-gradient-to-t from-[#0d1f18]/92 via-[#132b22]/65 to-[#0d1f18]/45"
          aria-hidden="true"
        />

        {/* Top Branding */}
        <div className="relative z-10 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-lg"
          >
            <span className="w-10 h-10 rounded-xl bg-white/15 backdrop-blur-md border border-white/20 flex items-center justify-center transition-transform duration-200 group-hover:scale-105">
              <Leaf className="w-5 h-5 text-[#e8f5ee]" aria-hidden="true" />
            </span>
            <span className="flex flex-col leading-none">
              <span className="text-xl font-bold tracking-tight text-white">
                Pantry<span className="text-[#9fd3b8]">AI</span>
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white/75 mt-1">
                Smart Kitchen
              </span>
            </span>
          </Link>
        </div>

        {/* Bottom Editorial Copy */}
        <div className="relative z-10 max-w-md space-y-6">
          <div className="space-y-3">
            <h2 className="text-3xl xl:text-[34px] font-bold tracking-tight leading-[1.18] text-white">
              {panelTitle}
            </h2>
            <p className="text-sm xl:text-[15px] text-white/82 leading-relaxed">
              {panelSubtitle}
            </p>
          </div>

          <ul className="space-y-3 pt-2 border-t border-white/15">
            {HIGHLIGHTS.map(({ icon: Icon, text }) => (
              <li
                key={text}
                className="flex items-center gap-3 text-sm text-white/90"
              >
                <span className="w-8 h-8 rounded-lg bg-white/12 backdrop-blur-sm flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-[#b7e2cb]" aria-hidden="true" />
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      {/* Form Column */}
      <main className="flex flex-col min-h-screen px-5 sm:px-8 py-6">
        <div className="flex items-center justify-between gap-3">
          {isAuthenticated ? (
            <Link
              to="/"
              className="inline-flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors rounded-lg py-1.5 px-2 -ml-2"
            >
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              <span className="hidden sm:inline">Back to Dashboard</span>
              <span className="sm:hidden">Back</span>
            </Link>
          ) : (
            <div className="hidden lg:block" aria-hidden="true" />
          )}

          <Link
            to="/"
            className="lg:hidden inline-flex items-center gap-2 font-bold text-base tracking-tight text-[var(--text-primary)]"
          >
            <span className="w-8 h-8 rounded-lg bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] flex items-center justify-center">
              <Leaf className="w-4 h-4" aria-hidden="true" />
            </span>
            <span>
              Pantry<span className="text-[var(--brand-primary)]">AI</span>
            </span>
          </Link>

          <ThemeToggle />
        </div>

        <div className="flex-1 flex items-center justify-center py-8 sm:py-10">
          <div className="w-full max-w-[430px] animate-fade-in-up">
            {children}
          </div>
        </div>
      </main>
    </div>
  )
}
