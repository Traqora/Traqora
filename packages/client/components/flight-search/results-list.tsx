"use client"

import Link from "next/link"
import { FlightCard, Flight } from "./flight-card"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getSearchUiState } from "./search-state"
import { 
  Plane, 
  Search, 
  AlertCircle, 
  ChevronDown,
  Filter
} from "lucide-react"

interface ResultsListProps {
  flights: Flight[]
  isLoading: boolean
  error: string | null
  hasMore: boolean
  onLoadMore: () => void
  isLoadingMore: boolean
  totalResults?: number
  searchQuery?: string
  sortBy?: string
  sortOrder?: string
  onSortChange?: (sortBy: string, sortOrder: string) => void
  compareSelectable?: boolean
  compareSelectedIds?: string[]
  onToggleCompare?: (flightId: string) => void
  /** Has a search been submitted in this session? Defaults to true for backwards compatibility; passing false renders the idle state instead of the empty state. */
  hasSearched?: boolean
  /** Retry the failed search. Defaults to a full page reload when not provided. */
  onRetry?: () => void
  providerResults?: { complete: boolean; succeeded: number; failed: number } | null
  onClearFilters?: () => void
}

export function ResultsList({
  flights,
  isLoading,
  error,
  hasMore,
  onLoadMore,
  isLoadingMore,
  totalResults,
  searchQuery,
  sortBy = "price",
  sortOrder = "asc",
  onSortChange,
  compareSelectable = false,
  compareSelectedIds = [],
  onToggleCompare,
  hasSearched = true,
  onRetry,
  providerResults,
  onClearFilters,
}: ResultsListProps) {
  const uiState = getSearchUiState({
    hasSearched,
    isLoading,
    error,
    resultCount: flights.length,
    providerResultsComplete: providerResults?.complete,
  })
  const showErrorState = uiState === "error"
  const showEmptyState = uiState === "empty"
  const showIdleState = uiState === "idle"

  // Loading skeleton
  if (isLoading && flights.length === 0) {
    return (
      <div className="space-y-4" role="status" aria-live="polite" aria-busy="true" aria-label="Searching flights">
        <div className="flex items-center justify-between">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-10 w-32" />
        </div>
        {Array.from({ length: 5 }).map((_, i) => (
          <Card key={i} className="border-0 bg-card/50 backdrop-blur-sm">
            <CardContent className="p-6">
              <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                <div className="flex items-center gap-3 lg:w-48">
                  <Skeleton className="w-8 h-8 rounded" />
                  <div className="space-y-1">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-3 w-16" />
                  </div>
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between">
                    <div className="text-center space-y-1">
                      <Skeleton className="h-8 w-16 mx-auto" />
                      <Skeleton className="h-4 w-12 mx-auto" />
                    </div>
                    <div className="flex-1 px-4 space-y-1">
                      <Skeleton className="h-4 w-full" />
                      <Skeleton className="h-3 w-20 mx-auto" />
                    </div>
                    <div className="text-center space-y-1">
                      <Skeleton className="h-8 w-16 mx-auto" />
                      <Skeleton className="h-4 w-12 mx-auto" />
                    </div>
                  </div>
                </div>
                <div className="lg:w-32 space-y-2">
                  <Skeleton className="h-6 w-full" />
                  <Skeleton className="h-4 w-16 mx-auto" />
                </div>
                <div className="lg:w-40 space-y-2">
                  <Skeleton className="h-8 w-20 ml-auto" />
                  <Skeleton className="h-4 w-16 ml-auto" />
                  <Skeleton className="h-9 w-full" />
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    )
  }

  // Error state
  if (showErrorState) {
    return (
      <Card className="border-destructive/50 bg-destructive/5">
        <CardContent className="p-6 text-center">
          <div role="alert">
          <AlertCircle className="h-12 w-12 text-destructive mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-destructive mb-2">Search Error</h3>
          <p className="text-muted-foreground mb-4">{error}</p>
          <Button variant="outline" onClick={onRetry ?? (() => window.location.reload())}>
            Try Again
          </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  // Idle state: no search submitted yet this session
  if (showIdleState) {
    return (
      <Card className="border-0 bg-card/50 backdrop-blur-sm">
        <CardContent className="p-12 text-center">
          <div role="status">
          <Search className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-xl font-semibold mb-2">Start a flight search</h3>
          <p className="text-muted-foreground mb-4">
            Enter your travel details above to see available flights.
          </p>
          </div>
        </CardContent>
      </Card>
    )
  }

  // Empty state
  if (showEmptyState) {
    return (
      <Card className="border-0 bg-card/50 backdrop-blur-sm">
        <CardContent className="p-12 text-center">
          <Search className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
          <h3 className="text-xl font-semibold mb-2">No flights found</h3>
          <p className="text-muted-foreground mb-4">
            {searchQuery 
              ? `No flights match your search criteria for "${searchQuery}"`
              : "Try adjusting your search criteria or filters"
            }
          </p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            {onClearFilters && <Button variant="outline" onClick={onClearFilters}>
              <Filter className="h-4 w-4 mr-2" />
              Clear Filters
            </Button>}
            <Button variant="outline" asChild>
              <Link href="/#search-form">
              <Search className="h-4 w-4 mr-2" />
              New Search
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  if (uiState === "partial" && flights.length === 0) {
    return (
      <Card className="border-amber-500/40 bg-amber-500/5">
        <CardContent className="p-6 text-center" role="status" aria-live="polite">
          <AlertCircle className="h-10 w-10 text-amber-600 mx-auto mb-3" aria-hidden="true" />
          <h3 className="text-lg font-semibold mb-2">Search results may be incomplete</h3>
          <p className="text-muted-foreground mb-4">
            Some flight providers could not respond, so no complete result set is available. Try again or change your search.
          </p>
          <div className="flex justify-center gap-2">
            <Button variant="outline" onClick={onRetry ?? (() => window.location.reload())}>Try Again</Button>
            <Button variant="outline" asChild><Link href="/#search-form">New Search</Link></Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      {/* Results Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2" role="status" aria-live="polite" aria-atomic="true">
          <Plane className="h-5 w-5 text-primary" aria-hidden="true" />
          <span className="font-medium">
            {totalResults !== undefined ? (
              <>
                {totalResults.toLocaleString()} flight{totalResults !== 1 ? "s" : ""} found
              </>
            ) : (
              <>
                {flights.length} flight{flights.length !== 1 ? "s" : ""}
                {hasMore && " (showing first results)"}
              </>
            )}
          </span>
          {searchQuery && (
            <Badge variant="secondary" className="ml-2" aria-label={`Search query: ${searchQuery}`}>
              {searchQuery}
            </Badge>
          )}
        </div>

        {/* Sort Controls */}
        {onSortChange && (
          <div className="relative">
          <Select
            value={`${sortBy}:${sortOrder}`}
            onValueChange={(value) => {
              const [nextSortBy, nextSortOrder] = value.split(":")
              onSortChange(nextSortBy, nextSortOrder)
            }}
          >
            <SelectTrigger className="min-w-48" aria-label={`Sort results, currently ${sortBy} ${sortOrder}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="price:asc">Price: lowest first</SelectItem>
              <SelectItem value="price:desc">Price: highest first</SelectItem>
              <SelectItem value="duration:asc">Duration: shortest first</SelectItem>
              <SelectItem value="duration:desc">Duration: longest first</SelectItem>
              <SelectItem value="departure_time:asc">Departure: earliest first</SelectItem>
              <SelectItem value="departure_time:desc">Departure: latest first</SelectItem>
              <SelectItem value="rating:desc">Rating: highest first</SelectItem>
              <SelectItem value="rating:asc">Rating: lowest first</SelectItem>
            </SelectContent>
          </Select>
          </div>
        )}
      </div>

      {uiState === "partial" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-4" role="status" aria-live="polite">
          <p className="text-sm">
            Some flight providers could not respond. These results may not include every available offer.
          </p>
          <Button variant="outline" size="sm" onClick={onRetry ?? (() => window.location.reload())}>Retry Search</Button>
        </div>
      )}

      {/* Flight Cards */}
      <div className="space-y-4">
        {flights.map((flight) => (
          <FlightCard
            key={flight.id}
            flight={flight}
            compareSelectable={compareSelectable}
            compareSelected={compareSelectedIds.includes(flight.id)}
            onToggleCompare={onToggleCompare}
          />
        ))}
      </div>

      {/* Load More */}
      {hasMore && (
        <div className="text-center pt-4">
          <Button
            variant="outline"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            size="lg"
          >
            {isLoadingMore ? (
              <>
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current mr-2"></div>
                Loading more flights...
              </>
            ) : (
              <>
                <ChevronDown className="h-4 w-4 mr-2" />
                Load More Flights
              </>
            )}
          </Button>
        </div>
      )}

      {/* Loading More Indicator */}
      {isLoadingMore && (
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={`loading-${i}`} className="border-0 bg-card/50 backdrop-blur-sm">
              <CardContent className="p-6">
                <div className="flex flex-col lg:flex-row lg:items-center gap-4">
                  <div className="flex items-center gap-3 lg:w-48">
                    <Skeleton className="w-8 h-8 rounded" />
                    <div className="space-y-1">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-3 w-16" />
                    </div>
                  </div>
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <div className="text-center space-y-1">
                        <Skeleton className="h-8 w-16 mx-auto" />
                        <Skeleton className="h-4 w-12 mx-auto" />
                      </div>
                      <div className="flex-1 px-4 space-y-1">
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-3 w-20 mx-auto" />
                      </div>
                      <div className="text-center space-y-1">
                        <Skeleton className="h-8 w-16 mx-auto" />
                        <Skeleton className="h-4 w-12 mx-auto" />
                      </div>
                    </div>
                  </div>
                  <div className="lg:w-32 space-y-2">
                    <Skeleton className="h-6 w-full" />
                    <Skeleton className="h-4 w-16 mx-auto" />
                  </div>
                  <div className="lg:w-40 space-y-2">
                    <Skeleton className="h-8 w-20 ml-auto" />
                    <Skeleton className="h-4 w-16 ml-auto" />
                    <Skeleton className="h-9 w-full" />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}