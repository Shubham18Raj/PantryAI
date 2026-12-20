import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  FilterX,
  Loader2,
  RefreshCw,
  Sprout,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../context/useAuth'
import { useIngredients, useIngredientSearch } from '../hooks/useIngredients'
import { useCreatePantryItem } from '../hooks/usePantry'
import { SearchInput } from '../components/ui/SearchInput'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { EmptyState } from '../components/ui/EmptyState'
import { IngredientCatalogCard } from '../components/ingredients/IngredientCatalogCard'
import { IngredientDetailModal } from '../components/ingredients/IngredientDetailModal'
import { PantryItemModal } from '../components/pantry/PantryItemModal'
import {
  INGREDIENT_CATEGORIES,
  getPantryErrorMessage,
} from '../components/pantry/pantryConstants'

const PAGE_LIMIT = 12

function useDebouncedValue(value, delayMs = 250) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

function CatalogCardSkeleton() {
  return (
    <div className="surface-card rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <Skeleton className="w-11 h-11 rounded-xl" />
        <Skeleton className="h-6 w-20 rounded-full" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
        <Skeleton className="h-3 w-full" />
      </div>
      <div className="flex items-center justify-between pt-3 border-t border-[var(--border-subtle)]">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-16 rounded-lg" />
      </div>
    </div>
  )
}

