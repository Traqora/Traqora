import { summarizeServicesHealth } from './health';

describe('core health with optional flight supplier', () => {
  it('keeps core readiness healthy when the optional supplier is unreachable', () => {
    expect(summarizeServicesHealth({
      database: { healthy: true },
      redis: { healthy: true },
      stellar: { healthy: true },
      flightSupplier: { status: 'unavailable', configured: true, authenticated: false },
    })).toEqual({ statusCode: 200, overall: 'operational' });
  });

  it('still fails readiness when a core dependency is unavailable', () => {
    expect(summarizeServicesHealth({
      database: { healthy: false },
      redis: { healthy: true },
      stellar: { healthy: true },
      flightSupplier: { status: 'healthy', configured: true, authenticated: true },
    })).toEqual({ statusCode: 503, overall: 'degraded' });
  });
});