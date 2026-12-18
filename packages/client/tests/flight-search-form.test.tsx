import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { apiClient } from '@/lib/api'
import { SearchForm } from '@/components/flight-search/search-form'

jest.mock('@/lib/api', () => ({
  apiClient: { searchAirports: jest.fn() },
}))

const searchAirports = apiClient.searchAirports as jest.Mock
const airportRecords = {
  JFK: { code: 'JFK', city: 'New York', name: 'John F. Kennedy International' },
  LAX: { code: 'LAX', city: 'Los Angeles', name: 'Los Angeles International' },
}

const enterRoute = (origin = 'JFK', destination = 'LAX') => {
  fireEvent.change(screen.getByLabelText('Origin Airport Code'), { target: { value: origin } })
  fireEvent.change(screen.getByLabelText('Destination Airport Code'), { target: { value: destination } })
  fireEvent.change(screen.getByLabelText('Departure Date'), { target: { value: '2027-02-20' } })
  fireEvent.change(screen.getByLabelText('Return Date'), { target: { value: '2027-02-27' } })
}

describe('SearchForm airport validation (#1068)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    searchAirports.mockImplementation(async (query: string) => ({
      success: true,
      data: airportRecords[query as keyof typeof airportRecords]
        ? [airportRecords[query as keyof typeof airportRecords]]
        : [],
    }))
  })

  it('submits a complete route after both airports resolve from the canonical registry', async () => {
    const onSearch = jest.fn()
    render(<SearchForm onSearch={onSearch} />)
    enterRoute()

    fireEvent.click(screen.getByRole('button', { name: /search flights/i }))

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith(expect.objectContaining({
      from: 'JFK',
      to: 'LAX',
      departure: '2027-02-20',
    })))
    expect(searchAirports).toHaveBeenCalledWith('JFK')
    expect(searchAirports).toHaveBeenCalledWith('LAX')
  })

  it('rejects a three-letter code that is not a known airport', async () => {
    const onSearch = jest.fn()
    render(<SearchForm onSearch={onSearch} />)
    enterRoute('ZZZ', 'LAX')

    fireEvent.click(screen.getByRole('button', { name: /search flights/i }))

    expect(await screen.findByText('Choose an origin from the airport suggestions')).toBeInTheDocument()
    expect(onSearch).not.toHaveBeenCalled()
  })

  it('submits the selected trip dates and a supported passenger count', async () => {
    const onSearch = jest.fn()
    render(<SearchForm onSearch={onSearch} />)
    enterRoute()

    fireEvent.click(screen.getByRole('button', { name: /search flights/i }))

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith(expect.objectContaining({
      tripType: 'roundtrip',
      departure: '2027-02-20',
      return: '2027-02-27',
      passengers: '1',
    })))
  })

  it('submits a one-way search without requiring a return date', async () => {
    const onSearch = jest.fn()
    render(<SearchForm onSearch={onSearch} />)
    enterRoute()
    fireEvent.click(screen.getByRole('button', { name: 'One Way' }))

    fireEvent.click(screen.getByRole('button', { name: /search flights/i }))

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith(expect.objectContaining({
      tripType: 'oneway',
      departure: '2027-02-20',
    })))
  })

  it.each([
    ['missing return date', { return: '' }, 'Return date is required for round trips'],
    ['return date before departure', { return: '2027-02-19' }, 'Return date must be after departure'],
    ['impossible departure date', { departure: '2027-02-30' }, 'Enter a valid date'],
  ])('does not submit with a %s', async (_label, values, error) => {
    const onSearch = jest.fn()
    render(<SearchForm onSearch={onSearch} initialValues={values} />)
    enterRoute()
    Object.entries(values).forEach(([name, value]) => {
      const label = name === 'return' ? 'Return Date' : 'Departure Date'
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    })

    fireEvent.click(screen.getByRole('button', { name: /search flights/i }))

    expect(await screen.findByText(error)).toBeInTheDocument()
    expect(onSearch).not.toHaveBeenCalled()
  })

  it.each(['0', '10', '-1'])('rejects an unsupported passenger count: %s', async (passengers) => {
    const onSearch = jest.fn()
    render(<SearchForm onSearch={onSearch} initialValues={{ passengers }} />)
    enterRoute()

    fireEvent.click(screen.getByRole('button', { name: /search flights/i }))

    expect(await screen.findByText('Choose between 1 and 9 passengers')).toBeInTheDocument()
    expect(onSearch).not.toHaveBeenCalled()
  })

  it.each([
    ['empty route', '', ''],
    ['same airport', 'JFK', 'JFK'],
  ])('does not submit an %s', async (_label, origin, destination) => {
    const onSearch = jest.fn()
    render(<SearchForm onSearch={onSearch} />)
    enterRoute(origin, destination)

    fireEvent.click(screen.getByRole('button', { name: /search flights/i }))

    await waitFor(() => expect(onSearch).not.toHaveBeenCalled())
    if (origin && destination) {
      expect(await screen.findByText('Choose a different destination airport')).toBeInTheDocument()
      expect(searchAirports).not.toHaveBeenCalled()
    }
  })
})