import { useState } from 'react'
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarDays,
  Clock,
  Heart,
  Package,
  PackageMinus,
  Plus,
  RefreshCw,
  Sprout,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../context/useAuth'
import {
  useCreatePantryItem,
  useExpiringPantryItems,
  usePantryItems,
} from '../hooks/usePantry'
import { useRecommendedRecipes } from '../hooks/useRecipes'
import {
  useAddFavorite,
  useFavorites,
  useRemoveFavorite,
} from '../hooks/useFavorites'
import { useMealPlanDetail, useMealPlans } from '../hooks/useMealPlans'
import { StatCard } from '../components/ui/StatCard'
import { RecipeCard } from '../components/ui/RecipeCard'
import { Button } from '../components/ui/Button'
import { EmptyState } from '../components/ui/EmptyState'
import { RecipeCardSkeleton, Skeleton } from '../components/ui/Skeleton'
import { SearchInput } from '../components/ui/SearchInput'
import { PantryItemModal } from '../components/pantry/PantryItemModal'
import {
  formatCategoryLabel,
  formatExpiryDate,
  formatQuantity,
  getExpiryRelativeLabel,
  getPantryErrorMessage,
} from '../components/pantry/pantryConstants'

function getFormattedDate() {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date())
}

function getTodayIsoUtc() {
  return new Date().toISOString().slice(0, 10)
}

function getGreeting() {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

function formatMealDate(isoDate) {
  if (!isoDate) return ''
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(isoDate))
}

function InsightsSkeleton() {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: 3 }).map((_, idx) => (
        <div
          key={idx}
          className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[var(--bg-subtle)]/70"
        >
          <div className="space-y-1.5 flex-1">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
      ))}
    </div>
  )
}

