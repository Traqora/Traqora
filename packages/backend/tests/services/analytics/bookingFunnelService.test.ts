import fs from 'fs';
import path from 'path';
import type { BookingStatus } from '../../../src/db/entities/Booking';
import {
  buildFunnelReport,
  DEFAULT_FUNNEL_WINDOW_DAYS,
  FunnelWindowError,
  MAX_FUNNEL_WINDOW_DAYS,
  PAID_BOOKING_STATUSES,
  resolveFunnelWindow,
} from '../../../src/services/analytics/bookingFunnelService';

const DAY_MS = 24 * 60 * 60 * 1000;
const window = { from: new Date('2026-09-01T00:00:00Z'), to: new Date('2026-09-08T00:00:00Z') };

describe('buildFunnelReport', () => {
  it('computes stage conversion, drop-off and overall conversion', () => {
    const report = buildFunnelReport({ searches: 1000, bookings: 200, payments: 150 }, window);

    expect(report.window).toEqual({ from: '2026-09-01T00:00:00.000Z', to: '2026-09-08T00:00:00.000Z' });
    expect(report.stages).toEqual([
      { key: 'search', count: 1000, conversionFromPrevious: 100, dropOffFromPrevious: 0 },
      { key: 'book', count: 200, conversionFromPrevious: 20, dropOffFromPrevious: 80 },
      { key: 'pay', count: 150, conversionFromPrevious: 75, dropOffFromPrevious: 25 },
    ]);
    expect(report.overallConversionRate).toBe(15);
  });

  it('rounds rates to one decimal place', () => {
    const report = buildFunnelReport({ searches: 3, bookings: 1, payments: 1 }, window);
    expect(report.stages[1].conversionFromPrevious).toBe(33.3);
    expect(report.stages[1].dropOffFromPrevious).toBe(66.7);
    expect(report.overallConversionRate).toBe(33.3);
  });

  it('returns null rates instead of dividing by zero for an empty window', () => {
    const report = buildFunnelReport({ searches: 0, bookings: 0, payments: 0 }, window);
    expect(report.stages[1]).toEqual({ key: 'book', count: 0, conversionFromPrevious: null, dropOffFromPrevious: null });
    expect(report.stages[2].conversionFromPrevious).toBeNull();
    expect(report.overallConversionRate).toBeNull();
  });

  it('rejects negative or non-integer counts', () => {
    expect(() => buildFunnelReport({ searches: -1, bookings: 0, payments: 0 }, window)).toThrow(
      'Funnel count "searches" must be a non-negative integer',
    );
    expect(() => buildFunnelReport({ searches: 1, bookings: 0.5, payments: 0 }, window)).toThrow(/bookings/);
  });
});

describe('resolveFunnelWindow', () => {
  const now = new Date('2026-09-25T12:00:00Z');

  it('defaults to the trailing 30 days ending now', () => {
    const resolved = resolveFunnelWindow(undefined, undefined, now);
    expect(resolved.to).toEqual(now);
    expect(now.getTime() - resolved.from.getTime()).toBe(DEFAULT_FUNNEL_WINDOW_DAYS * DAY_MS);
  });

  it('accepts an explicit window', () => {
    expect(resolveFunnelWindow(window.from, window.to, now)).toEqual(window);
  });

  it('rejects from >= to', () => {
    expect(() => resolveFunnelWindow(window.to, window.from, now)).toThrow(FunnelWindowError);
    expect(() => resolveFunnelWindow(window.from, window.from, now)).toThrow('from must be before to');
  });

  it('rejects invalid dates', () => {
    expect(() => resolveFunnelWindow(new Date('nope'), window.to, now)).toThrow('from and to must be valid dates');
  });

  it('rejects windows longer than the maximum', () => {
    const from = new Date(window.to.getTime() - (MAX_FUNNEL_WINDOW_DAYS + 1) * DAY_MS);
    expect(() => resolveFunnelWindow(from, window.to, now)).toThrow(/may not exceed/);
  });
});

