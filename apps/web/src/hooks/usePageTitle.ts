import { useEffect } from 'react'

const APP_NAME = import.meta.env.VITE_APP_NAME || 'CNC MES'

/**
 * Set the document title for a page.
 * Appends the app name: "Customers — CNC MES"
 */
export function usePageTitle(title: string) {
  useEffect(() => {
    const previous = document.title
    document.title = `${title} — ${APP_NAME}`
    return () => {
      document.title = previous
    }
  }, [title])
}
