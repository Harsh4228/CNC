import React from 'react'
import ReactDOM from 'react-dom/client'
import { RouterProvider } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { queryClient } from '@/lib/queryClient'
import { router } from '@/router'
import '@/index.css'

// Global event handlers for security events fired from axios interceptors
window.addEventListener('app:forbidden', () => {
  router.navigate('/403')
})

window.addEventListener('app:rate-limited', () => {
  // Surface a toast from outside React tree — use a custom event on document
  document.dispatchEvent(
    new CustomEvent('show-toast', {
      detail: { title: 'Too many requests', description: 'Please wait a moment and try again.', variant: 'destructive' },
    })
  )
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      {import.meta.env.VITE_ENABLE_DEVTOOLS === 'true' && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-left" />
      )}
    </QueryClientProvider>
  </React.StrictMode>
)
