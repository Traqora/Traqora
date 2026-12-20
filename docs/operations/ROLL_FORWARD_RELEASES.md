# Backward-Compatible Database Roll-Forward Releases

**Owner:** Platform & Database Engineering Team  
**Implementation:** `packages/backend/src/services/rollForwardCompatibility.ts`

## Expand-and-Contract Stages

Every database migration is verified against all currently running application versions (`N-1` and `N`) using `verifyRollForwardCompatibility`:

1. **`expand`**: Only additive operations (`add_nullable_column`, `add_column_with_default`, `add_index_concurrently`) are permitted. `add_not_null_column_without_default`, `rename_column_in_place`, and `drop_column` are blocked.
2. **`migrate`**: Backfill and dual-write while older instances finish draining; destructive drops remain blocked.
3. **`contract`**: `drop_column` is permitted only once no active application version lists the column in `requiredColumns` or `writtenColumns`.