export function IngredientsPage() {
  const navigate = useNavigate()
  const { isAuthenticated } = useAuth()

  const [searchInput, setSearchInput] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState('name')
  const [sortExplicit, setSortExplicit] = useState(false)
  const [page, setPage] = useState(1)

  const [detailTarget, setDetailTarget] = useState(null)
  const [pantryModalIngredient, setPantryModalIngredient] = useState(null)
  const [pantryModalError, setPantryModalError] = useState(null)

  const debouncedSearch = useDebouncedValue(searchInput.trim(), 250)
  const isSearching = debouncedSearch.length > 0

  const sharedParams = {
    page,
    limit: PAGE_LIMIT,
    ...(category ? { category } : {}),
    // When searching without an explicit sort choice, omit sort so the backend
    // uses MongoDB textScore relevance ranking.
    ...(!isSearching || sortExplicit ? { sort } : {}),
  }

  const listQuery = useIngredients(sharedParams, { enabled: !isSearching })
  const searchQuery = useIngredientSearch(debouncedSearch, sharedParams, {
    enabled: isSearching,
  })

  const activeQuery = isSearching ? searchQuery : listQuery
  const ingredients = activeQuery.data?.data || []
  const meta = activeQuery.data?.meta || {
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  }

  const createPantryMutation = useCreatePantryItem({
    onSuccess: (response) => {
      const name = response?.data?.ingredient?.name || 'Ingredient'
      toast.success(`Added "${name}" to My Pantry`)
      setPantryModalIngredient(null)
      setPantryModalError(null)
    },
    onError: (error) => {
      setPantryModalError(error)
    },
  })

  const handleOpenAddToPantry = (ingredient) => {
    if (!isAuthenticated) {
      toast('Please sign in to add ingredients to your pantry', { icon: '🔐' })
      navigate('/login')
      return
    }
    setDetailTarget(null)
    setPantryModalError(null)
    setPantryModalIngredient(ingredient)
  }

  const handleClearFilters = () => {
    setSearchInput('')
    setCategory('')
    setSort('name')
    setSortExplicit(false)
    setPage(1)
  }

  const hasActiveFilters = Boolean(category || searchInput.trim())

  return (
    <div className="space-y-7 animate-fade-in-up">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--brand-sage-soft)] text-[var(--brand-sage)] text-xs font-semibold mb-3">
            <Sprout className="w-3.5 h-3.5" aria-hidden="true" />
            {meta.total} ingredient{meta.total === 1 ? '' : 's'} in catalog
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            Explore Ingredients
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5 max-w-2xl">
            Browse the PantryAI ingredient catalog, inspect supported units and conversions, and add items straight to your pantry.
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

      {/* Search + Sort + Category Pills */}
      <section
        aria-label="Ingredient search and category filters"
        className="surface-card rounded-2xl p-4 space-y-4"
      >
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="flex-1">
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
              placeholder="Search ingredients or aliases (e.g., aloo, potato, cilantro)…"
              ariaLabel="Search ingredient catalog"
            />
          </div>

          <div className="sm:w-44 shrink-0">
            <label htmlFor="ingredient-sort" className="sr-only">
              Sort ingredients
            </label>
            <select
              id="ingredient-sort"
              value={isSearching && !sortExplicit ? 'relevance' : sort}
              onChange={(event) => {
                const value = event.target.value
                if (value === 'relevance') {
                  setSortExplicit(false)
                  setSort('name')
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
              <option value="name">Name (A–Z)</option>
              <option value="newest">Newest added</option>
            </select>
          </div>
        </div>

        {/* Category Navigation Pills */}
        <div
          role="tablist"
          aria-label="Ingredient categories"
          className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={category === ''}
            onClick={() => {
              setCategory('')
              setPage(1)
            }}
            className={`h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
              category === ''
                ? 'bg-[var(--brand-primary)] text-[var(--brand-primary-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            All categories
          </button>
          {INGREDIENT_CATEGORIES.map((opt) => {
            const selected = category === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setCategory(opt.value)
                  setPage(1)
                }}
                className={`h-8 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  selected
                    ? 'bg-[var(--brand-primary)] text-[var(--brand-primary-fg)]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>

        {hasActiveFilters ? (
          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
            <p className="text-xs text-[var(--text-muted)]">
              Showing {meta.total} result{meta.total === 1 ? '' : 's'}
              {debouncedSearch ? ` for "${debouncedSearch}"` : ''}
              {category ? ` in ${category}` : ''}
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

      {/* Catalog Grid */}
      <section aria-label="Ingredient catalog results" className="space-y-5">
        {activeQuery.isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
            {Array.from({ length: 8 }).map((_, index) => (
              <CatalogCardSkeleton key={index} />
            ))}
          </div>
        ) : activeQuery.isError ? (
          <div className="surface-card rounded-2xl p-8 text-center flex flex-col items-center">
            <span className="w-12 h-12 rounded-2xl bg-[var(--status-danger-soft)] text-[var(--status-danger)] flex items-center justify-center mb-4">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </span>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Could not load ingredients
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
        ) : ingredients.length === 0 ? (
          <EmptyState
            icon={Sprout}
            title="No ingredients found"
            description={
              hasActiveFilters
                ? 'Try a different keyword or clear your active category filter.'
                : 'The ingredient catalog is currently empty.'
            }
            actionLabel={hasActiveFilters ? 'Clear filters' : undefined}
            onAction={hasActiveFilters ? handleClearFilters : undefined}
          />
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
              {ingredients.map((ingredient) => (
                <IngredientCatalogCard
                  key={ingredient.id}
                  ingredient={ingredient}
                  onView={setDetailTarget}
                  onAddToPantry={handleOpenAddToPantry}
                />
              ))}
            </div>

            {meta.totalPages > 1 ? (
              <nav
                aria-label="Ingredient catalog pagination"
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
                  ({meta.total} total ingredient{meta.total === 1 ? '' : 's'})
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

      {/* Ingredient Detail Modal */}
      <IngredientDetailModal
        ingredientSummary={detailTarget}
        isAuthenticated={isAuthenticated}
        onClose={() => setDetailTarget(null)}
        onAddToPantry={handleOpenAddToPantry}
      />

      {/* Reused Add to Pantry Modal with preselected ingredient */}
      {pantryModalIngredient ? (
        <PantryItemModal
          mode="add"
          initialIngredient={pantryModalIngredient}
          isSaving={createPantryMutation.isPending}
          apiError={pantryModalError}
          onClose={() => {
            if (!createPantryMutation.isPending) {
              setPantryModalIngredient(null)
              setPantryModalError(null)
            }
          }}
          onSubmit={(payload) => {
            setPantryModalError(null)
            createPantryMutation.mutate(payload)
          }}
        />
      ) : null}
    </div>
  )
}
