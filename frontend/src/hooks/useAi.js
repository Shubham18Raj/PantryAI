import { useMutation, useQuery } from '@tanstack/react-query'
import { getAiStatus, sendAiMessage } from '../api/aiApi'
import { useAuth } from '../context/useAuth'

export const aiKeys = {
  all: ['ai'],
  status: () => [...aiKeys.all, 'status'],
}

export function useAiStatus(options = {}) {
  const { isAuthenticated } = useAuth()
  const {
    enabled,
    staleTime,
    refetchInterval,
    refetchOnWindowFocus,
    ...restOptions
  } = options

  return useQuery({
    ...restOptions,
    queryKey: aiKeys.status(),
    queryFn: getAiStatus,
    staleTime: staleTime ?? 30 * 1000,
    refetchInterval: refetchInterval ?? false,
    refetchOnWindowFocus: refetchOnWindowFocus ?? false,
    // Auth requirement cannot be overridden by callers.
    enabled: Boolean(isAuthenticated) && (enabled ?? true),
  })
}

export function useAiChatMutation(options = {}) {
  return useMutation({
    ...options,
    mutationFn: (payload) => sendAiMessage(payload),
    // Never automatically retry POST /ai/chat requests.
    retry: false,
  })
}
