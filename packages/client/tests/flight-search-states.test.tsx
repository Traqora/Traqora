import { fireEvent, render, screen } from '@testing-library/react'
import { ResultsList } from '@/components/flight-search/results-list'
import { SearchForm } from '@/components/flight-search/search-form'
import { getSearchUiState, SearchStateInput } from '@/components/flight-search/search-state'
import { apiClient } from '@/lib/api'
import type { Flight } from '@/components/flight-search/flight-card'

const flights: Flight[] = [
  {
    id: 'fl1',
    from: 'JFK',
    to: 'LAX',
    departure_time: '2026-09-01T08:30:00Z',
    airline: 'AA',
    airline_name: 'American Airlines',
    stops: 0,
    duration: 195,
    price: 450,
    rating: 4.5,
    available_seats: 3,
    class: 'economy',
  },
]

const baseProps = {
  flights,
  isLoading: false,
  error: null as string | null,
  hasMore: false,
  onLoadMore: jest.fn(),
  isLoadingMore: false,
  totalResults: 1,
}

describe('getSearchUiState (issue #672 contract)', () => {
  const cases: Array<[SearchStateInput, string, string]> = [
    [{ hasSearched: false, isLoading: false, error: null, resultCount: 0 }, 'idle', 'no search submitted yet'],
    [{ hasSearched: false, isLoading: true, error: null, resultCount: 0 }, 'loading', 'first results in flight'],
    [{ hasSearched: true, isLoading: false, error: null, resultCount: 2 }, 'success', 'happy path with results'],
    [{ hasSearched: true, isLoading: false, error: null, resultCount: 0 }, 'empty', 'search completed without matches'],
    [{ hasSearched: true, isLoading: false, error: 'API down', resultCount: 0 }, 'error', 'request failed'],
    [{ hasSearched: true, isLoading: false, error: null, resultCount: 2, providerResultsComplete: false }, 'partial', 'some providers failed'],
  ]

  it.each(cases)('maps %s to %s (%s)', (input, expected) => {
    expect(getSearchUiState(input)).toBe(expected)
  })

  it('error has the highest priority, even with results and a running request', () => {
    expect(getSearchUiState({ hasSearched: true, isLoading: true, error: 'boom', resultCount: 5 })).toBe('error')
  })

  it('treats resultCount > 0 as success regardless of the loading flag', () => {
    expect(getSearchUiState({ hasSearched: true, isLoading: true, error: null, resultCount: 3 })).toBe('success')
  })

  it('shows an incomplete state instead of claiming no flights when providers failed', () => {
    expect(getSearchUiState({
      hasSearched: true,
      isLoading: false,
      error: null,
      resultCount: 0,
      providerResultsComplete: false,
    })).toBe('partial')
  })
})

describe('ResultsList flight search UI states (issue #672)', () => {
  it('renders the distinct idle state before any search has been submitted', () => {
    render(<ResultsList {...baseProps} flights={[]} totalResults={0} hasSearched={false} />)

    expect(screen.getByText('Start a flight search')).toBeInTheDocument()
    expect(screen.queryByText('No flights found')).not.toBeInTheDocument()
  })

  it('keeps the empty state for a completed search that returned nothing', () => {
    render(<ResultsList {...baseProps} flights={[]} totalResults={0} hasSearched searchQuery="CDG" />)

    expect(screen.getByText('No flights found')).toBeInTheDocument()
    expect(screen.queryByText('Start a flight search')).not.toBeInTheDocument()
  })

  it('announces incomplete results and offers a retry while retaining available flights', () => {
    const onRetry = jest.fn()
    render(
      <ResultsList
        {...baseProps}
        providerResults={{ complete: false, succeeded: 1, failed: 1 }}
        onRetry={onRetry}
      />,
    )

    expect(screen.getByText(/may not include every available offer/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry Search' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(screen.getByText('$450')).toBeInTheDocument()
  })

  it('does not present an incomplete empty response as a complete no-results state', () => {
    render(
      <ResultsList
        {...baseProps}
        flights={[]}
        totalResults={0}
        providerResults={{ complete: false, succeeded: 0, failed: 1 }}
      />,
    )

    expect(screen.getByText('Search results may be incomplete')).toBeInTheDocument()
    expect(screen.queryByText('No flights found')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'New Search' })).toHaveAttribute('href', '/#search-form')
  })

  it('defaults to the empty state when hasSearched is not provided, preserving prior behavior', () => {
    render(<ResultsList {...baseProps} flights={[]} totalResults={0} />)

    expect(screen.getByText('No flights found')).toBeInTheDocument()
  })

  it('invokes the provided onRetry handler instead of reloading the page', () => {
    const onRetry = jest.fn()
    render(<ResultsList {...baseProps} flights={[]} error="The flight service is unavailable" hasSearched onRetry={onRetry} />)

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('failure mode: with no retry handler the fallback reload is still wired to the retry button', () => {
    // jsdom marks window.location.reload read-only, so observe the reload via the
    // "Not implemented: window.location.reload" console error jsdom emits on click.
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    render(<ResultsList {...baseProps} flights={[]} error="boom" hasSearched />)

    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }))
    // jsdom reports the attempted reload/navigation as a console error
    expect(
      consoleError.mock.calls.some((call) => String(call[0]).includes('Not implemented')),
    ).toBe(true)
    consoleError.mockRestore()
  })

  it('loading state takes precedence over the idle state on first load', () => {
    const { container } = render(
      <ResultsList {...baseProps} flights={[]} isLoading totalResults={undefined} hasSearched={false} />,
    )

    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0)
    expect(screen.queryByText('Start a flight search')).not.toBeInTheDocument()
  })
})

describe('SearchForm keyboard accessibility', () => {
  it('selects an airport suggestion with arrow keys and Enter', async () => {
    const airportLookup = jest.spyOn(apiClient, 'searchAirports').mockResolvedValue({
      success: true,
      data: [{ code: 'JFK', city: 'New York', name: 'John F Kennedy International' }],
    } as any)
    render(<SearchForm onSearch={jest.fn()} />)

    const origin = screen.getByRole('combobox', { name: 'Origin Airport Code' })
    fireEvent.change(origin, { target: { value: 'J' } })
    expect(await screen.findByRole('option', { name: /JFK - New York/ })).toBeInTheDocument()

    fireEvent.keyDown(origin, { key: 'ArrowDown' })
    fireEvent.keyDown(origin, { key: 'Enter' })

    expect(origin).toHaveValue('JFK')
    expect(screen.queryByRole('listbox', { name: 'Origin airport suggestions' })).not.toBeInTheDocument()
    airportLookup.mockRestore()
  })
})
