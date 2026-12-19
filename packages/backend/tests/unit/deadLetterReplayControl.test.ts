import test from 'node:test';
import assert from 'node:assert/strict';
import { DeadLetterReplayController } from '../../src/services/deadLetterReplayControl.ts';

test('allows authorized operators to inspect and idempotently replay eligible jobs with audit trail', async () => {
  const controller = new DeadLetterReplayController();
  const sre = { id: 'op-1', role: 'sre_operator' as const };

  controller.enqueueFailedJob({
    id: 'dlq-1',
    jobType: 'settlement.dispatch',
    payload: { bookingId: 'bk-100' },
    error: 'horizon timeout',
    failedAt: '2026-04-01T00:00:00.000Z',
    eligibleForReplay: true,
  });

  const eligible = controller.inspectJobs(sre, { eligibleOnly: true });
  assert.equal(eligible.length, 1);

  let executions = 0;
  const first = await controller.replayJob(sre, 'dlq-1', 'idem-001', async () => {
    executions += 1;
  });
  const duplicate = await controller.replayJob(sre, 'dlq-1', 'idem-001', async () => {
    executions += 1;
  });

  assert.equal(executions, 1);
  assert.equal(first.deduplicated, false);
  assert.equal(first.entry.outcome, 'succeeded');
  assert.equal(duplicate.deduplicated, true);
  assert.equal(duplicate.entry.replayId, first.entry.replayId);
  assert.equal(controller.getReplayHistory(sre, 'dlq-1').length, 1);
});

test('enforces operator authorization, eligibility, and failed-replay audit logging', async () => {
  const controller = new DeadLetterReplayController();
  const viewer = { id: 'u-1', role: 'viewer' as const };
  const admin = { id: 'adm-1', role: 'ops_admin' as const };

  controller.enqueueFailedJob({
    id: 'dlq-ineligible',
    jobType: 'email.send',
    payload: {},
    error: 'permanent invalid address',
    failedAt: '2026-04-01T00:00:00.000Z',
    eligibleForReplay: false,
  });

  assert.throws(() => controller.inspectJobs(viewer), /Unauthorized/);
  await assert.rejects(
    () => controller.replayJob(viewer, 'dlq-ineligible', 'k1', () => {}),
    /Unauthorized/,
  );
  await assert.rejects(
    () => controller.replayJob(admin, 'dlq-ineligible', 'k2', () => {}),
    /not eligible for replay/,
  );

  controller.enqueueFailedJob({
    id: 'dlq-fail',
    jobType: 'webhook.deliver',
    payload: {},
    error: '502 bad gateway',
    failedAt: '2026-04-01T00:00:00.000Z',
    eligibleForReplay: true,
  });

  const failedReplay = await controller.replayJob(admin, 'dlq-fail', 'k3', () => {
    throw new Error('downstream still unavailable');
  });
  assert.equal(failedReplay.entry.outcome, 'failed');
  assert.equal(failedReplay.entry.error, 'downstream still unavailable');
  assert.equal(controller.getReplayHistory(admin, 'dlq-fail').length, 1);
});
