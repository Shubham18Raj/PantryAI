import { useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  FilterX,
  Loader2,
  Package,
  PackageMinus,
  Plus,
  RefreshCw,
} from 'lucide-react'
import toast from 'react-hot-toast'
import {
  useCreatePantryItem,
  useDeletePantryItem,
  useExpiringPantryItems,
  usePantryItems,
  useUpdatePantryItem,
} from '../hooks/usePantry'
import { useIngredientSearch } from '../hooks/useIngredients'
import { StatCard } from '../components/ui/StatCard'
import { Button } from '../components/ui/Button'
import { SearchInput } from '../components/ui/SearchInput'
import { Skeleton } from '../components/ui/Skeleton'
import { EmptyState } from '../components/ui/EmptyState'
import { PantryItemCard } from '../components/pantry/PantryItemCard'
import { PantryItemModal } from '../components/pantry/PantryItemModal'
import { DeletePantryModal } from '../components/pantry/DeletePantryModal'
import {
  EXPIRY_STATUS_OPTIONS,
  INGREDIENT_CATEGORIES,
  PANTRY_SORT_OPTIONS,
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

function PantryCardSkeleton() {
  return (
    <div className="surface-card rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-2 flex-1">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-5 w-36" />
        </div>
        <Skeleton className="h-6 w-16" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-6 w-28 rounded-full" />
        <Skeleton className="h-4 w-20" />
      </div>
      <div className="flex justify-end gap-2 pt-3 border-t border-[var(--border-subtle)]">
        <Skeleton className="h-8 w-16 rounded-lg" />
        <Skeleton className="h-8 w-20 rounded-lg" />
      </div>
    </div>
  )
}

export function PantryPage() {
  const [searchInput, setSearchInput] = useState('')
  const [category, setCategory] = useState('')
  const [expiryStatus, setExpiryStatus] = useState('')
  const [lowStockOnly, setLowStockOnly] = useState(false)
  const [sort, setSort] = useState('updated')
  const [page, setPage] = useState(1)

  const [modalState, setModalState] = useState(null) // { mode: 'add' | 'edit', item? }
  const [modalError, setModalError] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteError, setDeleteError] = useState('')

  const debouncedSearch = useDebouncedValue(searchInput.trim(), 250)

  const queryParams = useMemo(() => {
    const params = { page, limit: PAGE_LIMIT, sort }
    if (category) params.category = category
    if (expiryStatus) params.expiryStatus = expiryStatus
    if (lowStockOnly) params.lowStock = true
    return params
  }, [page, sort, category, expiryStatus, lowStockOnly])

  const pantryQuery = usePantryItems(queryParams)

  // Live overview counters from real backend endpoints
  const totalCountQuery = usePantryItems({ page: 1, limit: 1 })
  const expiringCountQuery = useExpiringPantryItems({
    days: 7,
    page: 1,
    limit: 1,
  })
  const lowStockCountQuery = usePantryItems({
    lowStock: true,
    page: 1,
    limit: 1,
  })

  // Optional ingredient catalog search to match aliases/names accurately
  const ingredientSearchQuery = useIngredientSearch(
    debouncedSearch,
    { page: 1, limit: 50 },
    { enabled: debouncedSearch.length > 0 },
  )

  const createMutation = useCreatePantryItem({
    onSuccess: (response) => {
      const name = response?.data?.ingredient?.name || 'Ingredient'
      toast.success(`Added "${name}" to your pantry`)
      setModalState(null)
      setModalError(null)
      setPage(1)
    },
    onError: (error) => {
      setModalError(error)
    },
  })

  const updateMutation = useUpdatePantryItem({
    onSuccess: (response) => {
      const name = response?.data?.ingredient?.name || 'Pantry item'
      toast.success(`Updated "${name}"`)
      setModalState(null)
      setModalError(null)
    },
    onError: (error) => {
      setModalError(error)
    },
  })

  const deleteMutation = useDeletePantryItem({
    onSuccess: () => {
      const name = deleteTarget?.ingredient?.name || 'Pantry item'
      toast.success(`Removed "${name}" from your pantry`)
      setDeleteTarget(null)
      setDeleteError('')
      // Step back a page if we just removed the last item on a later page
      if ((pantryQuery.data?.data?.length || 0) === 1 && page > 1) {
        setPage((prev) => prev - 1)
      }
    },
    onError: (error) => {
      setDeleteError(getPantryErrorMessage(error, 'Could not delete item.'))
    },
  })

  const rawItems = pantryQuery.data?.data || []
  const meta = pantryQuery.data?.meta || {
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  }

  const matchedIngredientIds = new Set(
    (ingredientSearchQuery.data?.data || []).map((item) => item.id),
  )

  // GET /api/v1/pantry does not accept a `q` query parameter, so search matches
  // the current page's ingredient name/normalized name plus catalog search IDs.
  const displayedItems = debouncedSearch
    ? rawItems.filter((item) => {
        const ing = item.ingredient || {}
        const needle = debouncedSearch.toLowerCase()
        return (
          matchedIngredientIds.has(ing.id) ||
          ing.name?.toLowerCase().includes(needle) ||
          ing.normalizedName?.toLowerCase().includes(needle)
        )
      })
    : rawItems

  const hasActiveFilters = Boolean(
    category || expiryStatus || lowStockOnly || searchInput.trim(),
  )
  const totalOverall = totalCountQuery.data?.meta?.total ?? 0
  const expiringTotal = expiringCountQuery.data?.meta?.total ?? 0
  const lowStockTotal = lowStockCountQuery.data?.meta?.total ?? 0

  const handleClearFilters = () => {
    setSearchInput('')
    setCategory('')
    setExpiryStatus('')
    setLowStockOnly(false)
    setSort('updated')
    setPage(1)
  }

  const openAddModal = () => {
    setModalError(null)
    setModalState({ mode: 'add', item: null })
  }

  const openEditModal = (item) => {
    setModalError(null)
    setModalState({ mode: 'edit', item })
  }

  const handleModalSubmit = (payload) => {
    setModalError(null)
    if (modalState?.mode === 'edit' && modalState.item?.id) {
      updateMutation.mutate({ id: modalState.item.id, data: payload })
    } else {
      createMutation.mutate(payload)
    }
  }

  const isSaving = createMutation.isPending || updateMutation.isPending

  return (
    <div className="space-y-7 animate-fade-in-up">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            My Pantry
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5">
            Track stocked ingredients, quantities, expiry dates, and low-stock alerts in real time.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {pantryQuery.isFetching && !pantryQuery.isLoading ? (
            <span
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]"
              aria-live="polite"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              Refreshing
            </span>
          ) : null}
          <Button variant="primary" size="md" onClick={openAddModal}>
            <Plus className="w-4 h-4" aria-hidden="true" />
            Add Ingredient
          </Button>
        </div>
      </section>

      {/* Live Overview Stats */}
      <section
        aria-label="Pantry summary statistics"
        className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5"
      >
        <StatCard
          label="Total Ingredients"
          value={totalCountQuery.isLoading ? '—' : totalOverall}
          hint="Unique items stocked"
          icon={Package}
          tone="forest"
          onClick={handleClearFilters}
        />
        <StatCard
          label="Expiring Soon"
          value={expiringCountQuery.isLoading ? '—' : expiringTotal}
          hint="Within 7 days or expired"
          icon={Clock}
          tone="terracotta"
          badge={expiringTotal > 0 ? 'Use first' : undefined}
          onClick={() => {
            setCategory('')
            setLowStockOnly(false)
            setExpiryStatus('expiring_soon')
            setSort('expiry')
            setPage(1)
          }}
        />
        <StatCard
          label="Low Stock"
          value={lowStockCountQuery.isLoading ? '—' : lowStockTotal}
          hint="At or below alert threshold"
          icon={PackageMinus}
          tone="warning"
          onClick={() => {
            setCategory('')
            setExpiryStatus('')
            setLowStockOnly(true)
            setPage(1)
          }}
        />
      </section>

      {/* Search & Filters */}
      <section
        aria-label="Pantry search and filters"
        className="surface-card rounded-2xl p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4">
            <SearchInput
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onClear={() => setSearchInput('')}
              placeholder="Search stocked ingredients…"
              ariaLabel="Search stocked ingredients"
            />
          </div>

          <div className="md:col-span-3">
            <label htmlFor="pantry-filter-category" className="sr-only">
              Filter by category
            </label>
            <select
              id="pantry-filter-category"
              value={category}
              onChange={(event) => {
                setCategory(event.target.value)
                setPage(1)
              }}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            >
              <option value="">All categories</option>
              {INGREDIENT_CATEGORIES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="pantry-filter-expiry" className="sr-only">
              Filter by expiry status
            </label>
            <select
              id="pantry-filter-expiry"
              value={expiryStatus}
              onChange={(event) => {
                setExpiryStatus(event.target.value)
                setPage(1)
              }}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            >
              <option value="">All expiry statuses</option>
              {EXPIRY_STATUS_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="pantry-sort" className="sr-only">
              Sort pantry items
            </label>
            <select
              id="pantry-sort"
              value={sort}
              onChange={(event) => {
                setSort(event.target.value)
                setPage(1)
              }}
              className="w-full h-10 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-sm text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            >
              {PANTRY_SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setLowStockOnly((prev) => !prev)
                setPage(1)
              }}
              aria-pressed={lowStockOnly}
              className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                lowStockOnly
                  ? 'bg-[var(--status-warning-soft)] text-[var(--status-warning)] border-[var(--status-warning)]/30'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
              }`}
            >
              <PackageMinus className="w-3.5 h-3.5" aria-hidden="true" />
              Low stock only
            </button>

            {debouncedSearch ? (
              <span className="text-xs text-[var(--text-muted)]">
                Filtering current page by &ldquo;{debouncedSearch}&rdquo;
              </span>
            ) : null}
          </div>

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer"
            >
              <FilterX className="w-3.5 h-3.5" aria-hidden="true" />
              Clear filters
            </button>
          ) : null}
        </div>
      </section>

      {/* Inventory Content */}
      <section aria-label="Pantry inventory items" className="space-y-5">
        {pantryQuery.isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
            {Array.from({ length: 6 }).map((_, index) => (
              <PantryCardSkeleton key={index} />
            ))}
          </div>
        ) : pantryQuery.isError ? (
          <div className="surface-card rounded-2xl p-8 text-center flex flex-col items-center">
            <span className="w-12 h-12 rounded-2xl bg-[var(--status-danger-soft)] text-[var(--status-danger)] flex items-center justify-center mb-4">
              <AlertCircle className="w-6 h-6" aria-hidden="true" />
            </span>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Could not load your pantry
            </h2>
            <p className="text-sm text-[var(--text-secondary)] max-w-md mt-1.5">
              {getPantryErrorMessage(pantryQuery.error)}
            </p>
            <Button
              variant="primary"
              size="sm"
              className="mt-5"
              onClick={() => pantryQuery.refetch()}
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : displayedItems.length === 0 ? (
          hasActiveFilters ? (
            <EmptyState
              icon={FilterX}
              title="No matching pantry items"
              description="Try adjusting your search query, category, expiry status, or low-stock filter."
              actionLabel="Clear filters"
              onAction={handleClearFilters}
            />
          ) : (
            <EmptyState
              icon={Package}
              title="Your pantry is empty"
              description="Add ingredients you have at home to track freshness, low-stock alerts, and recipe matches."
              actionLabel="Add Ingredient"
              onAction={openAddModal}
            />
          )
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
              {displayedItems.map((item) => (
                <PantryItemCard
                  key={item.id}
                  item={item}
                  onEdit={openEditModal}
                  onDelete={(target) => {
                    setDeleteError('')
                    setDeleteTarget(target)
                  }}
                />
              ))}
            </div>

            {/* Backend Pagination */}
            {meta.totalPages > 1 ? (
              <nav
                aria-label="Pantry pagination"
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
                  ({meta.total} total item{meta.total === 1 ? '' : 's'})
                </p>

                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                    disabled={page <= 1 || pantryQuery.isFetching}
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
                    disabled={page >= meta.totalPages || pantryQuery.isFetching}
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

      {/* Add / Edit Modal */}
      {modalState ? (
        <PantryItemModal
          mode={modalState.mode}
          item={modalState.item}
          isSaving={isSaving}
          apiError={modalError}
          onClose={() => {
            if (!isSaving) {
              setModalState(null)
              setModalError(null)
            }
          }}
          onSubmit={handleModalSubmit}
        />
      ) : null}

      {/* Delete Confirmation Modal */}
      <DeletePantryModal
        item={deleteTarget}
        isDeleting={deleteMutation.isPending}
        errorMessage={deleteError}
        onCancel={() => {
          if (!deleteMutation.isPending) {
            setDeleteTarget(null)
            setDeleteError('')
          }
        }}
        onConfirm={() => {
          if (deleteTarget?.id) {
            setDeleteError('')
            deleteMutation.mutate(deleteTarget.id)
          }
        }}
      />
    </div>
  )
}
