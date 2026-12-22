/**
 * Jest stand-in for @sentry/profiling-node.
 *
 * The real package ships a platform-specific native binding
 * (@sentry/profiling-node-win32-x64-*.node) that is absent in some install
 * environments, which makes any test transitively importing
 * src/services/errorTracking.ts fail at require time. Profiling is only
 * activated when SENTRY_DSN is configured, so a no-op integration is
 * sufficient for tests.
 */
export const nodeProfilingIntegration = () => ({ name: 'Profiling' });
