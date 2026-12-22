"use client"

import { useCallback, useEffect, useState } from "react"
import { HomeNav } from "@/components/home-nav"
import { ResultsList } from "@/components/flight-search/results-list"
import { SearchForm, type SearchFormData } from "@/components/flight-search/search-form"
import { useFlightSearch } from "@/hooks/use-flight-search"
import type { FlightSearchParams } from "@/lib/api"
import { useRouter } from "next/navigation"

type SortBy = NonNullable<FlightSearchParams["sort"]>
type SortOrder = NonNullable<FlightSearchParams["sort_order"]>

const sortFields: SortBy[] = ["price", "duration", "departure_time", "rating"]
const sortOrders: SortOrder[] = ["asc", "desc"]

function searchValuesFromUrl(): Partial<SearchFormData> {
  const params = new URLSearchParams(window.location.search)
  return {
    tripType: params.get("tripType") === "roundtrip" ? "roundtrip" : "oneway",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    departure: params.get("departure") ?? "",
    return: params.get("return") ?? "",
    passengers: params.get("passengers") ?? "1",
    class: (params.get("class") as SearchFormData["class"]) ?? "economy",
  }
}

function isCompleteSearch(values: Partial<SearchFormData>): values is SearchFormData {
  const cabins: SearchFormData["class"][] = ["economy", "premium_economy", "business", "first"]
  const isCalendarDate = (value: string | undefined) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const parsed = new Date(`${value}T00:00:00.000Z`)
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }
  const validRoundTrip = values.tripType !== "roundtrip" || Boolean(
    values.return && isCalendarDate(values.return) && values.departure && values.return > values.departure,
  )

  return Boolean(
    values.from && /^[A-Z]{3}$/.test(values.from) &&
    values.to && /^[A-Z]{3}$/.test(values.to) && values.from !== values.to &&
    values.departure && isCalendarDate(values.departure) &&
    values.passengers && Number.isInteger(Number(values.passengers)) && Number(values.passengers) >= 1 && Number(values.passengers) <= 9 &&
    values.class && cabins.includes(values.class) && ["oneway", "roundtrip"].includes(values.tripType ?? "") &&
    validRoundTrip,
  )
}

export default function SearchPage() {
  const router = useRouter()
  const outbound = useFlightSearch()
  const inbound = useFlightSearch()
  const [formReady, setFormReady] = useState(false)
  const [initialValues, setInitialValues] = useState<Partial<SearchFormData>>()
  const [submittedSearch, setSubmittedSearch] = useState<SearchFormData | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [isRoundTrip, setIsRoundTrip] = useState(false)
  const [sortBy, setSortBy] = useState<SortBy>("price")
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc")

  const runSearch = useCallback((data: SearchFormData, sort: SortBy, order: SortOrder) => {
    const request: FlightSearchParams = {
      from: data.from,
      to: data.to,
      date: data.departure,
      passengers: Number(data.passengers),
      class: data.class,
      sort,
      sort_order: order,
      page_size: 20,
    }
    const roundTrip = data.tripType === "roundtrip" && Boolean(data.return)
    setSubmittedSearch(data)
    setHasSearched(true)
    setIsRoundTrip(roundTrip)
    void outbound.searchFlights(request)
    if (roundTrip && data.return) {
      void inbound.searchFlights({
        ...request,
        from: data.to,
        to: data.from,
        date: data.return,
      })
    }
  }, [inbound.searchFlights, outbound.searchFlights])

  useEffect(() => {
    const values = searchValuesFromUrl()
    setInitialValues(values)
    setFormReady(true)
    if (isCompleteSearch(values)) {
      runSearch(values, "price", "asc")
    }
  }, [runSearch])

  const handleSearch = (data: SearchFormData) => {
    const params = new URLSearchParams({
      tripType: data.tripType,
      from: data.from,
      to: data.to,
      departure: data.departure,
      passengers: data.passengers,
      class: data.class,
    })
    if (data.tripType === "roundtrip" && data.return) params.set("return", data.return)
    router.push(`/search?${params.toString()}`)
    runSearch(data, sortBy, sortOrder)
  }

  const handleSortChange = (nextSort: string, nextOrder: string) => {
    if (!sortFields.includes(nextSort as SortBy) || !sortOrders.includes(nextOrder as SortOrder)) return
    const validatedSort = nextSort as SortBy
    const validatedOrder = nextOrder as SortOrder
    setSortBy(validatedSort)
    setSortOrder(validatedOrder)
    if (submittedSearch) runSearch(submittedSearch, validatedSort, validatedOrder)
  }

  const retrySearch = () => {
    if (submittedSearch) runSearch(submittedSearch, sortBy, sortOrder)
  }

  return (
    <div className="min-h-screen bg-background">
      <HomeNav />
      <main className="mx-auto max-w-6xl space-y-8 px-4 py-8">
        <h1 className="text-2xl font-semibold">Flight search</h1>
        {formReady && <SearchForm onSearch={handleSearch} initialValues={initialValues} isLoading={outbound.isLoading} />}
        <section aria-labelledby="outbound-results-heading" className="space-y-4">
          <h2 id="outbound-results-heading" className="text-xl font-semibold">Available flights</h2>
          <ResultsList
            flights={outbound.flights}
            isLoading={outbound.isLoading}
            error={outbound.error}
            hasMore={false}
            onLoadMore={() => {}}
            isLoadingMore={false}
            totalResults={outbound.flights.length}
            searchQuery={submittedSearch ? `${submittedSearch.from} to ${submittedSearch.to}` : undefined}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSortChange={handleSortChange}
            hasSearched={hasSearched}
            onRetry={retrySearch}
            providerResults={outbound.providerResults}
          />
        </section>
        {isRoundTrip && (
          <section aria-labelledby="return-results-heading" className="space-y-4">
            <h2 id="return-results-heading" className="text-xl font-semibold">Return flights</h2>
            <ResultsList
              flights={inbound.flights}
              isLoading={inbound.isLoading}
              error={inbound.error}
              hasMore={false}
              onLoadMore={() => {}}
              isLoadingMore={false}
              totalResults={inbound.flights.length}
              searchQuery={submittedSearch ? `${submittedSearch.to} to ${submittedSearch.from}` : undefined}
              sortBy={sortBy}
              sortOrder={sortOrder}
              onSortChange={handleSortChange}
              hasSearched={hasSearched}
              onRetry={retrySearch}
              providerResults={inbound.providerResults}
            />
          </section>
        )}
      </main>
    </div>
  )
}
