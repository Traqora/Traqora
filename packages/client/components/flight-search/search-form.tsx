"use client"

import { useState, useEffect, type KeyboardEvent } from "react"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent } from "@/components/ui/card"
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form"
import { apiClient, type Airport } from "@/lib/api"
import { useDebounce } from "@/hooks/use-debounce"
import { ArrowUpDown, Calendar, Loader2, MapPin, Plane, Repeat, Search, Users } from "lucide-react"

const calendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date").refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, "Enter a valid calendar date")

const searchFormSchema = z.object({
  tripType: z.enum(["roundtrip", "oneway"]),
  from: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Choose a valid origin airport"),
  to: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Choose a valid destination airport"),
  departure: calendarDateSchema,
  return: z.string().optional(),
  passengers: z.string().min(1, "Number of passengers is required"),
  class: z.enum(["economy", "premium_economy", "business", "first"]),
}).superRefine(({ from, to }, ctx) => {
  if (from && to && from === to) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["to"], message: "Choose a different destination airport" })
  }
}).superRefine(({ tripType, departure, return: returnDate }, ctx) => {
  if (tripType === "roundtrip" && !returnDate) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["return"], message: "Return date is required for a round trip" })
  }
  if (returnDate) {
    const parsedReturn = calendarDateSchema.safeParse(returnDate)
    if (!parsedReturn.success) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["return"], message: "Enter a valid return date" })
    } else if (returnDate <= departure) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["return"], message: "Return date must follow departure" })
    }
  }
})

export type SearchFormData = z.infer<typeof searchFormSchema>

interface SearchFormProps {
  onSearch: (data: SearchFormData) => void
  isLoading?: boolean
  initialValues?: Partial<SearchFormData>
}

