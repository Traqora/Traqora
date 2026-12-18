"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Separator } from "@/components/ui/separator"
import {
  Plane,
  Clock,
  MapPin,
  Star,
  Wallet,
  ArrowRight,
  Users,
  Zap
} from "lucide-react"
import Link from "next/link"
import { airportChangeNotices } from "@/app/search/airport-change"
import { AirportChangeWarning } from "@/app/search/airport-change-warning"
import { formatAirportClock } from "@/lib/airport-time"
import { CarrierLabels } from "./carrier-labels"


export interface Flight {
  id: string
  from: string
  to: string
  fromCity?: string
  toCity?: string
  departure_time: string
  arrival_time?: string
  airline: string
  airline_name?: string
  marketingCarrier?: string
  operatingCarrier?: string
  providerOfferId?: string
  flightNumber?: string
  segments?: Array<{
    origin?: string
    destination?: string
    from?: string
    to?: string
    marketingCarrier?: string
    operatingCarrier?: string
    flightNumber?: string
  }>
  stops: number
  duration: number // in minutes
  price: number
  rating: number
  available_seats: number
  class: "economy" | "premium_economy" | "business" | "first"
  date?: string
  provenance?: {
    source: string
    imported_at: string
    source_updated_at?: string
    freshness: "fresh" | "stale" | "unknown"
  }
  aircraft?: string
  amenities?: string[]
}

interface FlightCardProps {
  flight: Flight
  showXLMPrice?: boolean
  xlmRate?: number // USD to XLM conversion rate
  compareSelectable?: boolean
  compareSelected?: boolean
  onToggleCompare?: (flightId: string) => void
}

const airlineNames: Record<string, string> = {
  "AA": "American Airlines",
  "DL": "Delta Air Lines", 
  "UA": "United Airlines",
  "B6": "JetBlue Airways",
  "WN": "Southwest Airlines",
  "AS": "Alaska Airlines",
  "F9": "Frontier Airlines",
  "NK": "Spirit Airlines",
}

const airlineLogos: Record<string, string> = {
  "AA": "/airlines/american.png",
  "DL": "/airlines/delta.png",
  "UA": "/airlines/united.png", 
  "B6": "/airlines/jetblue.png",
  "WN": "/airlines/southwest.png",
  "AS": "/airlines/alaska.png",
  "F9": "/airlines/frontier.png",
  "NK": "/airlines/spirit.png",
}

