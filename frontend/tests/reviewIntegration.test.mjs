import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import module from 'node:module'
import { fileURLToPath } from 'node:url'
import { QueryClient } from '@tanstack/react-query'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FRONTEND_ROOT = path.resolve(__dirname, '..')

// Vite allows extensionless relative imports; register a minimal test-only hook for Node ESM.
if (typeof module.registerHooks === 'function') {
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context)
      } catch (err) {
        if (
          err?.code === 'ERR_MODULE_NOT_FOUND' &&
          specifier.startsWith('.') &&
          !path.extname(specifier)
        ) {
          return nextResolve(`${specifier}.js`, context)
        }
        throw err
      }
    },
  })
}

const { default: api } = await import('../src/api/axios.js')
const {
  listRecipeReviews,
  getMyReview,
  createReview,
  updateReview,
  deleteReview,
} = await import('../src/api/reviewApi.js')
const {
  REVIEW_MAX_COMMENT_LENGTH,
  REVIEW_SORT_OPTIONS,
  reviewKeys,
  getReviewErrorMessage,
} = await import('../src/hooks/useReviews.js')

describe('reviewApi endpoint integration (mocked Axios transport)', () => {
  const calls = []
  let originalAdapter

  beforeEach(() => {
    calls.length = 0
    originalAdapter = api.defaults.adapter
    api.defaults.adapter = async (config) => {
      calls.push({
        method: (config.method || '').toUpperCase(),
        url: config.url,
        params: config.params,
        data: config.data ? JSON.parse(config.data) : undefined,
      })
      return {
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
        data: { success: true, message: 'ok', data: { stub: true } },
      }
    }
  })

  afterEach(() => {
    api.defaults.adapter = originalAdapter
  })

  it('calls GET /reviews/recipe/:recipeId with cleaned sort and pagination params', async () => {
    for (const sortOpt of ['newest', 'oldest', 'highest', 'lowest']) {
      await listRecipeReviews('abc123', {
        page: 2,
        limit: 6,
        sort: sortOpt,
        unused: undefined,
        empty: '',
        nil: null,
      })
    }

    assert.equal(calls.length, 4)
    assert.deepEqual(calls[0], {
      method: 'GET',
      url: '/reviews/recipe/abc123',
      params: { page: 2, limit: 6, sort: 'newest' },
      data: undefined,
    })
    assert.equal(calls[1].params.sort, 'oldest')
    assert.equal(calls[2].params.sort, 'highest')
    assert.equal(calls[3].params.sort, 'lowest')
  })

  it('calls GET /reviews/recipe/:recipeId/me', async () => {
    await getMyReview('recipe42')
    assert.deepEqual(calls[0], {
      method: 'GET',
      url: '/reviews/recipe/recipe42/me',
      params: undefined,
      data: undefined,
    })
  })

  it('calls POST /reviews/recipe/:recipeId and normalizes blank comments to null', async () => {
    await createReview('recipe42', { rating: 5, comment: '  Delicious dish!  ' })
    await createReview('recipe42', { rating: 4, comment: '   ' })
    await createReview('recipe42', { rating: 3 })

    assert.deepEqual(calls[0], {
      method: 'POST',
      url: '/reviews/recipe/recipe42',
      params: undefined,
      data: { rating: 5, comment: 'Delicious dish!' },
    })
    assert.deepEqual(calls[1].data, { rating: 4, comment: null })
    assert.deepEqual(calls[2].data, { rating: 3 })
  })

  it('calls PATCH /reviews/:id with partial payload semantics', async () => {
    await updateReview('rev99', { rating: 2 })
    await updateReview('rev99', { comment: '   ' })
    await updateReview('rev99', { rating: 5, comment: ' Updated note ' })

    assert.deepEqual(calls[0], {
      method: 'PATCH',
      url: '/reviews/rev99',
      params: undefined,
      data: { rating: 2 },
    })
    assert.deepEqual(calls[1].data, { comment: null })
    assert.deepEqual(calls[2].data, { rating: 5, comment: 'Updated note' })
  })

  it('calls DELETE /reviews/:id', async () => {
    await deleteReview('rev99')
    assert.deepEqual(calls[0], {
      method: 'DELETE',
      url: '/reviews/rev99',
      params: undefined,
      data: undefined,
    })
  })
})

