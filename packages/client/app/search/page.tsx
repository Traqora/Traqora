"use client"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { HomeNav } from "@/components/home-nav"
import { ResultsList } from "@/components/flight-search/results-list"
import { SearchForm, type SearchFormData } from "@/components/flight-search/search-form"
import { apiClient, type Flight, type FlightSearchParams } from "@/lib/api"

const sortOptions = ["price", "duration", "departure_time", "rating"] as const
const cabinOptions = ["economy", "premium_economy", "business", "first"] as const

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export default function SearchPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const queryString = searchParams.toString()
  const [outboundFlights, setOutboundFlights] = useState<Flight[]>([])
  const [inboundFlights, setInboundFlights] = useState<Flight[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [retry, setRetry] = useState(0)

  const query = new URLSearchParams(queryString)
  const from = query.get("from") || ""
  const to = query.get("to") || ""
  const departure = query.get("departure") || ""
  const returnDate = query.get("return") || ""
  const tripTypeParam = query.get("tripType")
  const hasSearchCriteria = Boolean(from || to || departure)
  const tripType = tripTypeParam === "roundtrip" || returnDate
    ? "roundtrip"
    : tripTypeParam === "oneway" || hasSearchCriteria
      ? "oneway"
      : "roundtrip"
  const passengers = Number(query.get("passengers") || 1)
  const cabinParam = query.get("class") || "economy"
  const travelClass = cabinOptions.includes(cabinParam as typeof cabinOptions[number])
    ? cabinParam as FlightSearchParams["class"]
    : "economy"
  const sortParam = query.get("sort") || "price"
  const sortBy: NonNullable<FlightSearchParams["sort"]> = sortOptions.includes(sortParam as typeof sortOptions[number])
    ? sortParam as NonNullable<FlightSearchParams["sort"]>
    : "price"
  const sortOrder = query.get("sort_order") === "desc" ? "desc" : "asc"

  useEffect(() => {
    if (!from && !to && !departure) {
      setHasSearched(false)
      setOutboundFlights([])
      setInboundFlights([])
      setError(null)
      setIsLoading(false)
      return
    }

    setHasSearched(true)
    setOutboundFlights([])
    setInboundFlights([])
    setError(null)
    if (
      !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to ||
      !isCalendarDate(departure) || !Number.isInteger(passengers) || passengers < 1 || passengers > 9
    ) {
      setError("Check the route, departure date, and passenger count.")
      setIsLoading(false)
      return
    }
    if (tripType === "roundtrip" && (!isCalendarDate(returnDate) || returnDate <= departure)) {
      setError("Choose a return date after departure.")
      setIsLoading(false)
      return
    }

    let active = true
    setIsLoading(true)
    const request: FlightSearchParams = {
      from,
      to,
      date: departure,
      passengers,
      class: travelClass,
      sort: sortBy,
      sort_order: sortOrder,
    }

    const loadResults = async () => {
      try {
        if (tripType === "roundtrip") {
          const response = await apiClient.searchRoundTripFlights({ ...request, returnDate })
          if (!active) return
          if (!response.success || !response.data) throw new Error(response.error?.message || "Flight search failed")
          setOutboundFlights(response.data.outbound.data)
          setInboundFlights(response.data.inbound.data)
        } else {
          const response = await apiClient.searchFlights(request)
          if (!active) return
          if (!response.success || !response.data) throw new Error(response.error?.message || "Flight search failed")
          setOutboundFlights(response.data)
        }
      } catch (requestError) {
        if (active) setError(requestError instanceof Error ? requestError.message : "Flight search failed")
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void loadResults()
    return () => { active = false }
  }, [departure, from, passengers, queryString, retry, returnDate, sortBy, sortOrder, to, travelClass, tripType])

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
  }

  const handleSortChange = (nextSort: string, nextOrder: string) => {
    const params = new URLSearchParams(queryString)
    params.set("sort", nextSort)
    params.set("sort_order", nextOrder)
    router.push(`/search?${params.toString()}`)
  }

  const initialValues: Partial<SearchFormData> = {
    tripType,
    from,
    to,
    departure,
    return: returnDate,
    passengers: String(passengers),
    class: travelClass,
  }

  return (
    <div className="min-h-screen bg-background">
      <HomeNav />
      <div className="mx-auto w-full max-w-7xl space-y-6 px-3 pb-5 pt-24 sm:px-6 sm:pb-8 sm:pt-28 lg:px-8">
        <h1 className="text-2xl font-semibold">Search flights</h1>
        <SearchForm key={queryString} onSearch={handleSearch} isLoading={isLoading} initialValues={initialValues} />
        <section aria-label="Flight search results" className="min-w-0 space-y-6">
          {tripType === "roundtrip" && hasSearched && (
            <h2 className="text-lg font-semibold">Outbound flights: {from} to {to}</h2>
          )}
          <ResultsList
            flights={outboundFlights}
            isLoading={isLoading}
            error={error}
            hasMore={false}
            onLoadMore={() => undefined}
            isLoadingMore={false}
            totalResults={hasSearched && !isLoading && !error ? outboundFlights.length : undefined}
            searchQuery={from && to ? `${from} to ${to}` : undefined}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSortChange={handleSortChange}
            hasSearched={hasSearched}
            onRetry={() => setRetry((value) => value + 1)}
          />
          {tripType === "roundtrip" && hasSearched && (
            <div className="min-w-0 space-y-4">
              <h2 className="text-lg font-semibold">Return flights: {to} to {from}</h2>
              <ResultsList
                flights={inboundFlights}
                isLoading={isLoading}
                error={error}
                hasMore={false}
                onLoadMore={() => undefined}
                isLoadingMore={false}
                totalResults={hasSearched && !isLoading && !error ? inboundFlights.length : undefined}
                searchQuery={`${to} to ${from}`}
                sortBy={sortBy}
                sortOrder={sortOrder}
                onSortChange={handleSortChange}
                hasSearched={hasSearched}
                onRetry={() => setRetry((value) => value + 1)}
              />
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
