# Local Reset and Recovery

These commands are for a developer's local Compose project only. Never run
destructive reset commands against staging or production. Confirm the current
Compose project and `DATABASE_URL` target before changing state.

## Inspect and restart

```bash
docker compose ps
docker compose logs --tail=100 db redis stellar backend
docker compose restart db redis stellar
```

After dependencies report healthy, restart the backend:

```bash
docker compose restart backend
```

For an interrupted `up`, resume the minimum backend dependencies first, then the
application:

```bash
docker compose up -d db redis stellar
docker compose ps
docker compose up -d backend
```

## Migration recovery

1. Read the backend log and identify the migration that failed before retrying.
2. Check `docker compose ps` and confirm PostgreSQL is healthy and has free disk.
3. If the migration did not complete, correct the local cause, then retry with
   `npm run migration:run --workspace=packages/backend`.
4. Use `npm run migration:revert --workspace=packages/backend` only when the
   migration was recorded as applied and its down migration is understood.
5. Do not manually edit TypeORM's migration table or drop tables to bypass a
   failed migration. Preserve a local database copy first if its data matters.

## Reset local data

To restart services while keeping the database volume:

```bash
docker compose down
docker compose up -d db redis stellar
npm run migration:run --workspace=packages/backend
NODE_ENV=development npm run db:seed:dev --workspace=packages/backend
```

To permanently remove all Compose-managed local volumes (including PostgreSQL
data), inspect the project first, then run:

```bash
docker compose ps
docker compose down --volumes
docker compose up -d db redis stellar
npm run migration:run --workspace=packages/backend
NODE_ENV=development npm run db:seed:dev --workspace=packages/backend
```

`docker compose down --volumes` is destructive and cannot be undone without a
backup. Do not use it as a routine recovery step. The dev seeder is idempotent
and refuses to run unless `NODE_ENV=development`; it inserts only its fixed IDs
and does not delete user-created rows.

## Recovery boundaries

- `docker compose restart` preserves database and container-managed state.
- `docker compose down` removes containers and networks but preserves named
  volumes.
- `docker compose down --volumes` also removes Compose-managed data volumes.
- Seed fixtures can be rerun safely; reset the database only when a clean schema
  is genuinely required.