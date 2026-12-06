import { createFileRoute, Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { ArrowLeft, Loader2, Search } from 'lucide-react'
import { Input } from '../../components/ui/input'
import { Label } from '../../components/ui/label'
import { trackReservation, TrackingNotFoundError, type TrackingResult } from '../../components/public-tracking/tracking-client'
import { TrackingResultView } from '../../components/public-tracking/tracking-view'
import { requireRouteAccess } from '../../lib/auth'

export const Route = createFileRoute('/_authenticated/track')({
  validateSearch: (search: Record<string, unknown>): { code?: string } =>
        typeof search.code === 'string' && search.code.trim() ? { code: search.code.trim() } : {},
  beforeLoad: requireRouteAccess('/track'),
  component: TrackPage,
})

function TrackPage() {
  const { code: codeParam } = Route.useSearch()
  const [code, setCode] = useState(codeParam ?? '')
  // Second factor: a cargo unit ID or a bill of lading number.
  const [factor, setFactor] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ data: TrackingResult; factor: string; at: number } | null>(null)
  const resultRef = useRef<HTMLDivElement>(null)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!code.trim() || !factor.trim()) {
      setError('Enter both your confirmation code and a cargo unit ID or bill of lading number.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await trackReservation(code, factor)
      setResult({ data, factor, at: Date.now() })
      // On a phone the result starts below the fold; bring it into view
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    } catch (err) {
      setResult(null)
      setError(
        err instanceof TrackingNotFoundError
          ? "We couldn't find a reservation matching that confirmation code and cargo unit ID or bill of lading number. Check both and try again."
          : (err as Error).message
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-gray-50">
      <main className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-5 sm:gap-5 sm:px-6 sm:py-8">
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-gray-900">Track a reservation</h1>
              <p className="mt-1 text-sm text-gray-500">
                Enter the confirmation code from your reservation and one of its cargo unit IDs or bill of lading numbers.
              </p>
            </div>
            {/* Once a result shows, its header has the Exit button instead. */}
            {!result && (
              <Link
                to="/"
                className="inline-flex shrink-0 items-center gap-2 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-900 shadow-sm transition-colors hover:bg-gray-50"
              >
                <ArrowLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Back to sign in</span>
                <span className="sm:hidden">Sign in</span>
              </Link>
            )}
          </div>

          <form onSubmit={onSubmit} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end" noValidate>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="track-code">Confirmation code</Label>
              <Input
                id="track-code"
                name="code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="PCIS-XXXX-XXXX"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="h-11 bg-white uppercase placeholder:normal-case sm:h-10"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="track-cargo">Cargo unit ID or Bill of Lading number</Label>
              <Input
                id="track-cargo"
                name="factor"
                value={factor}
                onChange={(e) => setFactor(e.target.value)}
                placeholder="e.g. ABCU1234567 or a BL number"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                autoFocus={!!codeParam}
                className="h-11 bg-white uppercase placeholder:normal-case sm:h-10"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-blue-600 px-5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-blue-700 disabled:opacity-60 sm:h-10"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              Track
            </button>
          </form>

          {error && (
            <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
        </section>

        <div ref={resultRef} className="scroll-mt-4">
          {result && <TrackingResultView key={result.at} data={result.data} factor={result.factor} />}
        </div>
      </main>
    </div>
  )
}