describe('PAID_BOOKING_STATUSES', () => {
  it('excludes statuses reached before or without successful payment', () => {
    for (const status of ['created', 'awaiting_payment', 'payment_processing', 'failed']) {
      expect(PAID_BOOKING_STATUSES).not.toContain(status);
    }
  });
});

describe('canonical funnel metric definitions (docs/BOOKING_FUNNEL.md)', () => {
  // A Record over BookingStatus, so adding a status without deciding how the funnel counts it
  // fails to compile.
  const COUNTED_AS_PAID: Record<BookingStatus, boolean> = {
    created: false,
    awaiting_payment: false,
    payment_processing: false,
    failed: false,
    cancelled: false,
    CANCELED: false,
    paid: true,
    onchain_pending: true,
    onchain_submitted: true,
    confirmed: true,
    refunded: true,
    refund_rejected: true,
  };

  const docPath = path.join(__dirname, '../../../docs/BOOKING_FUNNEL.md');

  function documentedStatusTable(): Map<string, boolean> {
    const doc = fs.readFileSync(docPath, 'utf8');
    const match = doc.match(/<!-- funnel-status-table:start -->([\s\S]*?)<!-- funnel-status-table:end -->/);
    if (!match) throw new Error('funnel status table markers are missing from BOOKING_FUNNEL.md');

    const table = new Map<string, boolean>();
    for (const line of match[1].split('\n')) {
      const row = line.match(/^\|\s*`([^`]+)`\s*\|\s*(Yes|No)\s*\|/);
      if (row) table.set(row[1], row[2] === 'Yes');
    }
    return table;
  }

  it('counts exactly the statuses classified as paid', () => {
    const expectedPaid = Object.entries(COUNTED_AS_PAID)
      .filter(([, paid]) => paid)
      .map(([status]) => status)
      .sort();
    expect([...PAID_BOOKING_STATUSES].sort()).toEqual(expectedPaid);
  });

  it('counts cancelled bookings as booked but not paid', () => {
    expect(PAID_BOOKING_STATUSES).not.toContain('cancelled');
    expect(PAID_BOOKING_STATUSES).not.toContain('CANCELED');
  });

  it('keeps refunded bookings in the pay stage because payment succeeded first', () => {
    expect(PAID_BOOKING_STATUSES).toEqual(expect.arrayContaining(['refunded', 'refund_rejected']));
  });

  it('documents every booking status exactly as the service counts it', () => {
    const documented = documentedStatusTable();
    expect([...documented.keys()].sort()).toEqual(Object.keys(COUNTED_AS_PAID).sort());
    for (const [status, paid] of Object.entries(COUNTED_AS_PAID)) {
      expect({ status, paid: documented.get(status) }).toEqual({ status, paid });
    }
  });

  it('documents the definition fields of every funnel metric', () => {
    const doc = fs.readFileSync(docPath, 'utf8');
    for (const heading of ['Events included', 'Numerator', 'Denominator', 'Cancellation treatment']) {
      expect(doc).toContain(heading);
    }
    for (const field of [
      'stages[search].count',
      'stages[book].count',
      'stages[pay].count',
      'stages[book].conversionFromPrevious',
      'stages[pay].conversionFromPrevious',
      'stages[*].dropOffFromPrevious',
      'overallConversionRate',
    ]) {
      expect(doc).toContain(`\`${field}\``);
    }
  });

  it('matches the documented book → pay denominator, with cancellations lowering the rate', () => {
    // 4 bookings in the window: 2 paid, 1 refunded after payment, 1 cancelled.
    const statuses: BookingStatus[] = ['paid', 'confirmed', 'refunded', 'cancelled'];
    const payments = statuses.filter((s) => PAID_BOOKING_STATUSES.includes(s)).length;
    const report = buildFunnelReport({ searches: 8, bookings: statuses.length, payments }, window);

    expect(report.stages[2]).toEqual({ key: 'pay', count: 3, conversionFromPrevious: 75, dropOffFromPrevious: 25 });
    expect(report.overallConversionRate).toBe(37.5);
  });
});