export function FlightCard({
  flight,
  showXLMPrice = true,
  xlmRate = 0.12,
  compareSelectable = false,
  compareSelected = false,
  onToggleCompare,
}: FlightCardProps) {
  const formatTime = (dateString: string, airportCode: string) => {
    const { time, zoneLabel } = formatAirportClock(dateString, airportCode)
    return `${time} ${zoneLabel}`
  }

  const formatDuration = (minutes: number) => {
    const hours = Math.floor(minutes / 60)
    const mins = minutes % 60
    return `${hours}h ${mins}m`
  }

  const getStopsText = (stops: number) => {
    if (stops === 0) return "Non-stop"
    return `${stops} stop${stops > 1 ? "s" : ""}`
  }

  const getClassBadgeVariant = (flightClass: string) => {
    switch (flightClass) {
      case "first": return "default"
      case "business": return "secondary" 
      case "premium_economy": return "outline"
      default: return "outline"
    }
  }

  const getClassDisplayName = (flightClass: string) => {
    switch (flightClass) {
      case "premium_economy": return "Premium Economy"
      case "business": return "Business"
      case "first": return "First Class"
      default: return "Economy"
    }
  }

  const xlmPrice = flight.price / xlmRate
  const airlineName = airlineNames[flight.airline] || flight.airline_name || flight.airline
  const airlineLogo = airlineLogos[flight.airline]
  const localDepartureDate = new Date(flight.departure_time).toLocaleDateString("en-CA")
  const hasDateMismatch = Boolean(flight.date && localDepartureDate !== flight.date)
  const airportChangeSegments = (flight.segments || []).flatMap((segment) => {
    const origin = segment.origin || segment.from
    const destination = segment.destination || segment.to
    return origin && destination ? [{ origin, destination }] : []
  })

  return (
    <Card className="hover:shadow-lg transition-shadow duration-200 border-0 bg-card/50 backdrop-blur-sm">
      <CardContent className="p-4 sm:p-6">
        {hasDateMismatch && (
          <div
            className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
            role="status"
          >
            Departure is listed as {flight.date} at {flight.from}; your local timezone shows {localDepartureDate}.
            Confirm the airport date before booking.
          </div>
        )}
        {flight.provenance && (
          <div className="mb-4 flex flex-wrap gap-2 text-xs text-muted-foreground" aria-label="Flight data provenance">
            <span>Source: {flight.provenance.source}</span>
            <span>Freshness: {flight.provenance.freshness}</span>
          </div>
        )}
        <div className="flex min-w-0 flex-col xl:flex-row xl:items-center gap-4">
          {/* Airline Info */}
          <div className="flex min-w-0 items-center gap-3 xl:w-48">
            {compareSelectable && (
              <Checkbox
                id={`compare-${flight.id}`}
                checked={compareSelected}
                onCheckedChange={() => onToggleCompare?.(flight.id)}
                aria-label={`Select ${airlineName} flight for comparison`}
              />
            )}
            {airlineLogo && (
              <img 
                src={airlineLogo} 
                alt={`${airlineName} airline logo`}
                className="w-8 h-8 object-contain"
                aria-hidden="false"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            )}
            <div>
              <div className="font-medium text-sm">{airlineName}</div>
              <div className="text-xs text-muted-foreground">{flight.airline}</div>
              {(flight.segments?.length
                ? flight.segments
                : [
                    {
                      marketingCarrier: flight.marketingCarrier || flight.airline,
                      operatingCarrier: flight.operatingCarrier,
                    },
                  ]
              ).map((segment, index) => (
                <CarrierLabels
                  key={`${segment.marketingCarrier}-${index}`}
                  marketingCarrier={segment.marketingCarrier}
                  operatingCarrier={segment.operatingCarrier}
                />
              ))}
            </div>
          </div>

          {/* Flight Route & Times */}
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <div className="min-w-[4rem] text-center">
                <div className="whitespace-nowrap text-lg font-bold sm:text-2xl">{formatTime(flight.departure_time, flight.from)}</div>
                <div className="text-sm text-muted-foreground">{flight.from}</div>
                {flight.fromCity && (
                  <div className="text-xs text-muted-foreground">{flight.fromCity}</div>
                )}
              </div>

              <div className="min-w-0 flex-1 px-1 sm:px-4">
                <div className="flex items-center justify-center gap-2 mb-1">
                  <div className="h-px bg-border flex-1"></div>
                  <Plane className="h-4 w-4 text-muted-foreground" />
                  <div className="h-px bg-border flex-1"></div>
                </div>
                <div className="text-center">
                  <div className="text-sm font-medium">{formatDuration(flight.duration)}</div>
                  <div className="text-xs text-muted-foreground">{getStopsText(flight.stops)}</div>
                </div>
              </div>

              <div className="min-w-[4rem] text-center">
                <div className="whitespace-nowrap text-lg font-bold sm:text-2xl">
                  {flight.arrival_time ? formatTime(flight.arrival_time, flight.to) : "--:--"}
                </div>
                <div className="text-sm text-muted-foreground">{flight.to}</div>
                {flight.toCity && (
                  <div className="text-xs text-muted-foreground">{flight.toCity}</div>
                )}
              </div>
            </div>
            <AirportChangeWarning notices={airportChangeNotices(segmentsFromFlight(flight))} />
                      <AirportChangeWarning notices={airportChangeNotices(airportChangeSegments)} />
          </div>

          {/* Flight Details */}
          <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-3 xl:block xl:w-32 xl:space-y-2">
            <Badge variant={getClassBadgeVariant(flight.class)} className="w-full justify-center">
              {getClassDisplayName(flight.class)}
            </Badge>
            
            <div className="flex items-center justify-center gap-1 text-sm">
              <Star className="h-3 w-3 fill-yellow-400 text-yellow-400" />
              <span className="font-medium">{flight.rating}</span>
            </div>

            <div className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
              <Users className="h-3 w-3" />
              <span>{flight.available_seats} left</span>
            </div>
          </div>

          {/* Pricing */}
          <div className="grid grid-cols-2 items-center gap-2 sm:grid-cols-3 xl:block xl:w-40 xl:space-y-2">
            <div className="text-right">
              <div className="text-2xl font-bold">${flight.price}</div>
              <div className="text-sm text-muted-foreground">per person</div>
            </div>
            
            {showXLMPrice && (
              <div className="text-right">
                <div className="flex items-center justify-end gap-1 text-sm font-medium text-primary">
                  <Wallet className="h-3 w-3" />
                  <span>{xlmPrice.toFixed(2)} XLM</span>
                </div>
              </div>
            )}

            <Link 
              href={`/book/${flight.id}`} 
              className="block"
              aria-label={`Book flight ${flight.flightNumber} from ${flight.from} to ${flight.to} for $${flight.price}`}
            >
              <Button className="w-full" size="sm">
                <Zap className="h-4 w-4 mr-1" />
                Book Now
              </Button>
            </Link>
          </div>
        </div>

        {/* Additional Info */}
        {(flight.aircraft || flight.amenities) && (
          <>
            <Separator className="my-4" />
            <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
              {flight.aircraft && (
                <div className="flex items-center gap-1">
                  <Plane className="h-3 w-3" />
                  <span>{flight.aircraft}</span>
                </div>
              )}
              {flight.amenities && flight.amenities.length > 0 && (
                <div className="flex items-center gap-1">
                  <span>Amenities:</span>
                  <span>{flight.amenities.join(", ")}</span>
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
