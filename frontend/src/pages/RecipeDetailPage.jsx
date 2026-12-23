import { useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock,
  Heart,
  Loader2,
  RefreshCw,
  Sparkles,
  Star,
  Users,
  UtensilsCrossed,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../context/useAuth'
import { useRecipeAvailability, useRecipeDetail } from '../hooks/useRecipes'
import {
  useAddFavorite,
  useFavoriteStatus,
  useRemoveFavorite,
} from '../hooks/useFavorites'
import { useRecipeReviews } from '../hooks/useReviews'
import { Button } from '../components/ui/Button'
import { Skeleton } from '../components/ui/Skeleton'
import { AddToMealPlanModal } from '../components/recipes/AddToMealPlanModal'
import { RecipeReviewsSection } from '../components/recipes/RecipeReviewsSection'
import { getPantryErrorMessage } from '../components/pantry/pantryConstants'

const AVAILABILITY_BADGES = {
  available: {
    label: 'In pantry',
    className: 'bg-[var(--status-success-soft)] text-[var(--status-success)]',
    Icon: CheckCircle2,
  },
  missing: {
    label: 'Missing',
    className: 'bg-[var(--status-danger-soft)] text-[var(--status-danger)]',
    Icon: XCircle,
  },
  insufficient: {
    label: 'Insufficient',
    className: 'bg-[var(--status-warning-soft)] text-[var(--status-warning)]',
    Icon: AlertTriangle,
  },
  expired: {
    label: 'Expired stock',
    className: 'bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)]',
    Icon: AlertCircle,
  },
  unit_mismatch: {
    label: 'Unit mismatch',
    className: 'bg-[var(--status-warning-soft)] text-[var(--status-warning)]',
    Icon: AlertTriangle,
  },
  ambiguous: {
    label: 'Check match',
    className: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]',
    Icon: AlertCircle,
  },
}

