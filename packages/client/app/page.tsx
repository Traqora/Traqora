"use client"

import { SearchForm, type SearchFormData } from "@/components/flight-search/search-form"
import { useRouter } from "next/navigation"
import { HomeNav } from "@/components/home-nav"

export default function HomePage() {
  const router = useRouter()
  const handleSearch = (searchData: SearchFormData) => {
    const params = new URLSearchParams()
    params.set("tripType", searchData.tripType)
    params.set("from", searchData.from)
    params.set("to", searchData.to)
    params.set("departure", searchData.departure)
    params.set("passengers", searchData.passengers)
    params.set("class", searchData.class)
    if (searchData.tripType === "roundtrip" && searchData.return) {
      params.set("return", searchData.return)
    }
    router.push(`/search?${params.toString()}`)
  }

  return (
    <div className="min-h-screen bg-background">
      <HomeNav />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-10">
        <h1 className="text-3xl font-semibold">Search flights</h1>
        <SearchForm onSearch={handleSearch} />
      </main>
    </div>
  )
}
