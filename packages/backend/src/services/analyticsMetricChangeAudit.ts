export interface MetricDefinition {
  name: string;
  owner: string;
  formula: string;
  aggregation: 'sum' | 'avg' | 'count' | 'ratio' | 'percentile';
  unit: string;
  filterExpression?: string;
}

export interface MetricComparisonReport {
  baselineValue: number;
  candidateValue: number;
  sampleSize: number;
  generatedAt: string;
  maxAllowedDeltaPercent?: number;
}

export interface MetricChangeApproval {
  approvedBy: string;
  approvedAt: string;
  ticketId: string;
}

export interface MetricChangeAuditRequest {
  baseline: MetricDefinition;
  candidate: MetricDefinition;
  approval?: MetricChangeApproval;
  comparisonReport?: MetricComparisonReport;
}

export interface MetricChangeAuditResult {
  allowed: boolean;
  diffFields: string[];
  reasons: string[];
  comparisonSummary: {
    deltaPercent: number;
    exceedsThreshold: boolean;
  } | null;
}

const AUDITED_FIELDS: Array<keyof MetricDefinition> = [
  'formula',
  'aggregation',
  'unit',
  'filterExpression',
];

export function auditMetricDefinitionChange(
  request: MetricChangeAuditRequest,
): MetricChangeAuditResult {
  const { baseline, candidate, approval, comparisonReport } = request;
  if (!baseline?.name || !candidate?.name || baseline.name !== candidate.name) {
    throw new Error('Baseline and candidate definitions must reference the same metric name');
  }

  const diffFields = AUDITED_FIELDS.filter(
    (field) => (baseline[field] ?? '') !== (candidate[field] ?? ''),
  );

  if (diffFields.length === 0) {
    return {
      allowed: true,
      diffFields: [],
      reasons: [],
      comparisonSummary: null,
    };
  }

  const reasons: string[] = [];

  if (!approval) {
    reasons.push('Documented owner approval is required for metric definition changes');
  } else {
    if (approval.approvedBy !== baseline.owner) {
      reasons.push(
        `Approval must be granted by metric owner "${baseline.owner}" (received "${approval.approvedBy}")`,
      );
    }
    if (!approval.ticketId || !approval.ticketId.trim()) {
      reasons.push('Approval must reference a non-empty tracking ticketId');
    }
    if (Number.isNaN(Date.parse(approval.approvedAt))) {
      reasons.push('Approval approvedAt must be a valid ISO-8601 timestamp');
    }
  }

  let comparisonSummary: MetricChangeAuditResult['comparisonSummary'] = null;
  if (!comparisonReport) {
    reasons.push('A comparison report against baseline data is required before release');
  } else {
    const { baselineValue, candidateValue, sampleSize, generatedAt } = comparisonReport;
    if (!Number.isInteger(sampleSize) || sampleSize <= 0) {
      reasons.push('Comparison report sampleSize must be a positive integer');
    }
    if (!Number.isFinite(baselineValue) || !Number.isFinite(candidateValue)) {
      reasons.push('Comparison report values must be finite numbers');
    }
    if (Number.isNaN(Date.parse(generatedAt))) {
      reasons.push('Comparison report generatedAt must be a valid ISO-8601 timestamp');
    }

    if (Number.isFinite(baselineValue) && Number.isFinite(candidateValue)) {
      const denominator = baselineValue === 0 ? 1 : Math.abs(baselineValue);
      const deltaPercent = Number(
        (((candidateValue - baselineValue) / denominator) * 100).toFixed(2),
      );
      const threshold = comparisonReport.maxAllowedDeltaPercent ?? 100;
      const exceedsThreshold = Math.abs(deltaPercent) > threshold;
      comparisonSummary = { deltaPercent, exceedsThreshold };
      if (exceedsThreshold) {
        reasons.push(
          `Metric variance (${deltaPercent}%) exceeds allowed threshold (±${threshold}%)`,
        );
      }
    }
  }

  return {
    allowed: reasons.length === 0,
    diffFields,
    reasons,
    comparisonSummary,
  };
}