describe('useReviews constants, cache keys, invalidation, and error handling', () => {
  it('exposes approved sort options and 1000-char comment limit', () => {
    assert.equal(REVIEW_MAX_COMMENT_LENGTH, 1000)
    assert.deepEqual(
      REVIEW_SORT_OPTIONS.map((o) => o.value),
      ['newest', 'oldest', 'highest', 'lowest'],
    )
  })

  it('produces scoped hierarchical React Query keys and invalidates only target recipe', async () => {
    assert.deepEqual(reviewKeys.all, ['reviews'])
    assert.deepEqual(reviewKeys.lists('r1'), ['reviews', 'recipe', 'r1', 'list'])
    assert.deepEqual(reviewKeys.list('r1', { page: 2, limit: 6, sort: 'highest' }), [
      'reviews',
      'recipe',
      'r1',
      'list',
      { page: 2, limit: 6, sort: 'highest' },
    ])
    assert.deepEqual(reviewKeys.mine('r1'), ['reviews', 'recipe', 'r1', 'me'])

    const qc = new QueryClient()
    const r1ListKey = reviewKeys.list('r1', { page: 1, limit: 6, sort: 'newest' })
    const r1SortKey = reviewKeys.list('r1', { page: 2, limit: 6, sort: 'highest' })
    const r1MineKey = reviewKeys.mine('r1')
    const r2ListKey = reviewKeys.list('r2', { page: 1, limit: 6, sort: 'newest' })

    qc.setQueryData(r1ListKey, { ok: 1 })
    qc.setQueryData(r1SortKey, { ok: 2 })
    qc.setQueryData(r1MineKey, { ok: 3 })
    qc.setQueryData(r2ListKey, { ok: 4 })

    await Promise.all([
      qc.invalidateQueries({ queryKey: reviewKeys.lists('r1'), refetchType: 'none' }),
      qc.invalidateQueries({ queryKey: reviewKeys.mine('r1'), refetchType: 'none' }),
    ])

    assert.equal(qc.getQueryState(r1ListKey)?.isInvalidated, true)
    assert.equal(qc.getQueryState(r1SortKey)?.isInvalidated, true)
    assert.equal(qc.getQueryState(r1MineKey)?.isInvalidated, true)
    assert.equal(qc.getQueryState(r2ListKey)?.isInvalidated, false)
  })

  it('maps backend review error codes and network failures cleanly', () => {
    assert.match(
      getReviewErrorMessage({ response: { data: { code: 'REVIEW_ALREADY_EXISTS' } } }),
      /already reviewed/i,
    )
    assert.match(
      getReviewErrorMessage({ response: { data: { code: 'REVIEW_NOT_FOUND' } } }),
      /could not be found|permission/i,
    )
    assert.match(
      getReviewErrorMessage({ response: { data: { code: 'RECIPE_NOT_FOUND' } } }),
      /no longer available/i,
    )
    assert.match(
      getReviewErrorMessage({ response: { data: { code: 'RATE_LIMIT_EXCEEDED' } } }),
      /too many review requests/i,
    )
    assert.match(
      getReviewErrorMessage({ response: { data: { errors: [{ message: 'Invalid rating.' }] } } }),
      /Invalid rating\./,
    )
    assert.match(getReviewErrorMessage({}), /unable to reach the server/i)
  })
})

describe('UI component integration & ownership safety guards', () => {
  const starSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/recipes/StarRating.jsx'),
    'utf8',
  )
  const sectionSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/recipes/RecipeReviewsSection.jsx'),
    'utf8',
  )
  const detailSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/RecipeDetailPage.jsx'),
    'utf8',
  )

  it('StarRating implements accessible radiogroup and keyboard controls', () => {
    assert.match(starSrc, /role="radiogroup"/)
    assert.match(starSrc, /role="radio"/)
    assert.match(starSrc, /ArrowRight/)
    assert.match(starSrc, /ArrowLeft/)
    assert.match(starSrc, /role="img"/)
  })

  it('RecipeReviewsSection disables /me when logged out, handles /me errors, steps back pagination on last-item delete, and uses responsive comment indent', () => {
    assert.match(sectionSrc, /enabled:\s*isAuthenticated\s*&&\s*Boolean\(recipeId\)/)
    assert.match(sectionSrc, /myReviewQuery\.isError/)
    assert.match(sectionSrc, /Could not check your existing review/)
    assert.match(sectionSrc, /myReviewQuery\.refetch\(\)/)
    assert.match(sectionSrc, /wasOnlyItemOnCurrentPage/)
    assert.match(sectionSrc, /currentReviews\.some\(\(item\) => item\.id === deletedId\)/)
    assert.match(sectionSrc, /setPage\(\(prev\) => Math\.max\(1, prev - 1\)\)/)
    assert.match(sectionSrc, /sm:pl-12/)
    assert.equal(/\s+pl-12\b/.test(sectionSrc), false)
    assert.match(sectionSrc, /Sign in to review/)
    assert.match(sectionSrc, /to="\/login"/)
    assert.match(sectionSrc, /maxLength=\{REVIEW_MAX_COMMENT_LENGTH\}/)
    assert.match(sectionSrc, /\{comment\.length\}\/\{REVIEW_MAX_COMMENT_LENGTH\}/)
    assert.match(sectionSrc, /No reviews yet/)
    // Ensure public review list items never expose Edit/Delete actions for other users' reviews
    const publicListStart = sectionSrc.indexOf('{/* Community Reviews List */}')
    assert.ok(publicListStart > -1)
    const publicListSection = sectionSrc.slice(publicListStart)
    assert.equal(publicListSection.includes('handleStartEdit'), false)
    assert.equal(publicListSection.includes('handleConfirmDelete'), false)
    assert.equal(publicListSection.includes('Trash2'), false)
    assert.equal(publicListSection.includes('Pencil'), false)
  })

  it('RecipeDetailPage mounts reviews section and renders neutral Reviews chip during loading/error', () => {
    assert.match(detailSrc, /<RecipeReviewsSection/)
    assert.match(detailSrc, /getElementById\('recipe-reviews'\)/)
    assert.match(detailSrc, /scrollIntoView/)
    assert.match(detailSrc, /useRecipeReviews/)
    assert.match(detailSrc, /isReviewSummaryReady/)
    assert.match(detailSrc, /!reviewsSummaryQuery\.isLoading && !reviewsSummaryQuery\.isError/)
    assert.match(detailSrc, /<span>Reviews<\/span>/)
    assert.match(detailSrc, /<span>No reviews yet<\/span>/)
    assert.match(detailSrc, /<AddToMealPlanModal/)
    assert.match(detailSrc, /handleToggleFavorite/)
  })
})
