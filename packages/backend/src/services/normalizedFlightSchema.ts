import { z } from 'zod';

const calendarDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
});

export const normalizedFlightSchema = z.object({
  id: z.string().trim().min(1).max(256),
  from: z.string().regex(/^[A-Z]{3}$/),
  to: z.string().regex(/^[A-Z]{3}$/),
  date: calendarDateSchema,
  departure_time: z.string().datetime({ offset: true }),
  airline: z.string().trim().min(1).max(8),
  stops: z.number().int().nonnegative(),
  duration: z.number().int().positive(),
  price: z.number().finite().nonnegative(),
  rating: z.number().finite(),
  available_seats: z.number().int().nonnegative(),
  class: z.enum(['economy', 'premium_economy', 'business', 'first']),
}).passthrough();