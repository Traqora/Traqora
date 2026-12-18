import { expect, test, type Page } from "@playwright/test"

const flight = {
  id: "layout-test-flight",
  from: "JFK",
  to: "LAX",
  date: "2027-02-20",
  departure_time: "2027-02-20T15:00:00.000Z",
  arrival_time: "2027-02-20T20:00:00.000Z",
  airline: "AA",
  airline_name: "American Airlines",
  stops: 0,
  duration: 300,
  price: 250,
  rating: 4.7,
  available_seats: 4,
  class: "economy",
}

const flightResponse = {
  data: [flight],
  pagination: { next_cursor: null, has_more: false, page_size: 20 },
}

async function mockAirports(page: Page) {
  await page.route("**/api/flights/airports**", (route) =>
    route.fulfill({ json: { success: true, data: [] } }),
  )
}

for (const viewport of [
  { name: "mobile", width: 375, height: 812 },
  { name: "desktop", width: 1440, height: 900 },
]) {
  test(`search results fit the ${viewport.name} viewport`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await mockAirports(page)
    await page.route("**/api/flights/search?**", (route) => route.fulfill({ json: flightResponse }))

    await page.goto("/search?tripType=oneway&from=JFK&to=LAX&departure=2027-02-20&passengers=2&class=economy")

    await expect(page.getByRole("link", { name: /Book flight/ })).toBeVisible()
    await expect(page.getByRole("button", { name: /Sort results/ })).toBeVisible()
    const dimensions = await page.evaluate(() => ({
      pageWidth: document.documentElement.clientWidth,
      contentWidth: document.documentElement.scrollWidth,
    }))
    expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.pageWidth)
  })
}

test("round-trip search sends both dates and renders both legs", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockAirports(page)
  let requestBody: Record<string, unknown> | undefined
  await page.route("**/api/v1/flights/search/round-trip", async (route) => {
    requestBody = route.request().postDataJSON()
    await route.fulfill({ json: { outbound: flightResponse, inbound: flightResponse } })
  })

  await page.goto("/search?tripType=roundtrip&from=JFK&to=LAX&departure=2027-02-20&return=2027-02-27&passengers=2&class=economy")

  await expect(page.getByRole("heading", { name: "Outbound flights: JFK to LAX" })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Return flights: LAX to JFK" })).toBeVisible()
  await expect.poll(() => requestBody).toMatchObject({ date: "2027-02-20", returnDate: "2027-02-27", passengers: 2 })
})