export function RecipeDetailPage({ recipeId, onBack, onGoToPlanner }) {
  const { isAuthenticated } = useAuth()
  const [mealModalOpen, setMealModalOpen] = useState(false)

  const detailQuery = useRecipeDetail(recipeId)
  const availabilityQuery = useRecipeAvailability(recipeId, {
    enabled: isAuthenticated && Boolean(recipeId),
  })
  const favoriteStatusQuery = useFavoriteStatus(recipeId, {
    enabled: isAuthenticated && Boolean(recipeId),
  })
  const reviewsSummaryQuery = useRecipeReviews(recipeId, {
    page: 1,
    limit: 6,
    sort: 'newest',
  })

  const addFavoriteMutation = useAddFavorite({
    onSuccess: () => toast.success('Saved to Favorites'),
    onError: (error) => toast.error(getPantryErrorMessage(error)),
  })
  const removeFavoriteMutation = useRemoveFavorite({
    onSuccess: () => toast('Removed from Favorites', { icon: '🤍' }),
    onError: (error) => toast.error(getPantryErrorMessage(error)),
  })

  const isFavorited = Boolean(favoriteStatusQuery.data?.data?.isFavorited)
  const isTogglingFavorite =
    addFavoriteMutation.isPending || removeFavoriteMutation.isPending
  const reviewSummary = reviewsSummaryQuery.data?.data?.summary || {
    averageRating: null,
    reviewCount: 0,
  }
  const isReviewSummaryReady =
    !reviewsSummaryQuery.isLoading && !reviewsSummaryQuery.isError
  const hasHeroReviews =
    isReviewSummaryReady &&
    reviewSummary.reviewCount > 0 &&
    reviewSummary.averageRating !== null

  const handleScrollToReviews = () => {
    const el = document.getElementById('recipe-reviews')
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const handleToggleFavorite = () => {
    if (!isAuthenticated) {
      toast('Sign in to save favorite recipes', { icon: '🔐' })
      return
    }
    if (isFavorited) {
      removeFavoriteMutation.mutate(recipeId)
    } else {
      addFavoriteMutation.mutate(recipeId)
    }
  }

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-6 animate-fade-in-up">
        <Skeleton className="h-9 w-36 rounded-xl" />
        <Skeleton className="h-72 w-full rounded-2xl" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-5 h-64 rounded-2xl" />
          <Skeleton className="lg:col-span-7 h-64 rounded-2xl" />
        </div>
      </div>
    )
  }

  if (detailQuery.isError) {
    return (
      <div className="max-w-xl mx-auto py-8 space-y-4">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back
        </Button>
        <div className="surface-card rounded-2xl p-8 text-center flex flex-col items-center">
          <span className="w-12 h-12 rounded-2xl bg-[var(--status-danger-soft)] text-[var(--status-danger)] flex items-center justify-center mb-4">
            <AlertCircle className="w-6 h-6" aria-hidden="true" />
          </span>
          <h1 className="text-base font-bold text-[var(--text-primary)]">
            Could not load recipe
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5">
            {getPantryErrorMessage(detailQuery.error)}
          </p>
          <Button
            variant="primary"
            size="sm"
            className="mt-5"
            onClick={() => detailQuery.refetch()}
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      </div>
    )
  }

  const recipe = detailQuery.data?.data
  if (!recipe) return null

  const availability = availabilityQuery.data?.data || null
  const availabilityByIndex = Array.isArray(availability?.ingredients)
    ? availability.ingredients
    : []

  const ingredients = Array.isArray(recipe.ingredients)
    ? recipe.ingredients
    : []
  const instructions = Array.isArray(recipe.instructions)
    ? recipe.instructions
    : []

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Top Back Action */}
      <div>
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to Recipes
        </Button>
      </div>

      {/* Hero Card */}
      <section className="surface-card rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-5 relative min-h-[240px] lg:min-h-[320px] bg-[var(--bg-subtle)]">
          {recipe.imageUrl ? (
            <img
              src={recipe.imageUrl}
              alt={recipe.name}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-[var(--brand-primary-soft)] via-[var(--bg-subtle)] to-[var(--brand-sage-soft)] text-[var(--brand-primary)]">
              <UtensilsCrossed className="w-12 h-12 opacity-75" aria-hidden="true" />
              <span className="text-xs font-semibold uppercase tracking-widest opacity-80">
                {recipe.cuisine}
              </span>
            </div>
          )}
        </div>

        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-6">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--brand-sage)]">
              <span>{recipe.cuisine}</span>
              <span aria-hidden="true">·</span>
              <span>{recipe.difficulty}</span>
              {recipe.category ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{recipe.category}</span>
                </>
              ) : null}
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--text-primary)] leading-tight">
              {recipe.name}
            </h1>

            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              {recipe.description}
            </p>

            {/* Quick Facts */}
            <div className="flex flex-wrap items-center gap-4 pt-1 text-sm text-[var(--text-primary)]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Clock className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                {recipe.cookingTime} min cook
              </span>
              {recipe.prepTime !== null && recipe.prepTime !== undefined ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                  {recipe.prepTime} min prep
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Users className="w-4 h-4 text-[var(--brand-primary)]" aria-hidden="true" />
                {recipe.servings} serving{recipe.servings === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={handleScrollToReviews}
                aria-label={
                  hasHeroReviews
                    ? `Rated ${reviewSummary.averageRating.toFixed(1)} out of 5 from ${reviewSummary.reviewCount} review${reviewSummary.reviewCount === 1 ? '' : 's'}. Jump to reviews.`
                    : isReviewSummaryReady
                      ? 'No reviews yet. Jump to reviews.'
                      : 'Jump to reviews.'
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--status-warning-soft)] text-[var(--status-warning)] text-xs font-semibold hover:opacity-85 transition-opacity cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    hasHeroReviews ? 'fill-[var(--status-warning)]' : ''
                  }`}
                  aria-hidden="true"
                />
                {hasHeroReviews ? (
                  <span>
                    {reviewSummary.averageRating.toFixed(1)} ({reviewSummary.reviewCount})
                  </span>
                ) : isReviewSummaryReady ? (
                  <span>No reviews yet</span>
                ) : (
                  <span>Reviews</span>
                )}
              </button>
            </div>

            {/* Dietary Tags & Allergens */}
            {(recipe.dietaryTags?.length > 0 || recipe.allergens?.length > 0) ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {recipe.dietaryTags?.map((tag) => (
                  <span
                    key={tag}
                    className="px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] capitalize"
                  >
                    {tag}
                  </span>
                ))}
                {recipe.allergens?.map((allergen) => (
                  <span
                    key={allergen}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--accent-terracotta-soft)] text-[var(--accent-terracotta)] capitalize"
                  >
                    <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                    Contains {allergen}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-[var(--border-subtle)]">
            <Button
              variant={isFavorited ? 'terracotta' : 'secondary'}
              size="md"
              disabled={isTogglingFavorite || favoriteStatusQuery.isLoading}
              onClick={handleToggleFavorite}
            >
              {isTogglingFavorite ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Heart
                  className="w-4 h-4"
                  fill={isFavorited ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
              )}
              {isFavorited ? 'Saved in Favorites' : 'Save to Favorites'}
            </Button>

            {isAuthenticated ? (
              <Button
                variant="primary"
                size="md"
                onClick={() => setMealModalOpen(true)}
              >
                <CalendarDays className="w-4 h-4" aria-hidden="true" />
                Add to Meal Plan
              </Button>
            ) : null}
          </div>
        </div>
      </section>

      {/* Pantry Availability Summary Banner */}
      {isAuthenticated && availability ? (
        <section
          aria-label="Pantry availability summary"
          className="surface-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3.5">
            <span className="w-11 h-11 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {availability.isCookable
                  ? 'Ready to cook with your pantry!'
                  : `${availability.availabilityPercent}% of required ingredients available`}
              </p>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {availability.summary.availableRequiredCount} available ·{' '}
                {availability.summary.missingRequiredCount} missing ·{' '}
                {availability.summary.insufficientRequiredCount} insufficient
                {availability.summary.expiredRequiredCount > 0
                  ? ` · ${availability.summary.expiredRequiredCount} expired`
                  : ''}
              </p>
            </div>
          </div>

          <div className="w-full sm:w-44 h-2.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden shrink-0">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, availability.availabilityPercent))}%` }}
            />
          </div>
        </section>
      ) : null}

      {/* Ingredients & Instructions Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Ingredients */}
        <div className="lg:col-span-5 surface-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-[var(--text-primary)]">
              Ingredients
            </h2>
            <span className="text-xs font-medium text-[var(--text-muted)]">
              {ingredients.length} item{ingredients.length === 1 ? '' : 's'}
            </span>
          </div>

          <ul className="space-y-2.5">
            {ingredients.map((ing, index) => {
              const avail = availabilityByIndex[index]
              const badgeMeta = avail
                ? AVAILABILITY_BADGES[avail.status] ||
                  AVAILABILITY_BADGES.ambiguous
                : null
              const StatusIcon = badgeMeta?.Icon

              return (
                <li
                  key={`${ing.name}-${index}`}
                  className="p-3 rounded-xl bg-[var(--bg-subtle)]/65 border border-[var(--border-subtle)] flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-semibold text-[var(--text-primary)] capitalize">
                        {ing.name}
                      </p>
                      {ing.required === false ? (
                        <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--text-muted)] border border-[var(--border-subtle)]">
                          Optional
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      {ing.quantity !== null && ing.quantity !== undefined
                        ? `${ing.quantity}${ing.unit ? ` ${ing.unit}` : ''}`
                        : 'As needed / to taste'}
                      {ing.notes ? ` · ${ing.notes}` : ''}
                    </p>
                  </div>

                  {badgeMeta ? (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 ${badgeMeta.className}`}
                    >
                      <StatusIcon className="w-3 h-3" aria-hidden="true" />
                      {badgeMeta.label}
                    </span>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>

        {/* Instructions + Optional Nutrition / Source */}
        <div className="lg:col-span-7 space-y-6">
          <div className="surface-card rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="text-lg font-bold text-[var(--text-primary)]">
              Instructions
            </h2>
            <ol className="space-y-4">
              {instructions.map((step, index) => (
                <li key={index} className="flex items-start gap-3.5">
                  <span className="w-7 h-7 rounded-full bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                    {index + 1}
                  </span>
                  <p className="text-sm text-[var(--text-primary)] leading-relaxed pt-0.5">
                    {step}
                  </p>
                </li>
              ))}
            </ol>
          </div>

          {recipe.nutrition ? (
            <div className="surface-card rounded-2xl p-5 sm:p-6 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  Nutrition {recipe.nutrition.perServing ? '(per serving)' : ''}
                </h2>
                {recipe.nutrition.source ? (
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {recipe.nutrition.source}
                  </span>
                ) : null}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: 'Calories', value: recipe.nutrition.calories, unit: 'kcal' },
                  { label: 'Protein', value: recipe.nutrition.protein, unit: 'g' },
                  { label: 'Carbs', value: recipe.nutrition.carbohydrates, unit: 'g' },
                  { label: 'Fat', value: recipe.nutrition.fat, unit: 'g' },
                ].map((metric) =>
                  metric.value !== null && metric.value !== undefined ? (
                    <div
                      key={metric.label}
                      className="p-3 rounded-xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)] text-center"
                    >
                      <p className="text-base font-bold text-[var(--text-primary)]">
                        {metric.value}
                        <span className="text-xs font-medium text-[var(--text-secondary)] ml-0.5">
                          {metric.unit}
                        </span>
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {metric.label}
                      </p>
                    </div>
                  ) : null,
                )}
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* Reviews & Ratings */}
      <RecipeReviewsSection
        key={recipeId}
        recipeId={recipeId}
        recipeName={recipe.name}
      />

      {mealModalOpen ? (
        <AddToMealPlanModal
          recipe={recipe}
          onClose={() => setMealModalOpen(false)}
          onAdded={(planName) =>
            toast.success(`Added "${recipe.name}" to ${planName}`)
          }
          onGoToPlanner={onGoToPlanner}
        />
      ) : null}
    </div>
  )
}
