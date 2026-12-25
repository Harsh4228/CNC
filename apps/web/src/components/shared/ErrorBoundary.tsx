import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RefreshCw, Home } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { isChunkLoadError, reloadOnceForNewVersion } from '@/lib/chunkReload'

interface Props {
  children: ReactNode
  fallback?: ReactNode
  /** When this changes (e.g. the page path), an error screen is cleared — another tab / page gets a fresh try */
  resetKey?: string
}

interface State {
  hasError: boolean
  error?: Error
  errorInfo?: ErrorInfo
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // The screen's code could not be loaded (new version deployed): reload once instead of showing the error
    if (isChunkLoadError(error) && reloadOnceForNewVersion()) return

    this.setState({ errorInfo })

    // Always in the console for whoever investigates (the screen itself only shows plain words)
    console.error('[ErrorBoundary]', error, errorInfo)
  }

  componentDidUpdate(prev: Props) {
    if (this.state.hasError && prev.resetKey !== this.props.resetKey) this.handleReset()
  }

  handleReset = () => {
    // React.lazy keeps a failed load: only a reload can fetch the screen's code again
    if (isChunkLoadError(this.state.error)) {
      window.location.reload()
      return
    }
    this.setState({ hasError: false, error: undefined, errorInfo: undefined })
  }

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) return <>{this.props.fallback}</>

      return (
        <div className="flex min-h-[400px] items-center justify-center p-6">
          <Card className="w-full max-w-md border-destructive">
            <CardHeader>
              <div className="flex items-center gap-3">
                <AlertTriangle className="h-6 w-6 text-destructive" />
                <CardTitle className="text-destructive">This screen could not open</CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground text-sm">
                Press Try again. If it keeps happening, tell your admin which screen it was. Nothing you saved is lost,
                and the rest of the app keeps working.
              </p>
              {/* Developers only (dev build), closed by default: users never see code or stack traces */}
              {!import.meta.env.PROD && this.state.error && (
                <details className="mt-4 text-xs text-muted-foreground">
                  <summary className="cursor-pointer select-none">Technical details (developers)</summary>
                  <pre className="mt-2 max-h-48 overflow-auto rounded bg-muted p-3 text-destructive">
                    {this.state.error.message}
                    {'\n\n'}
                    {this.state.errorInfo?.componentStack}
                  </pre>
                </details>
              )}
            </CardContent>
            <CardFooter className="flex gap-2">
              <Button variant="outline" size="sm" onClick={this.handleReset}>
                <RefreshCw className="mr-2 h-4 w-4" />
                Try again
              </Button>
              <Button variant="outline" size="sm" onClick={() => (window.location.href = '/')}>
                <Home className="mr-2 h-4 w-4" />
                Go home
              </Button>
            </CardFooter>
          </Card>
        </div>
      )
    }

    return this.props.children
  }
}
