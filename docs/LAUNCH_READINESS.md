# V1 Launch Readiness Sign-off

This record collects accountable sign-off across the five V1 release areas. It
confirms that the documented V1 outcome is implemented without expanding scope,
that the relevant automated checks are green, and that security, privacy and
accessibility requirements for the touched surfaces are preserved. It does not
restate the detailed evidence; it points to the record where each area keeps
that evidence.

A release may proceed only when every row below is signed and the release
verification decision is GO. A NO-GO in any area stops the release, and the
blocker is recorded in the area's source document before sign-off is requested.

## Scope statement

V1 is the scope recorded in the release change record and the linked V1 change
sets. A sign-off confirms that scope is complete and that no additional feature
or service has been added to the release. If a reviewer identifies new scope,
the Release Manager either removes it from the release or obtains a new scope
decision before asking for sign-off again.

## Release exit criteria

Each exit criterion has one accountable owner. A release remains NO-GO while
any required evidence is missing, any blocking finding is unresolved, or any
owner has recorded NO-GO.

| Area | Accountable owner | Verifiable exit criteria | Evidence |
| --- | --- | --- | --- |
| Product | Product Owner | V1 scope and supported markets are approved; each included flow has an acceptance outcome; no unapproved capability is included. | Release change record, [launch markets](./operations/V1_LAUNCH_MARKETS.md), [acceptance walkthroughs](./operations/V1_ACCEPTANCE_WALKTHROUGHS.md), and [booking data authority](./architecture/BOOKING_DATA_SOURCE_OF_TRUTH.md). |
| Security and privacy | Security Owner | No unresolved blocking security/privacy finding; accepted residual risks have an owner and due date; sensitive traveler data stays off-chain and is absent from metrics/logs. Accessibility is signed off for touched UI, or explicitly marked not applicable when no UI changed. | [V1 Security and Privacy Release Review](./security/V1_RELEASE_REVIEW.md), privacy review, and accessibility review record. |
| Operations | Platform Owner | Production configuration and health checks pass; dashboards and alerts receive data; on-call and support escalation are staffed; smoke walkthroughs have recorded results. | [V1 Operator Deployment Runbook](./operations/V1_DEPLOYMENT_RUNBOOK.md), [smoke checklist](./operations/smoke-checklist.md), and monitoring dashboard links. |
| Data migration | Backend Owner | Current schema version and target version are recorded; migrations apply in order; post-migration integrity checks pass; backup/restore point and any irreversible or forward-only migration are explicitly recorded. | Migration log, schema-version query result, integrity-check result, and backup identifier in the release change record. |
| Rollback readiness | Release Manager with Backend, Client, Platform, and Contracts Owners | Previous known-good artifacts are available; rollback sequence and migration compatibility are documented; a rollback drill or approved recovery rehearsal has recorded results; restored-version smoke checks pass. Contract rollback follows its timelock procedure. | Drill/rehearsal record, artifact identifiers, [deployment runbook rollback steps](./operations/V1_DEPLOYMENT_RUNBOOK.md), and incident/change record. |

These gates are evidence requirements, not additional product features. A
failed migration integrity check, unavailable rollback artifact, unresolved
security blocker, or failed smoke step is an explicit NO-GO. Do not mark an
unperformed check as passed based on documentation or test-suite results alone.

## Sign-off matrix

| Area | Accountable role | What is being signed | Evidence | Decision | Signature and date |
| --- | --- | --- | --- | --- | --- |
| Product | Product owner | Documented V1 outcome delivered, no scope expansion | Release change record and PR list | GO / NO-GO | |
| Security | Security Owner | Security and privacy review complete, blockers resolved or accepted | [V1 Security and Privacy Release Review](./security/V1_RELEASE_REVIEW.md) | GO / NO-GO | |
| Operations | Platform Owner | Deployment, configuration, monitoring and rollback ready | [V1 Operator Deployment Runbook](./operations/V1_DEPLOYMENT_RUNBOOK.md), [Production Deployment Checklist](./DEPLOYMENT_CHECKLIST.md) | GO / NO-GO | |
| Support | Support Owner | Operator notice, booking lookup and escalation path ready | [Post-Launch Monitoring and Review Cadence](./operations/POST_LAUNCH_REVIEW.md), [Operations Runbooks](./operations/RUNBOOKS.md) | GO / NO-GO | |
| Release verification | Release Manager and QA Owner | CI checks green, focused suites pass, smoke and rollback verified | [CI workspace checks test](../packages/backend/tests/security/ciWorkspaceChecks.test.ts), [Smoke checklist](./operations/smoke-checklist.md), [V1 Operator Deployment Runbook](./operations/V1_DEPLOYMENT_RUNBOOK.md) | GO / NO-GO | |

## Required checks before asking for sign-off

- [ ] The release branch is based on the latest `upstream/main`.
- [ ] The change record lists every PR in the release and no out-of-scope work.
- [ ] CI is green for lint, typecheck, unit tests and build in both the backend
      and client workspaces. The check contract is locked by
      `packages/backend/tests/security/ciWorkspaceChecks.test.ts`.
- [ ] Focused suites pass for every touched area, and any remaining broader
      test failures are triaged with named owners in the release verification
      record.
- [ ] Security and privacy findings are closed or explicitly accepted with an
      owner and a target date in the [security review](./security/V1_RELEASE_REVIEW.md).
- [ ] The deployment runbook, smoke checklist and rollback drill have been
      walked through, with results recorded.
- [ ] User-facing or operational documentation is updated for every behaviour
      change in the release.
- [ ] Accessibility requirements are confirmed for any touched UI surface. A
      release with no UI changes records that explicitly.

## Failure paths

A missing signature is a NO-GO, not a blank to be filled in at deploy time. A
sign-off older than the release commit must be renewed by the same role. If a
reviewer changes a decision after sign-off, the Release Manager reopens this
record, records the reason in the relevant evidence document and recollects the
affected signatures.

The security review documents its own blockers and conditions to flip from
NO-GO to GO. This matrix does not override that decision; it records that the
Security Owner has read it and accepted the outcome.

## Sign-off

Release identifier: ____________________  Release commit: ____________________

Release Manager: ____________________  Date: ____________

Final decision: GO / NO-GO  Reason if NO-GO: ______________________________

Once signed, attach this record to the release PR and link it from the post
launch review described in the
[post-launch cadence](./operations/POST_LAUNCH_REVIEW.md).
