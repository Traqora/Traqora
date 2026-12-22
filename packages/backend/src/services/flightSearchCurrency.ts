import { CurrencyService } from './currencyService';
import { EnrichedFlight, FlightSearchResponse } from '../types/flight';

/**
 * Rewrites a USD-denominated search response into `targetCurrency`.
 *
 * Shared by the synchronous search routes and the async search jobs so both
 * return identically shaped payloads. Flights whose conversion fails keep
 * their original USD pricing.
 */
export const convertFlightSearchResultCurrency = async (
  result: FlightSearchResponse,
  targetCurrency: string,
): Promise<FlightSearchResponse> => {
  const currency = CurrencyService.assertSupportedCurrency(targetCurrency);
  if (currency === 'USD') {
    return result;
  }

  const currencyService = CurrencyService.getInstance();
  const convertedData = await Promise.all(
    result.data.map(async (flight): Promise<EnrichedFlight> => {
      const usdPrice = flight.pricing.usd;
      const xlmPrice = flight.pricing.xlm;
      try {
        const conversion = await currencyService.convert(usdPrice, 'USD', currency);
        return {
          ...flight,
          price: conversion.total,
          pricing: {
            ...flight.pricing,
            [currency.toLowerCase()]: conversion.total,
            usd: usdPrice,
            xlm: xlmPrice,
          },
          currency,
        };
      } catch {
        return flight;
      }
    }),
  );

  return { ...result, data: convertedData };
};
