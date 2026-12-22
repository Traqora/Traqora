export type MigrationStage = 'expand' | 'migrate' | 'contract';

export type MigrationOperationType =
  | 'add_nullable_column'
  | 'add_column_with_default'
  | 'add_not_null_column_without_default'
  | 'backfill_column'
  | 'add_index_concurrently'
  | 'drop_column'
  | 'rename_column_in_place';

export interface MigrationOperation {
  type: MigrationOperationType;
  table: string;
  column: string;
}

export interface AppVersionRequirement {
  version: string;
  requiredColumns: string[];
  writtenColumns: string[];
}

export interface CompatibilityViolation {
  operation: MigrationOperationType;
  target: string;
  reason: string;
}

export interface RollForwardCheckResult {
  stage: MigrationStage;
  compatible: boolean;
  violations: CompatibilityViolation[];
}

const VALID_STAGES = new Set<MigrationStage>(['expand', 'migrate', 'contract']);

export function verifyRollForwardCompatibility(params: {
  stage: MigrationStage;
  operations: MigrationOperation[];
  activeAppVersions: AppVersionRequirement[];
}): RollForwardCheckResult {
  const { stage, operations, activeAppVersions } = params;
  if (!VALID_STAGES.has(stage)) {
    throw new Error(`Unsupported migration stage: ${stage}`);
  }

  const violations: CompatibilityViolation[] = [];

  for (const op of operations) {
    const target = `${op.table}.${op.column}`;

    if (op.type === 'rename_column_in_place') {
      violations.push({
        operation: op.type,
        target,
        reason: 'In-place column renames break running app versions; use expand-and-contract instead',
      });
      continue;
    }

    if (op.type === 'add_not_null_column_without_default') {
      violations.push({
        operation: op.type,
        target,
        reason:
          'Adding a NOT NULL column without a default breaks inserts from older active app versions',
      });
      continue;
    }

    if (op.type === 'drop_column') {
      if (stage !== 'contract') {
        violations.push({
          operation: op.type,
          target,
          reason: `Dropping column "${target}" is only allowed during the "contract" stage (current stage: "${stage}")`,
        });
        continue;
      }

      const dependentVersions = activeAppVersions
        .filter(
          (app) =>
            app.requiredColumns.includes(target) ||
            app.writtenColumns.includes(target),
        )
        .map((app) => app.version);

      if (dependentVersions.length > 0) {
        violations.push({
          operation: op.type,
          target,
          reason: `Cannot drop "${target}" while active app version(s) [${dependentVersions.join(', ')}] still reference it`,
        });
      }
    }
  }

  return {
    stage,
    compatible: violations.length === 0,
    violations,
  };
}
