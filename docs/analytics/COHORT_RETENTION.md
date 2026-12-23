# Cohort Retention Reproducibility

**Owner:** Analytics Platform Team  
**Query Version:** `2.0.0` (`COHORT_QUERY_VERSION`)

## Semantics

- **Cohort assignment (`first_joined_period_utc`):** Each subject is assigned to the UTC calendar month (`YYYY-MM`) or UTC calendar quarter (`YYYY-Q#`) of `joinedAt`.
- **Return events (`activity_event_at_period_offset_utc`):** Events are attributed to non-negative period offsets (`offset >= 0`) relative to the subject's assigned cohort in UTC. Events occurring prior to the join period are excluded.
- **Data cutoff (`dataCutoff`):** Every report records an explicit ISO-8601 UTC cutoff timestamp. Only subjects with `joinedAt <= dataCutoff` and events with `date <= dataCutoff` are included, making historical reports reproducible.
- **Export provenance:** Every row in `exportRows` carries `queryVersion` and `dataCutoff`.
