import { useEffect, useState } from 'react'
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FilterX,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../context/useAuth'
import { useRecipes, useRecipeSearch } from '../hooks/useRecipes'
import {
  useAddFavorite,
  useFavorites,
  useRemoveFavorite,
} from '../hooks/useFavorites'
import { SearchInput } from '../components/ui/SearchInput'
import { RecipeCard } from '../components/ui/RecipeCard'
import { RecipeCardSkeleton } from '../components/ui/Skeleton'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { getPantryErrorMessage } from '../components/pantry/pantryConstants'

const PAGE_LIMIT = 12

const DIFFICULTY_OPTIONS = [
  { value: 'easy', label: 'Easy' },
  { value: 'medium', label: 'Medium' },
  { value: 'hard', label: 'Hard' },
]

const DIET_OPTIONS = [
  { value: 'vegetarian', label: 'Vegetarian' },
  { value: 'vegan', label: 'Vegan' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'non-vegetarian', label: 'Non-Vegetarian' },
  { value: 'gluten-free', label: 'Gluten-Free' },
  { value: 'dairy-free', label: 'Dairy-Free' },
  { value: 'nut-free', label: 'Nut-Free' },
]

function useDebouncedValue(value, delayMs = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

export function RecipesPage({ onSelectRecipe }) {
  const { isAuthenticated } = useAuth()

  const [searchInput, setSearchInput] = useState('')
  const [cuisine, setCuisine] = useState('')
  const [difficulty, setDifficulty] = useState('')
  const [diet, setDiet] = useState('')
  const [sort, setSort] = useState('newest')
  const [sortExplicit, setSortExplicit] = useState(false)
  const [page, setPage] = useState(1)

  const debouncedSearch = useDebouncedValue(searchInput.trim(), 250)
  const debouncedCuisine = useDebouncedValue(cuisine.trim().toLowerCase(), 300)
  const isSearching = debouncedSearch.length > 0

  const sharedParams = {
    page,
    limit: PAGE_LIMIT,
    ...(debouncedCuisine.length >= 2 ? { cuisine: debouncedCuisine } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(diet ? { diet } : {}),
    ...(!isSearching || sortExplicit ? { sort } : {}),
  }

  const listQuery = useRecipes(sharedParams, { enabled: !isSearching })
  const searchQuery = useRecipeSearch(debouncedSearch, sharedParams, {
    enabled: isSearching,
  })
  const favoritesQuery = useFavorites(
    { page: 1, limit: 50 },
    { enabled: isAuthenticated },
  )

  const addFavoriteMutation = useAddFavorite({
    onSuccess: () => toast.success('Saved to Favorites'),
    onError: (error) => toast.error(getPantryErrorMessage(error)),
  })
  const removeFavoriteMutation = useRemoveFavorite({
    onSuccess: () => toast('Removed from Favorites', { icon: '🤍' }),
    onError: (error) => toast.error(getPantryErrorMessage(error)),
  })

  const activeQuery = isSearching ? searchQuery : listQuery
  const recipes = activeQuery.data?.data || []
  const meta = activeQuery.data?.meta || {
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  }

  const savedRecipeIds = new Set(
    (favoritesQuery.data?.data || []).map((fav) => fav.recipeId),
  )
  const isTogglingFavorite =
    addFavoriteMutation.isPending || removeFavoriteMutation.isPending

  const handleToggleFavorite = (recipe) => {
    if (!isAuthenticated) {
      toast('Sign in to save favorite recipes', { icon: '🔐' })
      return
    }
    if (savedRecipeIds.has(recipe.id)) {
      removeFavoriteMutation.mutate(recipe.id)
    } else {
      addFavoriteMutation.mutate(recipe.id)
    }
  }

  const handleClearFilters = () => {
    setSearchInput('')
    setCuisine('')
    setDifficulty('')
    setDiet('')
    setSort('newest')
    setSortExplicit(false)
    setPage(1)
  }

  const hasActiveFilters = Boolean(
    searchInput.trim() || cuisine.trim() || difficulty || diet,
  )

  return (
    <div className="space-y-7 animate-fade-in-up">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--brand-sage-soft)] text-[var(--brand-sage)] text-xs font-semibold mb-3">
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            {meta.total} published recipe{meta.total === 1 ? '' : 's'}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            Explore Recipes
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5 max-w-2xl">
            Discover curated recipes, filter by cuisine, difficulty, or diet, and check live ingredient availability against your pantry.
          </p>
        </div>

        {activeQuery.isFetching && !activeQuery.isLoading ? (
          <span
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] shrink-0"
            aria-live="polite"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            Updating…
          </span>
        ) : null}
      </section>

      {/* Search & Filters */}
      <section
        aria-label="Recipe search and filters"
        className="surface-card rounded-2xl p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4">
            <SearchInput
              value={searchInput}
              onChange={(event) => {
                setSearchInput(event.target.value)
                setPage(1)
              }}
              onClear={() => {
                setSearchInput('')
                setPage(1)
              }}
              placeholder="Search recipes by title or description…"
              ariaLabel="Search recipes"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="recipe-filter-cuisine" className="sr-only">
              Filter by cuisine
            </label>
            <input
              id="recipe-filter-cuisine"
              type="text"
              value={cuisine}
              onChange={(event) => {
                setCuisine(event.target.value)
                setPage(1)
              }}
              placeholder="Cuisine (e.g., indian)"
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="recipe-filter-difficulty" className="sr-only">
              Filter by difficulty
            </label>
            <select
              id="recipe-filter-difficulty"
              value={difficulty}
              onChange={(event) => {
                setDifficulty(event.target.value)
                setPage(1)
              }}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            >
              <option value="">All levels</option>
              {DIFFICULTY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="recipe-filter-diet" className="sr-only">
              Filter by diet
            </label>
            <select
              id="recipe-filter-diet"
              value={diet}
              onChange={(event) => {
                setDiet(event.target.value)
                setPage(1)
              }}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            >
              <option value="">Any diet</option>
              {DIET_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="recipe-sort" className="sr-only">
              Sort recipes
            </label>
            <select
              id="recipe-sort"
              value={isSearching && !sortExplicit ? 'relevance' : sort}
              onChange={(event) => {
                const value = event.target.value
                if (value === 'relevance') {
                  setSortExplicit(false)
                  setSort('newest')
                } else {
                  setSortExplicit(true)
                  setSort(value)
                }
                setPage(1)
              }}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            >
              {isSearching ? (
                <option value="relevance">Most relevant</option>
              ) : null}
              <option value="newest">Newest first</option>
              <option value="cookingTime">Fastest cook time</option>
              <option value="name">Name (A–Z)</option>
            </select>
          </div>
        </div>

        {hasActiveFilters ? (
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
            <p className="text-xs text-[var(--text-muted)]">
              Showing {meta.total} recipe{meta.total === 1 ? '' : 's'}
              {debouncedSearch ? ` matching "${debouncedSearch}"` : ''}
            </p>
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
            >
              <FilterX className="w-3.5 h-3.5" aria-hidden="true" />
              Clear filters
            </button>
          </div>
        ) : null}
      </section>

      {/* Recipe Grid */}
      <section aria-label="Recipe catalog results" className="space-y-5">
        {activeQuery.isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <RecipeCardSkeleton key={idx} />
            ))}
          </div>
        ) : activeQuery.isError ? (
          <div className="surface-card rounded-2xl p-8 text-center flex flex-col items-center">
            <span className="w-12 h-12 rounded-2xl bg-[var(--status-danger-soft)] text-[var(--status-danger)] flex items-center justify-center mb-4">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </span>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Could not load recipes
            </h2>
            <p className="text-sm text-[var(--text-secondary)] max-w-md mt-1.5">
              {getPantryErrorMessage(activeQuery.error)}
            </p>
            <Button
              variant="primary"
              size="sm"
              className="mt-5"
              onClick={() => activeQuery.refetch()}
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : recipes.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No recipes found"
            description={
              hasActiveFilters
                ? 'Try clearing or adjusting your search query and filters.'
                : 'No published recipes are currently available in the database.'
            }
            actionLabel={hasActiveFilters ? 'Clear filters' : undefined}
            onAction={hasActiveFilters ? handleClearFilters : undefined}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
              {recipes.map((recipe) => (
                <RecipeCard
                  key={recipe.id}
                  recipe={{
                    id: recipe.id,
                    title: recipe.name,
                    description: recipe.description,
                    cuisine: recipe.cuisine,
                    difficulty: recipe.difficulty,
                    cookTime: `${recipe.cookingTime} min`,
                    image: recipe.imageUrl || null,
                  }}
                  isSaved={savedRecipeIds.has(recipe.id)}
                  isSavingFavorite={isTogglingFavorite}
                  onToggleSave={handleToggleFavorite}
                  onSelect={() => onSelectRecipe(recipe.id)}
                />
              ))}
            </div>

            {meta.totalPages > 1 ? (
              <nav
                aria-label="Recipe pagination"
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
                  ({meta.total} total recipe{meta.total === 1 ? '' : 's'})
                </p>

                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                    disabled={page <= 1 || activeQuery.isFetching}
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
                    disabled={page >= meta.totalPages || activeQuery.isFetching}
                  >
                    Next
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              </nav>
            ) : null}
          </>
        )}
      </section>
    </div>
  )
}
