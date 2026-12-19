# Traqora Local Development with Docker

This setup provides a complete local development environment for Traqora using Docker Compose. It includes all necessary services, including a local Stellar node.

## Services Included

- **PostgreSQL**: Primary database for the backend.
- **Redis**: Cache and background job processing.
- **Stellar Quickstart**: Local Stellar node running in standalone mode with Soroban RPC enabled.
- **Backend API**: Node.js Express server with hot-reload.
- **Frontend Client**: Next.js application with hot-reload.

The minimum local backend stack is PostgreSQL, Redis, and Stellar Quickstart. The frontend client is optional when working only on the API. Redis Cluster is also optional and starts only with `docker compose --profile cluster up`.

Use the root [`env.example`](./env.example) for development. The [`env.production.example`](./env.production.example) is a placeholder-only deployment shape and is not a ready-to-run secrets file.

## Prerequisites

- [Docker](https://www.docker.com/products/docker-desktop/)
- [Docker Compose](https://docs.docker.com/compose/install/)

## Getting Started

1. **Clone the repository** (if you haven't already):
   ```bash
   git clone https://github.com/your-repo/traqora.git
   cd traqora
   ```

2. **Set up environment variables**:
   Copy `env.example` to `.env` when you need to customize the local configuration. Defaults in `docker-compose.yml` are development-only and must not be used for deployment.

3. **Start the services**:
   ```bash
   docker compose up -d
   ```
   This builds images and starts services in dependency order: PostgreSQL and Redis, Stellar Quickstart, backend, then client. The backend waits for healthy database, cache, and Stellar checks.

   To run only backend dependencies, use `docker compose up -d db redis stellar`, then start the backend from the repository root with `npm run dev --workspace=packages/backend`.

4. **Verify the setup**:
   - Backend API: [http://localhost:3001/health](http://localhost:3001/health)
   - Frontend Client: [http://localhost:3000](http://localhost:3000)
   - Stellar Horizon: [http://localhost:8000](http://localhost:8000)
   - Stellar Soroban RPC: [http://localhost:8000/soroban/rpc](http://localhost:8000/soroban/rpc)

## Smoke Test

Verify the stack is healthy end to end:
```bash
bash scripts/health-check.sh
```

## Development

### Hot-Reloading

Both the backend and frontend are configured with volume mounts, which means any changes you make to the code on your local machine will be reflected inside the containers immediately.

- **Backend**: Uses `ts-node-dev` to restart the server on file changes.
- **Frontend**: Uses Next.js built-in development server with Fast Refresh.

### Database Management

The PostgreSQL database persists in the `postgres_data` volume. Use the safe restart, migration recovery, and destructive reset steps in [Local Reset and Recovery](./docs/operations/LOCAL_RESET_RECOVERY.md). The destructive volume reset is only for local development and permanently deletes local database state.

### Logs

To view logs for all services:
```bash
docker-compose logs -f
```

To view logs for a specific service:
```bash
docker-compose logs -f backend
```

## Stopping Services

To stop all services:
```bash
docker-compose stop
```

To stop and remove all containers:
```bash
docker-compose down
```

## Technical Notes

- **Stellar Node**: The `stellar/quickstart` image is used in `--local` mode. This provides a clean slate for development.
- **Health Checks**: Containers have health checks to ensure dependencies (like DB and Redis) are ready before the backend starts.
- **One-command local check**: Run `npm run check:local` from the repository root to check Node/npm, installed workspace dependencies, required configuration, and Compose syntax. It reports environment variable names only, never their values.
- **Multi-stage Builds**: Dockerfiles use multi-stage builds to optimize for both development and production (though production builds require additional configuration for CI/CD).