export function SearchForm({ onSearch, isLoading = false, initialValues }: SearchFormProps) {
  const [showFromSuggestions, setShowFromSuggestions] = useState(false)
  const [showToSuggestions, setShowToSuggestions] = useState(false)
  
  const [fromSuggestions, setFromSuggestions] = useState<Airport[]>([])
  const [toSuggestions, setToSuggestions] = useState<Airport[]>([])
  const [isFromLoading, setIsFromLoading] = useState(false)
  const [isToLoading, setIsToLoading] = useState(false)
  const [activeFromSuggestion, setActiveFromSuggestion] = useState(-1)
  const [activeToSuggestion, setActiveToSuggestion] = useState(-1)


  const form = useForm<SearchFormData>({
    resolver: zodResolver(searchFormSchema),
    defaultValues: {
      tripType: initialValues?.tripType || "roundtrip",
      from: initialValues?.from || "",
      to: initialValues?.to || "",
      departure: initialValues?.departure || "",
      return: initialValues?.return || "",
      passengers: initialValues?.passengers || "1",
      class: initialValues?.class || "economy",
    },
  })

  const fromValue = form.watch("from")
  const toValue = form.watch("to")
  const debouncedFrom = useDebounce(fromValue, 300)
  const debouncedTo = useDebounce(toValue, 300)

  useEffect(() => {
    if (!debouncedFrom || debouncedFrom.length < 1) {
      setFromSuggestions([])
      setIsFromLoading(false)
      return
    }
    setIsFromLoading(true)
    let active = true
    apiClient.searchAirports(debouncedFrom).then(res => {
      if (!active) return
      setFromSuggestions(res.success ? res.data : [])
      setIsFromLoading(false)
    }).catch(() => {
      if (!active) return
      setFromSuggestions([])
      setIsFromLoading(false)
    })
    return () => { active = false }
  }, [debouncedFrom])

  useEffect(() => {
    if (!debouncedTo || debouncedTo.length < 1) {
      setToSuggestions([])
      setIsToLoading(false)
      return
    }
    setIsToLoading(true)
    let active = true
    apiClient.searchAirports(debouncedTo).then(res => {
      if (!active) return
      setToSuggestions(res.success ? res.data : [])
      setIsToLoading(false)
    }).catch(() => {
      if (!active) return
      setToSuggestions([])
      setIsToLoading(false)
    })
    return () => { active = false }
  }, [debouncedTo])

  const handleSubmit = async (data: SearchFormData) => {
    const [originResult, destinationResult] = await Promise.all([
      apiClient.searchAirports(data.from),
      apiClient.searchAirports(data.to),
    ])
    const origin = originResult.success
      ? originResult.data.find((airport) => airport.code.toUpperCase() === data.from)
      : undefined
    const destination = destinationResult.success
      ? destinationResult.data.find((airport) => airport.code.toUpperCase() === data.to)
      : undefined

    if (!origin) {
      form.setError("from", {
        type: "validate",
        message: originResult.success ? "Choose an origin from the airport suggestions" : "Could not verify the origin airport. Try again.",
      })
    }
    if (!destination) {
      form.setError("to", {
        type: "validate",
        message: destinationResult.success ? "Choose a destination from the airport suggestions" : "Could not verify the destination airport. Try again.",
      })
    }
    if (!origin || !destination) return

    onSearch({ ...data, from: origin.code, to: destination.code })
  }

  const swapLocations = () => {
    const fromValue = form.getValues("from")
    const toValue = form.getValues("to")
    form.setValue("from", toValue, { shouldValidate: true })
    form.setValue("to", fromValue, { shouldValidate: true })
  }

  const selectAirport = (code: string, field: "from" | "to") => {
    form.setValue(field, code, { shouldValidate: true, shouldDirty: true })
    if (field === "from") {
      setShowFromSuggestions(false)
      setActiveFromSuggestion(-1)
    } else {
      setShowToSuggestions(false)
      setActiveToSuggestion(-1)
    }
  }

  const handleAirportKeyDown = (event: KeyboardEvent<HTMLInputElement>, field: "from" | "to") => {
    const suggestions = field === "from" ? fromSuggestions : toSuggestions
    const activeIndex = field === "from" ? activeFromSuggestion : activeToSuggestion
    const setActiveIndex = field === "from" ? setActiveFromSuggestion : setActiveToSuggestion
    const setSuggestionsOpen = field === "from" ? setShowFromSuggestions : setShowToSuggestions

    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (suggestions.length === 0) return
      event.preventDefault()
      setSuggestionsOpen(true)
      const direction = event.key === "ArrowDown" ? 1 : -1
      setActiveIndex((current) => (current < 0
        ? (direction > 0 ? 0 : suggestions.length - 1)
        : (current + direction + suggestions.length) % suggestions.length))
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault()
      const selected = suggestions[activeIndex]
      if (selected) selectAirport(selected.code, field)
    } else if (event.key === "Escape") {
      setSuggestionsOpen(false)
      setActiveIndex(-1)
    }
  }

  const getTomorrowDate = () => {
    const tomorrow = new Date()
    tomorrow.setDate(tomorrow.getDate() + 1)
    return tomorrow.toISOString().split('T')[0]
  }

  return (
    <Card className="shadow-lg border-0 bg-card/50 backdrop-blur-sm">
      <CardContent className="p-6">
        <Form {...form}>
          <form id="search-form" onSubmit={form.handleSubmit(handleSubmit)} className="space-y-6">
            {/* Trip Type Selector */}
            <div className="flex gap-2 mb-4">
              <FormField
                control={form.control}
                name="tripType"
                render={({ field }) => (
                  <FormItem className="flex-1">
                    <FormControl>
                      <div className="flex gap-2 p-1 bg-muted rounded-lg" role="group" aria-label="Trip type">
                        <button
                          type="button"
                          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-all ${
                            field.value === "roundtrip"
                              ? "bg-background shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                          onClick={() => form.setValue("tripType", "roundtrip")}
                          aria-pressed={field.value === "roundtrip"}
                        >
                          <Repeat className="h-4 w-4" />
                          Round Trip
                        </button>
                        <button
                          type="button"
                          className={`flex-1 flex items-center justify-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-all ${
                            field.value === "oneway"
                              ? "bg-background shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                          onClick={() => form.setValue("tripType", "oneway")}
                          aria-pressed={field.value === "oneway"}
                        >
                          <Plane className="h-4 w-4" />
                          One Way
                        </button>
                      </div>
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 items-end">
              {/* From Field */}
              <FormField
                control={form.control}
                name="from"
                render={({ field }) => (
                  <FormItem className="relative">
                    <FormLabel className="text-sm font-medium">From</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <MapPin className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                        <Input
                          {...field}
                          id="from-airport"
                          placeholder="JFK"
                          className="pl-10 uppercase"
                          maxLength={3}
                          aria-label="Origin Airport Code"
                          role="combobox"
                          aria-autocomplete="list"
                          aria-haspopup="listbox"
                          aria-expanded={showFromSuggestions}
                          aria-controls="from-airport-suggestions"
                          aria-activedescendant={activeFromSuggestion >= 0 ? `from-airport-option-${fromSuggestions[activeFromSuggestion]?.code}` : undefined}
                          onFocus={() => setShowFromSuggestions(true)}
                          onBlur={() => setTimeout(() => setShowFromSuggestions(false), 200)}
                          onChange={(e) => {
                            field.onChange(e.target.value.toUpperCase())
                            setActiveFromSuggestion(-1)
                          }}
                          onKeyDown={(event) => handleAirportKeyDown(event, "from")}
                        />
                        {showFromSuggestions && (
                          <div id="from-airport-suggestions" role="listbox" aria-label="Origin airport suggestions" className="absolute top-full left-0 right-0 z-50 mt-1 bg-popover border rounded-md shadow-lg max-h-60 overflow-auto">
                            {isFromLoading ? (
                              <div role="status" className="p-4 text-center text-sm text-muted-foreground flex items-center justify-center">
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Loading suggestions...
                              </div>
                            ) : fromSuggestions.length > 0 ? (
                              fromSuggestions.map((airport) => (
                                <button
                                  key={airport.code}
                                  id={`from-airport-option-${airport.code}`}
                                  type="button"
                                  role="option"
                                  aria-selected={activeFromSuggestion === fromSuggestions.indexOf(airport)}
                                  tabIndex={-1}
                                  onMouseEnter={() => setActiveFromSuggestion(fromSuggestions.indexOf(airport))}
                                  onMouseLeave={() => setActiveFromSuggestion(-1)}
                                  className="w-full px-3 py-2 text-left hover:bg-accent hover:text-accent-foreground text-sm"
                                  onMouseDown={(e) => {
                                    e.preventDefault()
                                    selectAirport(airport.code, "from")
                                  }}
                                >
                                  <div className="font-medium">{airport.code} - {airport.city}</div>
                                  <div className="text-xs text-muted-foreground">{airport.name}</div>
                                </button>
                              ))
                            ) : field.value ? (
                              <div role="status" className="p-4 text-center text-sm text-muted-foreground">
                                No airports found.
                              </div>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* To Field */}
              <FormField
                control={form.control}
                name="to"
                render={({ field }) => (
                  <FormItem className="relative">
                    <FormLabel className="text-sm font-medium">To</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <MapPin className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                        <Input
                          {...field}
                          id="to-airport"
                          placeholder="LAX"
                          className="pl-10 uppercase"
                          maxLength={3}
                          aria-label="Destination Airport Code"
                          role="combobox"
                          aria-autocomplete="list"
                          aria-haspopup="listbox"
                          aria-expanded={showToSuggestions}
                          aria-controls="to-airport-suggestions"
                          aria-activedescendant={activeToSuggestion >= 0 ? `to-airport-option-${toSuggestions[activeToSuggestion]?.code}` : undefined}
                          onFocus={() => setShowToSuggestions(true)}
                          onBlur={() => setTimeout(() => setShowToSuggestions(false), 200)}
                          onChange={(e) => {
                            field.onChange(e.target.value.toUpperCase())
                            setActiveToSuggestion(-1)
                          }}
                          onKeyDown={(event) => handleAirportKeyDown(event, "to")}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label="Swap origin and destination"
                          className="absolute -right-12 top-1/2 -translate-y-1/2 h-8 w-8 p-0 hover:bg-muted"
                          onClick={swapLocations}
                        >
                          <ArrowUpDown className="h-4 w-4" />
                        </Button>
                        {showToSuggestions && (
                          <div id="to-airport-suggestions" role="listbox" aria-label="Destination airport suggestions" className="absolute top-full left-0 right-0 z-50 mt-1 bg-popover border rounded-md shadow-lg max-h-60 overflow-auto">
                            {isToLoading ? (
                              <div role="status" className="p-4 text-center text-sm text-muted-foreground flex items-center justify-center">
                                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                Loading suggestions...
                              </div>
                            ) : toSuggestions.length > 0 ? (
                              toSuggestions.map((airport) => (
                                <button
                                  key={airport.code}
                                  id={`to-airport-option-${airport.code}`}
                                  type="button"
                                  role="option"
                                  aria-selected={activeToSuggestion === toSuggestions.indexOf(airport)}
                                  tabIndex={-1}
                                  onMouseEnter={() => setActiveToSuggestion(toSuggestions.indexOf(airport))}
                                  onMouseLeave={() => setActiveToSuggestion(-1)}
                                  className="w-full px-3 py-2 text-left hover:bg-accent hover:text-accent-foreground text-sm"
                                  onMouseDown={(e) => {
                                    e.preventDefault()
                                    selectAirport(airport.code, "to")
                                  }}
                                >
                                  <div className="font-medium">{airport.code} - {airport.city}</div>
                                  <div className="text-xs text-muted-foreground">{airport.name}</div>
                                </button>
                              ))
                            ) : field.value ? (
                              <div role="status" className="p-4 text-center text-sm text-muted-foreground">
                                No airports found.
                              </div>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Departure Date */}
              <FormField
                control={form.control}
                name="departure"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-sm font-medium">Departure</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Calendar className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                        <Input
                          {...field}
                          type="date"
                          id="departure-date"
                          min={getTomorrowDate()}
                          className="pl-10"
                          aria-label="Departure Date"
                        />
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Return Date - Only show for roundtrip */}
              {form.watch("tripType") === "roundtrip" && (
                <FormField
                  control={form.control}
                  name="return"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-sm font-medium">Return</FormLabel>
                      <FormControl>
                        <div className="relative">
                          <Calendar className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                          <Input
                            {...field}
                            type="date"
                            id="return-date"
                            min={form.watch("departure") || getTomorrowDate()}
                            className="pl-10"
                            aria-label="Return Date"
                          />
                        </div>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {/* Passengers */}
              <FormField
                control={form.control}
                name="passengers"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-sm font-medium">Passengers</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger aria-label="Passengers">
                          <Users className="h-4 w-4 mr-2" />
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="1">1 Passenger</SelectItem>
                        <SelectItem value="2">2 Passengers</SelectItem>
                        <SelectItem value="3">3 Passengers</SelectItem>
                        <SelectItem value="4">4 Passengers</SelectItem>
                        <SelectItem value="5">5 Passengers</SelectItem>
                        <SelectItem value="6">6 Passengers</SelectItem>
                        <SelectItem value="7">7 Passengers</SelectItem>
                        <SelectItem value="8">8 Passengers</SelectItem>
                        <SelectItem value="9">9 Passengers</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {/* Search Button */}
              <Button 
                type="submit" 
                size="lg" 
                className="h-12 w-full sm:w-auto" 
                disabled={isLoading || form.formState.isSubmitting}
              >
                {isLoading ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-primary-foreground mr-2"></div>
                    Searching...
                  </>
                ) : form.formState.isSubmitting ? (
                  <>Checking airports...</>
                ) : (
                  <>
                    <Search className="h-4 w-4 mr-2" />
                    Search Flights
                  </>
                )}
              </Button>
            </div>

            {/* Class Selection */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <FormField
                control={form.control}
                name="class"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-sm font-medium">Cabin Class</FormLabel>
                    <Select onValueChange={field.onChange} defaultValue={field.value}>
                      <FormControl>
                        <SelectTrigger className="w-full sm:w-48" aria-label="Cabin class">
                          <Plane className="h-4 w-4 mr-2" />
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="economy">Economy</SelectItem>
                        <SelectItem value="premium_economy">Premium Economy</SelectItem>
                        <SelectItem value="business">Business</SelectItem>
                        <SelectItem value="first">First Class</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  )
}