export function Dashboard({
  searchQuery = '',
  onSearchChange,
  onClearSearch,
  onNavigate,
  onSelectRecipe,
}) {
  const { user, isAuthenticated } = useAuth()
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [addModalError, setAddModalError] = useState(null)

  const todayIso = getTodayIsoUtc()

  // Live backend queries (totalCount reuses the exact Sidebar cache key)
  const totalPantryQuery = usePantryItems(
    { page: 1, limit: 1 },
    { enabled: isAuthenticated },
  )
  const expiringQuery = useExpiringPantryItems(
    { days: 7, page: 1, limit: 5 },
    { enabled: isAuthenticated },
  )
  const lowStockQuery = usePantryItems(
    { lowStock: true, page: 1, limit: 5 },
    { enabled: isAuthenticated },
  )
  const favoritesQuery = useFavorites(
    { page: 1, limit: 50 },
    { enabled: isAuthenticated },
  )
  const recommendationsQuery = useRecommendedRecipes(
    { page: 1, limit: 4, expiringSoonDays: 7 },
    { enabled: isAuthenticated },
  )
  const activePlansQuery = useMealPlans(
    { activeOn: todayIso, page: 1, limit: 1 },
    { enabled: isAuthenticated },
  )

  const activePlanSummary = activePlansQuery.data?.data?.[0] || null
  const activePlanDetailQuery = useMealPlanDetail(activePlanSummary?.id, {
    enabled: isAuthenticated && Boolean(activePlanSummary?.id),
  })

  const createPantryMutation = useCreatePantryItem({
    onSuccess: (response) => {
      const name = response?.data?.ingredient?.name || 'Ingredient'
      toast.success(`Added "${name}" to My Pantry`)
      setAddModalOpen(false)
      setAddModalError(null)
    },
    onError: (error) => {
      setAddModalError(error)
    },
  })

  const addFavoriteMutation = useAddFavorite({
    onSuccess: () => toast.success('Saved to Favorites'),
    onError: (error) => toast.error(getPantryErrorMessage(error)),
  })

  const removeFavoriteMutation = useRemoveFavorite({
    onSuccess: () => toast('Removed from Favorites', { icon: '🤍' }),
    onError: (error) => toast.error(getPantryErrorMessage(error)),
  })

  const firstName = user?.name?.split(' ')[0] || 'Chef'
  const normalizedQuery = searchQuery.trim().toLowerCase()

  const totalPantry = totalPantryQuery.data?.meta?.total
  const expiringTotal = expiringQuery.data?.meta?.total
  const lowStockTotal = lowStockQuery.data?.meta?.total
  const savedTotal = favoritesQuery.data?.meta?.total

  const savedRecipeIds = new Set(
    (favoritesQuery.data?.data || []).map((fav) => fav.recipeId),
  )

  const expiringItems = expiringQuery.data?.data || []
  const lowStockItems = lowStockQuery.data?.data || []

  const filteredExpiring = normalizedQuery
    ? expiringItems.filter((item) =>
        item.ingredient?.name?.toLowerCase().includes(normalizedQuery),
      )
    : expiringItems

  const rawRecommendations = recommendationsQuery.data?.data || []
  const mappedRecommendations = rawRecommendations.map((entry) => ({
    id: entry.recipe.id,
    title: entry.recipe.name,
    description: entry.recipe.description,
    cuisine: entry.recipe.cuisine,
    difficulty: entry.recipe.difficulty,
    cookTime: `${entry.recipe.cookingTime} min`,
    matchPercent: entry.recommendation.availabilityPercent,
    missingCount: entry.recommendation.summary.missingRequiredCount,
    image: entry.recipe.imageUrl || null,
  }))

  const displayedRecommendations = normalizedQuery
    ? mappedRecommendations.filter(
        (recipe) =>
          recipe.title.toLowerCase().includes(normalizedQuery) ||
          recipe.cuisine.toLowerCase().includes(normalizedQuery) ||
          recipe.description.toLowerCase().includes(normalizedQuery),
      )
    : mappedRecommendations

  const upcomingPlannedMeals = (
    activePlanDetailQuery.data?.data?.meals || []
  ).filter((meal) => meal.status === 'planned')

  const plannedMealsCount = activePlanSummary
    ? upcomingPlannedMeals.length > 0 || activePlanDetailQuery.data
      ? upcomingPlannedMeals.length
      : activePlanSummary.mealCount
    : 0

  const handleToggleFavorite = (recipe) => {
    if (savedRecipeIds.has(recipe.id)) {
      removeFavoriteMutation.mutate(recipe.id)
    } else {
      addFavoriteMutation.mutate(recipe.id)
    }
  }

  const handleSelectRecipe = (recipe) => {
    if (onSelectRecipe) {
      onSelectRecipe(recipe.id)
      return
    }
    toast(`Opened "${recipe.title}"`, { icon: '📖' })
  }

  const isTogglingFavorite =
    addFavoriteMutation.isPending || removeFavoriteMutation.isPending

  return (
    <div className="space-y-8 animate-fade-in-up">
      {/* Mobile search bar */}
      <div className="sm:hidden">
        <SearchInput
          value={searchQuery}
          onChange={onSearchChange}
          onClear={onClearSearch}
          placeholder="Filter dashboard items…"
          ariaLabel="Filter dashboard items"
        />
      </div>

      {/* Welcome Header & Quick Actions */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)]">
            {getGreeting()}, {firstName}
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5">
            {getFormattedDate()} · Live overview of your pantry, recipes, and meal plan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="primary"
            size="md"
            onClick={() => {
              setAddModalError(null)
              setAddModalOpen(true)
            }}
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Add Ingredient
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => onNavigate('ingredients')}
          >
            <Sprout className="w-4 h-4" aria-hidden="true" />
            Explore Ingredients
          </Button>
          <Button
            variant="secondary"
            size="md"
            onClick={() => onNavigate('recipes')}
          >
            <BookOpen className="w-4 h-4" aria-hidden="true" />
            Explore Recipes
          </Button>
          <Button
            variant="soft"
            size="md"
            onClick={() => onNavigate('planner')}
          >
            <CalendarDays className="w-4 h-4" aria-hidden="true" />
            Meal Planner
          </Button>
        </div>
      </section>

      {/* Live Stat Cards */}
      <section
        aria-label="Live kitchen statistics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4"
      >
        <StatCard
          label="Pantry Ingredients"
          value={totalPantryQuery.isLoading ? '—' : (totalPantry ?? 0)}
          hint="Stocked items"
          icon={Package}
          tone="forest"
          onClick={() => onNavigate('pantry')}
        />
        <StatCard
          label="Expiring Soon"
          value={expiringQuery.isLoading ? '—' : (expiringTotal ?? 0)}
          hint="Within 7 days or expired"
          icon={Clock}
          tone="terracotta"
          badge={(expiringTotal ?? 0) > 0 ? 'Use first' : undefined}
          onClick={() => onNavigate('pantry')}
        />
        <StatCard
          label="Low Stock"
          value={lowStockQuery.isLoading ? '—' : (lowStockTotal ?? 0)}
          hint="At or below threshold"
          icon={PackageMinus}
          tone="warning"
          onClick={() => onNavigate('pantry')}
        />
        <StatCard
          label="Saved Recipes"
          value={favoritesQuery.isLoading ? '—' : (savedTotal ?? 0)}
          hint="In your Favorites"
          icon={Heart}
          tone="sage"
          onClick={() => onNavigate('favorites')}
        />
        <StatCard
          label="Planned Meals"
          value={activePlansQuery.isLoading ? '—' : plannedMealsCount}
          hint={activePlanSummary ? activePlanSummary.name : 'No active plan'}
          icon={CalendarDays}
          tone="forest"
          onClick={() => onNavigate('planner')}
        />
      </section>

      {/* Live Recommended Recipes */}
      <section aria-labelledby="recommended-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2
              id="recommended-heading"
              className="text-lg font-bold tracking-tight text-[var(--text-primary)]"
            >
              Recommended for You
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">
              Ranked dynamically from your stocked pantry, expiring ingredients, and dietary preferences
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onNavigate('recipes')}
          >
            Explore all
            <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
        </div>

        {recommendationsQuery.isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <RecipeCardSkeleton key={idx} />
            ))}
          </div>
        ) : recommendationsQuery.isError ? (
          <div className="surface-card rounded-2xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle
                className="w-5 h-5 text-[var(--status-danger)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <p className="text-sm font-semibold text-[var(--text-primary)]">
                  Could not load recipe recommendations
                </p>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {getPantryErrorMessage(recommendationsQuery.error)}
                </p>
              </div>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => recommendationsQuery.refetch()}
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : displayedRecommendations.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
            {displayedRecommendations.map((recipe) => (
              <RecipeCard
                key={recipe.id}
                recipe={recipe}
                isSaved={savedRecipeIds.has(recipe.id)}
                isSavingFavorite={isTogglingFavorite}
                onToggleSave={handleToggleFavorite}
                onSelect={handleSelectRecipe}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={BookOpen}
            title={
              normalizedQuery
                ? 'No matching recommendations'
                : 'No recipe recommendations yet'
            }
            description={
              normalizedQuery
                ? `No recommended recipes matched "${searchQuery}".`
                : 'Seed the recipe catalog or adjust your saved dietary preferences to see personalized recommendations.'
            }
            actionLabel={normalizedQuery ? 'Clear search' : 'Add Ingredient'}
            onAction={
              normalizedQuery
                ? onClearSearch
                : () => {
                    setAddModalError(null)
                    setAddModalOpen(true)
                  }
            }
          />
        )}
      </section>

      {/* Pantry Insights + Active Meal Plan Preview */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Pantry Insights */}
        <div className="xl:col-span-5 space-y-6">
          {/* Expiring Soon */}
          <div className="surface-card rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  Approaching Expiry
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Items expiring within 7 days or already expired
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('pantry')}
                className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer shrink-0"
              >
                View pantry
              </button>
            </div>

            {expiringQuery.isLoading ? (
              <InsightsSkeleton />
            ) : filteredExpiring.length > 0 ? (
              <div className="space-y-2.5">
                {filteredExpiring.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {item.ingredient?.name}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {formatQuantity(item.quantity)} {item.unit} ·{' '}
                        {formatExpiryDate(item.expiryDate)}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
                        item.expiryStatus === 'expired'
                          ? 'bg-[var(--status-danger-soft)] text-[var(--status-danger)]'
                          : 'bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]'
                      }`}
                    >
                      {getExpiryRelativeLabel(item)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={Clock}
                title="Nothing expiring soon"
                description="Your stocked items with expiry dates look fresh for the next 7 days."
                className="shadow-none border-dashed py-6"
              />
            )}
          </div>

          {/* Low Stock */}
          <div className="surface-card rounded-2xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  Low Stock Alerts
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Stocked items at or below your threshold
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('pantry')}
                className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer shrink-0"
              >
                Manage
              </button>
            </div>

            {lowStockQuery.isLoading ? (
              <InsightsSkeleton />
            ) : lowStockItems.length > 0 ? (
              <div className="space-y-2.5">
                {lowStockItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {item.ingredient?.name}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {formatCategoryLabel(item.ingredient?.category)} · Alert ≤{' '}
                        {formatQuantity(item.lowStockThreshold)} {item.unit}
                      </p>
                    </div>
                    <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-[var(--status-warning-soft)] text-[var(--status-warning)] shrink-0">
                      {formatQuantity(item.quantity)} {item.unit}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={PackageMinus}
                title="All stocked up"
                description="No pantry items are currently at or below their low-stock threshold."
                className="shadow-none border-dashed py-6"
              />
            )}
          </div>
        </div>

        {/* Active Meal Plan Preview */}
        <div className="xl:col-span-7 surface-card rounded-2xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                {activePlanSummary ? activePlanSummary.name : 'Meal Plan Preview'}
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {activePlanSummary
                  ? `${formatMealDate(activePlanSummary.startDate)} – ${formatMealDate(activePlanSummary.endDate)}`
                  : 'Upcoming planned meals from your active schedule'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('planner')}
              className="text-xs font-semibold text-[var(--brand-primary)] hover:underline cursor-pointer shrink-0"
            >
              Open planner
            </button>
          </div>

          {activePlansQuery.isLoading ||
          (activePlanSummary && activePlanDetailQuery.isLoading) ? (
            <InsightsSkeleton />
          ) : !activePlanSummary ? (
            <EmptyState
              icon={CalendarDays}
              title="No active meal plan for today"
              description="Create a meal plan to schedule breakfasts, lunches, dinners, and generate smart shopping lists."
              actionLabel="Open Meal Planner"
              onAction={() => onNavigate('planner')}
              className="shadow-none border-dashed py-8"
            />
          ) : upcomingPlannedMeals.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No planned meals scheduled"
              description="Your active meal plan has no pending meals left to cook."
              actionLabel="Open Meal Planner"
              onAction={() => onNavigate('planner')}
              className="shadow-none border-dashed py-8"
            />
          ) : (
            <div className="space-y-2.5">
              {upcomingPlannedMeals.slice(0, 6).map((meal) => (
                <div
                  key={meal.id}
                  className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--brand-sage)]">
                      <span>{formatMealDate(meal.date)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{meal.mealType}</span>
                    </div>
                    <p className="text-sm font-semibold text-[var(--text-primary)] truncate mt-0.5">
                      {meal.recipe ? meal.recipe.name : 'Recipe unavailable'}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-[var(--text-secondary)] shrink-0">
                    {meal.servings} serving{meal.servings === 1 ? '' : 's'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Reused Add Ingredient Modal */}
      {addModalOpen ? (
        <PantryItemModal
          mode="add"
          isSaving={createPantryMutation.isPending}
          apiError={addModalError}
          onClose={() => {
            if (!createPantryMutation.isPending) {
              setAddModalOpen(false)
              setAddModalError(null)
            }
          }}
          onSubmit={(payload) => {
            setAddModalError(null)
            createPantryMutation.mutate(payload)
          }}
        />
      ) : null}
    </div>
  )
}
