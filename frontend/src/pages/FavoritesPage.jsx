import { useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Heart,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useFavorites, useRemoveFavorite } from '../hooks/useFavorites'
import { RecipeCard } from '../components/ui/RecipeCard'
import { RecipeCardSkeleton } from '../components/ui/Skeleton'
import { SearchInput } from '../components/ui/SearchInput'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { getPantryErrorMessage } from '../components/pantry/pantryConstants'

const PAGE_LIMIT = 12

export function FavoritesPage({ onSelectRecipe, onExploreRecipes }) {
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState('newest')
  const [searchInput, setSearchInput] = useState('')

  const favoritesQuery = useFavorites({ page, limit: PAGE_LIMIT, sort })
  const removeFavoriteMutation = useRemoveFavorite({
    onSuccess: () => {
      toast('Removed from Favorites', { icon: '🤍' })
      if ((favoritesQuery.data?.data?.length || 0) === 1 && page > 1) {
        setPage((prev) => prev - 1)
      }
    },
    onError: (error) => toast.error(getPantryErrorMessage(error)),
  })

  const rawFavorites = favoritesQuery.data?.data || []
  const meta = favoritesQuery.data?.meta || {
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 0,
    unavailableCount: 0,
  }

  const needle = searchInput.trim().toLowerCase()
  const displayedFavorites = needle
    ? rawFavorites.filter((fav) => {
        if (!fav.recipe) return false
        return (
          fav.recipe.name?.toLowerCase().includes(needle) ||
          fav.recipe.cuisine?.toLowerCase().includes(needle)
        )
      })
    : rawFavorites

  return (
    <div className="space-y-7 animate-fade-in-up">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] text-xs font-semibold mb-3">
            <Heart className="w-3.5 h-3.5" aria-hidden="true" />
            {meta.total} saved recipe{meta.total === 1 ? '' : 's'}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            Favorites
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5">
            Your saved recipes, ready to revisit, cook, or schedule into a meal plan.
          </p>
        </div>

        <Button variant="secondary" size="md" onClick={onExploreRecipes}>
          <BookOpen className="w-4 h-4" aria-hidden="true" />
          Explore Recipes
        </Button>
      </section>

      {/* Search & Sort Bar */}
      <section
        aria-label="Favorites filter and sort"
        className="surface-card rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
      >
        <div className="flex-1">
          <SearchInput
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            onClear={() => setSearchInput('')}
            placeholder="Filter saved recipes on this page…"
            ariaLabel="Filter saved recipes"
          />
        </div>

        <div className="sm:w-44 shrink-0">
          <label htmlFor="fav-sort" className="sr-only">
            Sort favorites
          </label>
          <select
            id="fav-sort"
            value={sort}
            onChange={(event) => {
              setSort(event.target.value)
              setPage(1)
            }}
            className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
          >
            <option value="newest">Newest saved</option>
            <option value="oldest">Oldest saved</option>
          </select>
        </div>

        {favoritesQuery.isFetching && !favoritesQuery.isLoading ? (
          <Loader2
            className="w-4 h-4 animate-spin text-[var(--text-muted)] shrink-0 self-center"
            aria-hidden="true"
          />
        ) : null}
      </section>

      {/* Unavailable Notice */}
      {meta.unavailableCount > 0 ? (
        <div className="surface-card rounded-2xl p-4 border-l-4 border-l-[var(--status-warning)] text-xs text-[var(--text-secondary)]">
          <strong className="text-[var(--text-primary)]">
            {meta.unavailableCount} saved recipe(s) unavailable:
          </strong>{' '}
          These recipes were unpublished or removed, but remain listed so you can remove them from your favorites.
        </div>
      ) : null}

      {/* Grid */}
      {favoritesQuery.isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {Array.from({ length: 4 }).map((_, idx) => (
            <RecipeCardSkeleton key={idx} />
          ))}
        </div>
      ) : favoritesQuery.isError ? (
        <div className="surface-card rounded-2xl p-8 text-center flex flex-col items-center">
          <AlertCircle className="w-8 h-8 text-[var(--status-danger)] mb-3" aria-hidden="true" />
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            Could not load favorites
          </h2>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            {getPantryErrorMessage(favoritesQuery.error)}
          </p>
          <Button
            variant="primary"
            size="sm"
            className="mt-5"
            onClick={() => favoritesQuery.refetch()}
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : displayedFavorites.length === 0 ? (
        <EmptyState
          icon={Heart}
          title={needle ? 'No matching favorites' : 'No saved recipes yet'}
          description={
            needle
              ? `No favorites on this page matched "${searchInput}".`
              : 'Tap the heart icon on any recipe to save it here for quick access.'
          }
          actionLabel={needle ? 'Clear search' : 'Explore Recipes'}
          onAction={needle ? () => setSearchInput('') : onExploreRecipes}
        />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {displayedFavorites.map((fav) => {
              if (!fav.isAvailable || !fav.recipe) {
                return (
                  <article
                    key={fav.id}
                    className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4 border-dashed"
                  >
                    <div className="space-y-1.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--status-warning)]">
                        Unavailable recipe
                      </span>
                      <p className="text-sm font-semibold text-[var(--text-primary)]">
                        This recipe is no longer published.
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        You can safely remove this saved entry from your favorites.
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={removeFavoriteMutation.isPending}
                      onClick={() => removeFavoriteMutation.mutate(fav.recipeId)}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[var(--status-danger)]" aria-hidden="true" />
                      Remove
                    </Button>
                  </article>
                )
              }

              return (
                <RecipeCard
                  key={fav.id}
                  recipe={{
                    id: fav.recipe.id,
                    title: fav.recipe.name,
                    description: fav.recipe.description,
                    cuisine: fav.recipe.cuisine,
                    difficulty: fav.recipe.difficulty,
                    cookTime: `${fav.recipe.cookingTime} min`,
                    image: fav.recipe.imageUrl || null,
                  }}
                  isSaved
                  isSavingFavorite={removeFavoriteMutation.isPending}
                  onToggleSave={() => removeFavoriteMutation.mutate(fav.recipeId)}
                  onSelect={() => onSelectRecipe?.(fav.recipe.id)}
                />
              )
            })}
          </div>

          {meta.totalPages > 1 ? (
            <nav
              aria-label="Favorites pagination"
              className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2"
            >
              <p className="text-xs text-[var(--text-secondary)]">
                Showing page{' '}
                <span className="font-semibold text-[var(--text-primary)]">
                  {meta.page}
                </span>{' '}
                of{' '}
                <span className="font-semibold text-[var(--text-primary)]">
                  {meta.totalPages}
                </span>{' '}
                ({meta.total} saved)
              </p>

              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  disabled={page <= 1 || favoritesQuery.isFetching}
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setPage((prev) => Math.min(meta.totalPages, prev + 1))
                  }
                  disabled={page >= meta.totalPages || favoritesQuery.isFetching}
                >
                  Next
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </Button>
              </div>
            </nav>
          ) : null}
        </>
      )}
    </div>
  )
}
