import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  LogIn,
  MessageSquareText,
  Pencil,
  RefreshCw,
  Star,
  Trash2,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/useAuth'
import {
  REVIEW_MAX_COMMENT_LENGTH,
  REVIEW_SORT_OPTIONS,
  getReviewErrorMessage,
  useCreateReview,
  useDeleteReview,
  useMyReview,
  useRecipeReviews,
  useUpdateReview,
} from '../../hooks/useReviews'
import { Button } from '../ui/Button'
import { Skeleton } from '../ui/Skeleton'
import { StarRating } from './StarRating'

const PAGE_LIMIT = 6

const RATING_LABELS = {
  1: 'Poor',
  2: 'Fair',
  3: 'Good',
  4: 'Very good',
  5: 'Excellent',
}

function formatReviewDate(isoDate) {
  if (!isoDate) return ''
  const date = new Date(isoDate)
  if (!Number.isFinite(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function getAuthorInitials(name) {
  if (!name || typeof name !== 'string') return '?'
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

function isReviewEdited(review) {
  if (!review?.createdAt || !review?.updatedAt) return false
  const createdMs = new Date(review.createdAt).getTime()
  const updatedMs = new Date(review.updatedAt).getTime()
  return Number.isFinite(createdMs) && Number.isFinite(updatedMs) && updatedMs - createdMs > 1000
}

export function RecipeReviewsSection({ recipeId, recipeName }) {
  const { isAuthenticated } = useAuth()
  const [sort, setSort] = useState('newest')
  const [page, setPage] = useState(1)

  const [isEditing, setIsEditing] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const [formError, setFormError] = useState('')

  const reviewsQuery = useRecipeReviews(recipeId, {
    page,
    limit: PAGE_LIMIT,
    sort,
  })
  const myReviewQuery = useMyReview(recipeId, {
    enabled: isAuthenticated && Boolean(recipeId),
  })

  const createMutation = useCreateReview({
    onSuccess: () => {
      toast.success('Review submitted!')
      setRating(0)
      setComment('')
      setFormError('')
      setPage(1)
    },
    onError: (error) => {
      if (error?.response?.data?.code === 'REVIEW_ALREADY_EXISTS') {
        myReviewQuery.refetch()
      }
      toast.error(getReviewErrorMessage(error))
    },
  })

  const updateMutation = useUpdateReview({
    onSuccess: () => {
      toast.success('Review updated!')
      setIsEditing(false)
      setFormError('')
    },
    onError: (error) => {
      toast.error(getReviewErrorMessage(error))
    },
  })

  const deleteMutation = useDeleteReview({
    onSuccess: (_result, variables) => {
      toast.success('Review deleted')
      const currentReviews = reviewsQuery.data?.data?.reviews || []
      const deletedId = variables?.reviewId
      const wasOnlyItemOnCurrentPage =
        page > 1 &&
        currentReviews.length <= 1 &&
        Boolean(deletedId) &&
        currentReviews.some((item) => item.id === deletedId)
      if (wasOnlyItemOnCurrentPage) {
        setPage((prev) => Math.max(1, prev - 1))
      }
      setConfirmingDelete(false)
      setIsEditing(false)
      setRating(0)
      setComment('')
      setFormError('')
    },
    onError: (error) => {
      toast.error(getReviewErrorMessage(error))
    },
  })

  const summary = reviewsQuery.data?.data?.summary || {
    averageRating: null,
    reviewCount: 0,
  }
  const reviews = reviewsQuery.data?.data?.reviews || []
  const meta = reviewsQuery.data?.meta || {
    page: 1,
    limit: PAGE_LIMIT,
    total: 0,
    totalPages: 0,
  }
  const myReview = myReviewQuery.data?.data || null
  const isSubmitting = createMutation.isPending || updateMutation.isPending

  const handleSortChange = (event) => {
    setSort(event.target.value)
    setPage(1)
  }

  const handleStartEdit = () => {
    if (!myReview) return
    setRating(myReview.rating)
    setComment(myReview.comment ?? '')
    setFormError('')
    setConfirmingDelete(false)
    setIsEditing(true)
  }

  const handleCancelEdit = () => {
    setIsEditing(false)
    setFormError('')
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      setFormError('Please select a star rating from 1 to 5.')
      return
    }
    if (comment.length > REVIEW_MAX_COMMENT_LENGTH) {
      setFormError(`Review comment cannot exceed ${REVIEW_MAX_COMMENT_LENGTH} characters.`)
      return
    }
    setFormError('')

    const normalizedComment = comment.trim().length === 0 ? null : comment.trim()
    if (isEditing && myReview) {
      updateMutation.mutate({
        recipeId,
        reviewId: myReview.id,
        data: { rating, comment: normalizedComment },
      })
    } else {
      createMutation.mutate({
        recipeId,
        data: { rating, comment: normalizedComment },
      })
    }
  }

  const handleConfirmDelete = () => {
    if (!myReview) return
    deleteMutation.mutate({
      recipeId,
      reviewId: myReview.id,
    })
  }

  const hasReviews = summary.reviewCount > 0 && summary.averageRating !== null
  const remainingChars = REVIEW_MAX_COMMENT_LENGTH - comment.length

  return (
    <section
      id="recipe-reviews"
      aria-labelledby="recipe-reviews-heading"
      className="surface-card rounded-2xl p-5 sm:p-7 space-y-6 scroll-mt-24"
    >
      {/* Header & Rating Summary */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[var(--border-subtle)]">
        <div className="space-y-1.5">
          <h2
            id="recipe-reviews-heading"
            className="text-lg sm:text-xl font-bold text-[var(--text-primary)]"
          >
            Reviews &amp; Ratings
          </h2>
          {reviewsQuery.isLoading ? (
            <Skeleton className="h-5 w-44 rounded-lg" />
          ) : hasReviews ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                {summary.averageRating.toFixed(1)}
              </span>
              <StarRating value={summary.averageRating} readOnly size="md" />
              <span className="text-sm text-[var(--text-secondary)]">
                Based on {summary.reviewCount} review{summary.reviewCount === 1 ? '' : 's'}
              </span>
            </div>
          ) : (
            <p className="text-sm text-[var(--text-secondary)]">
              No reviews yet{recipeName ? ` for ${recipeName}` : ''}.
            </p>
          )}
        </div>

        {/* Sort selector */}
        {reviews.length > 0 || summary.reviewCount > 0 ? (
          <div className="flex items-center gap-2 shrink-0">
            <label
              htmlFor="review-sort-select"
              className="text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap"
            >
              Sort by
            </label>
            <select
              id="review-sort-select"
              value={sort}
              onChange={handleSortChange}
              className="h-9 px-3 rounded-xl bg-[var(--bg-subtle)] border border-transparent text-xs font-semibold text-[var(--text-primary)] focus:outline-none focus:bg-[var(--bg-surface)] focus:border-[var(--brand-primary)]"
            >
              {REVIEW_SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {reviewsQuery.isFetching && !reviewsQuery.isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin text-[var(--text-muted)]" aria-hidden="true" />
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Own Review / Composer / Logged-out Prompt */}
      {!isAuthenticated ? (
        <div className="rounded-2xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-xl bg-[var(--brand-primary-soft)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
              <LogIn className="w-5 h-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-bold text-[var(--text-primary)]">
                Have you tried this recipe?
              </p>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Sign in to leave a star rating and share your review with other home cooks.
              </p>
            </div>
          </div>
          <Link
            to="/login"
            className="inline-flex items-center justify-center h-9 px-4 rounded-xl bg-[var(--brand-primary)] text-[var(--brand-primary-fg)] hover:bg-[var(--brand-primary-hover)] text-xs font-semibold transition-colors shrink-0"
          >
            Sign in to review
          </Link>
        </div>
      ) : myReviewQuery.isLoading ? (
        <Skeleton className="h-28 w-full rounded-2xl" />
      ) : myReviewQuery.isError ? (
        <div
          role="alert"
          className="rounded-2xl bg-[var(--bg-subtle)]/70 border border-[var(--border-subtle)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-[var(--status-danger-soft)] text-[var(--status-danger)] flex items-center justify-center shrink-0">
              <AlertCircle className="w-4 h-4" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                Could not check your existing review
              </p>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                {getReviewErrorMessage(
                  myReviewQuery.error,
                  'Please retry before submitting a review.',
                )}
              </p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={myReviewQuery.isFetching}
            onClick={() => myReviewQuery.refetch()}
            className="shrink-0"
          >
            {myReviewQuery.isFetching ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
            )}
            Retry
          </Button>
        </div>
      ) : myReview && !isEditing ? (
        <div className="rounded-2xl bg-[var(--brand-primary-soft)]/55 border border-[var(--brand-primary)]/25 p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--brand-primary)]">
                  Your review
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  {formatReviewDate(myReview.createdAt)}
                  {isReviewEdited(myReview) ? ' · Edited' : ''}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <StarRating value={myReview.rating} readOnly size="sm" />
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {myReview.rating}/5
                </span>
              </div>
            </div>

            {!confirmingDelete ? (
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={handleStartEdit}>
                  <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Delete
                </Button>
              </div>
            ) : null}
          </div>

          {myReview.comment ? (
            <p className="text-sm text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap break-words">
              {myReview.comment}
            </p>
          ) : (
            <p className="text-xs italic text-[var(--text-muted)]">
              No written comment added.
            </p>
          )}

          {confirmingDelete ? (
            <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs font-medium text-[var(--status-danger)]">
                Delete your review permanently?
              </p>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={deleteMutation.isPending}
                  onClick={() => setConfirmingDelete(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="terracotta"
                  size="sm"
                  disabled={deleteMutation.isPending}
                  onClick={handleConfirmDelete}
                >
                  {deleteMutation.isPending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  Confirm delete
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <form
          onSubmit={handleSubmit}
          noValidate
          className="rounded-2xl bg-[var(--bg-subtle)]/65 border border-[var(--border-subtle)] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              {isEditing ? 'Edit your review' : 'Write a review'}
            </h3>
            {isEditing ? (
              <Button variant="ghost" size="sm" onClick={handleCancelEdit}>
                Cancel
              </Button>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-[var(--text-secondary)]">
              Your rating <span className="text-[var(--status-danger)]">*</span>
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <StarRating
                value={rating}
                onChange={(next) => {
                  setRating(next)
                  if (formError) setFormError('')
                }}
                size="lg"
                label="Select your rating from 1 to 5 stars"
                disabled={isSubmitting}
              />
              {rating > 0 ? (
                <span className="text-xs font-semibold text-[var(--brand-primary)]">
                  {RATING_LABELS[rating]} ({rating}/5)
                </span>
              ) : (
                <span className="text-xs text-[var(--text-muted)]">
                  Select 1 to 5 stars
                </span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="review-comment-input"
                className="text-xs font-semibold text-[var(--text-secondary)]"
              >
                Written review <span className="font-normal text-[var(--text-muted)]">(optional)</span>
              </label>
              <span
                className={`text-[11px] font-medium ${
                  remainingChars < 50
                    ? 'text-[var(--status-danger)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {comment.length}/{REVIEW_MAX_COMMENT_LENGTH}
              </span>
            </div>
            <textarea
              id="review-comment-input"
              rows={3}
              maxLength={REVIEW_MAX_COMMENT_LENGTH}
              value={comment}
              disabled={isSubmitting}
              onChange={(event) => {
                setComment(event.target.value)
                if (formError) setFormError('')
              }}
              placeholder="Share tips, substitutions, or how the dish turned out..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-y focus:outline-none focus:border-[var(--brand-primary)] focus:ring-2 focus:ring-[var(--brand-primary)]/15 disabled:opacity-60"
            />
          </div>

          {formError ? (
            <p role="alert" className="text-xs font-medium text-[var(--status-danger)]">
              {formError}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {isEditing ? (
              <Button
                variant="secondary"
                size="md"
                disabled={isSubmitting}
                onClick={handleCancelEdit}
              >
                Cancel
              </Button>
            ) : null}
            <Button type="submit" variant="primary" size="md" disabled={isSubmitting}>
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Star className="w-4 h-4" aria-hidden="true" />
              )}
              {isEditing ? 'Save changes' : 'Submit review'}
            </Button>
          </div>
        </form>
      )}

      {/* Community Reviews List */}
      <div className="space-y-4">
        {reviewsQuery.isLoading ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, idx) => (
              <Skeleton key={idx} className="h-24 w-full rounded-2xl" />
            ))}
          </div>
        ) : reviewsQuery.isError ? (
          <div className="rounded-2xl bg-[var(--bg-subtle)]/60 border border-[var(--border-subtle)] p-6 text-center flex flex-col items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[var(--status-danger-soft)] text-[var(--status-danger)] flex items-center justify-center">
              <AlertCircle className="w-5 h-5" aria-hidden="true" />
            </span>
            <p className="text-sm text-[var(--status-danger)]">
              {getReviewErrorMessage(reviewsQuery.error, 'Could not load reviews.')}
            </p>
            <Button variant="primary" size="sm" onClick={() => reviewsQuery.refetch()}>
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : reviews.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-8 text-center flex flex-col items-center gap-2">
            <span className="w-11 h-11 rounded-2xl bg-[var(--brand-sage-soft)] text-[var(--brand-sage)] flex items-center justify-center mb-1">
              <MessageSquareText className="w-5 h-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-bold text-[var(--text-primary)]">
              No reviews yet
            </p>
            <p className="text-xs text-[var(--text-secondary)] max-w-sm">
              Be the first to rate this recipe and share how it turned out.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {reviews.map((review) => {
              const authorName = review.author?.name || 'Deleted user'
              return (
                <li
                  key={review.id}
                  className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-9 h-9 rounded-full bg-[var(--brand-sage-soft)] text-[var(--brand-primary)] text-xs font-bold flex items-center justify-center shrink-0"
                      >
                        {getAuthorInitials(authorName)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[var(--text-primary)] truncate">
                          {authorName}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {formatReviewDate(review.createdAt)}
                          {isReviewEdited(review) ? ' · Edited' : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <StarRating value={review.rating} readOnly size="sm" />
                      <span className="text-xs font-semibold text-[var(--text-secondary)]">
                        {review.rating}
                      </span>
                    </div>
                  </div>

                  {review.comment ? (
                    <p className="text-sm text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap break-words sm:pl-12">
                      {review.comment}
                    </p>
                  ) : null}
                </li>
              )
            })}
          </ul>
        )}

        {/* Pagination */}
        {meta.totalPages > 1 ? (
          <nav
            aria-label="Reviews pagination"
            className="flex items-center justify-between gap-3 pt-2"
          >
            <p className="text-xs text-[var(--text-muted)]">
              Page {meta.page} of {meta.totalPages} · {meta.total} total
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1 || reviewsQuery.isFetching}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                Previous
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= meta.totalPages || reviewsQuery.isFetching}
                onClick={() => setPage((prev) => Math.min(meta.totalPages, prev + 1))}
              >
                Next
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>
          </nav>
        ) : null}
      </div>
    </section>
  )
}
