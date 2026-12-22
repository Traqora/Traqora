const fs = require('fs');
const path = require('path');

const readDoc = (fileName) =>
  fs.readFileSync(path.join(__dirname, '..', fileName), 'utf8');

describe('V1 product scope documentation', () => {
  it('states measurable search and booking objectives and recovery targets', () => {
    const content = readDoc('V1_SERVICE_LEVEL_OBJECTIVES.md');

    expect(content).toContain('99.5% per calendar month');
    expect(content).toContain('within 2 seconds');
    expect(content).toContain('within 300 seconds');
    expect(content).toContain('RTO');
    expect(content).toContain('RPO');
    expect(content).toContain('within 1 business day');
  });

  it('covers the normal booking path and required failure scenarios', () => {
    const content = readDoc('V1_ACCEPTANCE_WALKTHROUGHS.md');

    for (const scenario of [
      'Successful search and booking',
      'Declined payment',
      'Supplier failure or timeout',
      'Cancellation',
      'Refund',
    ]) {
      expect(content).toContain(scenario);
    }
    expect(content).toContain('does not create a second booking');
    expect(content).toContain('never a false');
    expect(content).toContain('not shown as complete');
  });

  it('records the proposed market boundary and activation checks', () => {
    const content = readDoc('V1_LAUNCH_MARKETS.md');

    expect(content).toContain('United States and United Kingdom only');
    expect(content).toContain('LHR');
    expect(content).toContain('JFK');
    expect(content).toContain('Display currencies');
    expect(content).toContain('Legal and Privacy Owners');
  });

  it('documents payment validation, expiry, cancellation, and refund handling', () => {
    const content = readDoc('V1_PAYMENT_METHOD.md');

    expect(content).toContain('not an accepted');
    expect(content).toContain('15 minutes');
    expect(content).toContain('earlier than 24 hours before departure');
    expect(content).toContain('integer cents');
    expect(content).toContain('3-5 business days');
  });
});