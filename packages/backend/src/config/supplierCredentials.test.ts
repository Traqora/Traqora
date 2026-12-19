import { getConfig } from './index';
import { formatConfigIssues } from './configValidation';
import { configSchema } from './schema';

describe('Amadeus startup credential validation (#1040)', () => {
  const baseline = getConfig();

  it('allows the optional supplier to be completely unconfigured', () => {
    const result = configSchema.safeParse({
      ...baseline,
      clientId: undefined,
      clientSecret: undefined,
    });
    expect(result.success).toBe(true);
  });

  it('rejects a partial credential pair and names only the missing variable', () => {
    const sentinel = 'not-a-real-secret-value';
    const result = configSchema.safeParse({
      ...baseline,
      clientId: sentinel,
      clientSecret: undefined,
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      const message = formatConfigIssues(result.error.issues);
      expect(message).toContain('AMADEUS_CLIENT_SECRET');
      expect(message).not.toContain(sentinel);
    }
  });

  it('accepts a complete credential pair', () => {
    expect(configSchema.safeParse({
      ...baseline,
      clientId: 'sandbox-id',
      clientSecret: 'sandbox-secret',
    }).success).toBe(true);
  });

  it('rejects a plaintext supplier endpoint', () => {
    const result = configSchema.safeParse({
      ...baseline,
      baseUrl: 'http://supplier.example',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatConfigIssues(result.error.issues)).toContain('AMADEUS_BASE_URL');
    }
  });

  it('returns a validation failure for malformed supplier endpoints', () => {
    expect(configSchema.safeParse({
      ...baseline,
      baseUrl: 'not-a-url-with-secret',
    }).success).toBe(false);
  });
});