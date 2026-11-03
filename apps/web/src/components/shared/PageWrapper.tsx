export function PageWrapper({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-page-enter min-w-0 max-w-full">
      {children}
    </div>
  )
}
