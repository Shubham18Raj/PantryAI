import { QueryClient } from '@tanstack/react-query'

const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404, 409, 422, 429])

function shouldRetryRequest(failureCount, error) {
  const status = error?.response?.status
  if (status && NON_RETRYABLE_STATUSES.has(status)) {
    return false
  }
  return failureCount < 2
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000, // 30 seconds
      gcTime: 5 * 60 * 1000, // 5 minutes
      refetchOnWindowFocus: false,
      retry: shouldRetryRequest,
    },
    mutations: {
      retry: false,
    },
  },
})
