# V1 Search and Booking Service-Level Objectives (Draft)

**Status:** Proposed for Product and Platform approval. These targets are not
customer guarantees and do not change launch readiness. V1 production remains
subject to the [launch readiness decision](../LAUNCH_READINESS.md).

## Scope

These objectives cover the existing V1 traveler path: flight search, booking
creation and confirmation, and the support needed to resolve a booking that is
pending or failed. They do not add suppliers, payment rails, customer channels,
or booking features. Search inventory and successful booking confirmation
remain dependent on configured providers, payment services, and network
availability.

## Proposed targets

| Measure | Draft target | Measurement and boundary |
| --- | --- | --- |
| Search and booking API availability | At least 99.5% per calendar month | Valid traveler requests completed within the configured request timeout without service or dependency failure. Count timeouts, service 5xx responses, service-generated throttling, and dependency failures that prevent a valid search or booking as unavailable. Exclude caller validation and authentication errors. |
| Search latency | At least 95% of measured searches complete within 2 seconds | Existing `search` objective in [Monitoring and Observability](../monitoring.md), measured across the full search operation, including cache hits. |
| Booking confirmation latency | At least 95% of measured bookings reach a terminal confirmed or failed outcome within 300 seconds | Existing `booking` objective; measured through confirmation polling or exhausted retries. A terminal failure is timely processing, not a successful booking. |
| Recovery time objective (RTO) | Restore valid search and booking service within 4 hours of a declared production incident | Proposed target. Stop the clock only after the recovery smoke check passes; record the incident declaration, restored time, and check result. |
| Recovery point objective (RPO) | No more than 15 minutes of critical production data loss | Matches the existing target in [Incident Response](./INCIDENT_RESPONSE.md). Verify recovery using the documented restore and reconciliation procedures. |
| Support first response | Acknowledge a traveler booking or payment case within 1 business day during the deployment's published support window | First human acknowledgement, not resolution. Escalate unresolved payment/provider incidents to L2 the same business day; suspected security or ledger faults follow the incident severity process. |

The existing SLO instrumentation classifies failed operations and operations
over their latency target as bad events and uses a 5% error budget. The proposed
99.5% availability objective is a separate monthly API-availability measure;
it must not be reported as measured until endpoint probes or an equivalent
availability SLI are in place. Do not infer availability from the current
latency histogram alone.

## Review and escalation

Platform and Backend Owners review availability, latency, error budget, and
recovery results daily during the first launch week, then weekly. Support
reviews response-time compliance on the same cadence. Any missed target is
recorded with the affected interval, customer impact, accountable owner, and
corrective action; active incidents follow the existing
[incident response process](./INCIDENT_RESPONSE.md). Product and Platform
Owners must approve these draft targets and confirm the availability
measurement before they are described publicly.

## Privacy and accessibility

Use aggregate service metrics and incident records. Do not add traveler names,
email addresses, wallet addresses, booking references, or payment credentials as
metric labels. Support acknowledgement and recovery status must be available
as text and not conveyed by colour alone. This documentation change adds no UI
surface or customer contact channel.