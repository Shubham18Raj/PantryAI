import { Clock, Heart, Sparkles, UtensilsCrossed } from 'lucide-react'

export function RecipeCard({
  recipe,
  isSaved = false,
  isSavingFavorite = false,
  onToggleSave,
  onSelect,
}) {
  const hasImage = Boolean(recipe.image)
  const hasMatch =
    typeof recipe.matchPercent === 'number' &&
    Number.isFinite(recipe.matchPercent)

  return (
    <article className="surface-card surface-card-hover rounded-2xl overflow-hidden flex flex-col h-full group">
      <div className="relative h-44 w-full overflow-hidden bg-[var(--bg-subtle)]">
        {hasImage ? (
          <>
            <img
              src={recipe.image}
              alt={recipe.title}
              loading="lazy"
              className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.04]"
            />
            <div
              className="absolute inset-0 bg-gradient-to-t from-black/45 via-black/5 to-transparent pointer-events-none"
              aria-hidden="true"
            />
          </>
        ) : (
          <div
            className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[var(--brand-primary-soft)] via-[var(--bg-subtle)] to-[var(--brand-sage-soft)] text-[var(--brand-primary)]"
            aria-hidden="true"
          >
            <UtensilsCrossed className="w-8 h-8 opacity-75" />
            <span className="text-[11px] font-semibold uppercase tracking-widest opacity-80">
              {recipe.cuisine}
            </span>
          </div>
        )}
        {hasMatch ? (
          <div className="absolute top-3 left-3 flex items-center gap-1.5">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/95 text-[#1e4d3b] shadow-xs">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              {recipe.matchPercent}% match
            </span>
          </div>
        ) : null}
        {onToggleSave ? (
          <button
            type="button"
            disabled={isSavingFavorite}
            onClick={() => onToggleSave(recipe)}
            aria-label={isSaved ? `Remove ${recipe.title} from favorites` : `Save ${recipe.title} to favorites`}
            aria-pressed={isSaved}
            className={`absolute top-3 right-3 h-8 w-8 rounded-full flex items-center justify-center backdrop-blur-md transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
              isSaved
                ? 'bg-[#c86d51] text-white shadow-sm'
                : 'bg-white/90 text-[#1c2420] hover:bg-white'
            }`}
          >
            <Heart
              className="w-4 h-4"
              fill={isSaved ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
          </button>
        ) : null}
        {recipe.cookTime ? (
          <span
            className={`absolute bottom-3 left-3 inline-flex items-center gap-1 text-[11px] font-medium ${
              hasImage ? 'text-white/95' : 'text-[var(--text-secondary)]'
            }`}
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            {recipe.cookTime}
          </span>
        ) : null}
      </div>

      <div className="p-4 flex flex-col flex-1">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-sage)]">
          <span>{recipe.cuisine}</span>
          {recipe.difficulty ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{recipe.difficulty}</span>
            </>
          ) : null}
        </div>
        <h3 className="text-[15px] font-semibold text-[var(--text-primary)] mt-1 leading-snug line-clamp-2 min-h-[2.625rem]">
          {recipe.title}
        </h3>
        <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed line-clamp-2 flex-1">
          {recipe.description}
        </p>
        <div className="flex items-center justify-between gap-2 pt-3.5 mt-3.5 border-t border-[var(--border-subtle)]">
          <span className="text-xs font-medium text-[var(--text-muted)]">
            {typeof recipe.missingCount === 'number'
              ? recipe.missingCount === 0
                ? 'All ingredients ready'
                : `${recipe.missingCount} missing ingredient${recipe.missingCount > 1 ? 's' : ''}`
              : 'Published recipe'}
          </span>
          <button
            type="button"
            onClick={() => onSelect?.(recipe)}
            className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
          >
            View details
          </button>
        </div>
      </div>
    </article>
  )
}
