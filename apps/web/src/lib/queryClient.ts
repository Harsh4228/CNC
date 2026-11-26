import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,        // 5 minutes (a change made by someone else marks it old at once — lib/live.ts)
      gcTime: 10 * 60 * 1000,           // 10 minutes (v5 renamed from cacheTime)
      retry: 1,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10_000),
      // Back to the tab: re-read what is old (changes made meanwhile also arrive live — lib/live.ts)
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    },
    mutations: {
      retry: 0,
    },
  },
})
