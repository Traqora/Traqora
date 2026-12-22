import { challengeSchema, verifySchema, refreshSchema, createBookingSchema, createRefundSchema } from '../schemas';
import { flightSearchRequestJsonSchema } from '../schemas/flightSearch';

interface OpenApiDocumentConfig {
  info: { title: string; version: string; description?: string };
  components?: Record<string, unknown>;
  paths: Record<string, unknown>;
  [key: string]: unknown;
}

/**
 * The document is authored as a plain OpenAPI object; this only stamps the
 * spec version. (The old `zod-to-openapi` helper was dropped with the
 * dependency — the schemas referenced below are embedded as documentation
 * hints, not validated request schemas.)
 */
const generateOpenApiDocument = (config: OpenApiDocumentConfig) => ({
  openapi: '3.0.0',
  ...config,
});

// Define OpenAPI document configuration
const openApiDocument = generateOpenApiDocument({
  info: {
    title: 'Traqora Backend API',
    version: '1.0.0',
    description: 'Traqora Backend API - Stellar blockchain travel booking platform',
  },
  // Add security schemes for JWT authentication
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
      apiKey: {
        type: 'apiKey',
        name: 'X-API-Key',
        in: 'header',
      },
      adminApiKey: {
        type: 'apiKey',
        name: 'X-Admin-API-Key',
        in: 'header',
      },
    },
  },
  // Define paths and operations
  paths: {
    '/api/v1/auth/challenge': {
      post: {
        operationId: 'authChallenge',
        summary: 'Generate authentication challenge',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: challengeSchema,
            },
          },
        },
        responses: {
          '200': {
            description: 'Challenge generated successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    challenge: { type: 'string' },
                    expiresAt: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          },
          '400': {
            description: 'Validation error',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    error: {
                      type: 'object',
                      properties: {
                        message: { type: 'string' },
                        code: { type: 'string' },
                        details: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/auth/verify': {
      post: {
        operationId: 'authVerify',
        summary: 'Verify authentication signature',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: verifySchema,
            },
          },
        },
        responses: {
          '200': {
            description: 'Authentication successful',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    accessToken: { type: 'string' },
                    refreshToken: { type: 'string' },
                    expiresAt: { type: 'string', format: 'date-time' },
                    user: {
                      type: 'object',
                      properties: {
                        walletAddress: { type: 'string' },
                        walletType: { type: 'string' },
                        createdAt: { type: 'string', format: 'date-time' },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': {
            description: 'Validation error',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    error: {
                      type: 'object',
                      properties: {
                        message: { type: 'string' },
                        code: { type: 'string' },
                        details: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': {
            description: 'Invalid signature or unauthorized',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    error: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/auth/refresh': {
      post: {
        operationId: 'authRefresh',
        summary: 'Refresh authentication tokens',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: refreshSchema,
            },
          },
        },
        responses: {
          '200': {
            description: 'Tokens refreshed successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    accessToken: { type: 'string' },
                    refreshToken: { type: 'string' },
                    expiresAt: { type: 'string', format: 'date-time' },
                  },
                },
              },
            },
          },
          '400': {
            description: 'Validation error',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    error: {
                      type: 'object',
                      properties: {
                        message: { type: 'string' },
                        code: { type: 'string' },
                        details: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
          '401': {
            description: 'Invalid refresh token',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    error: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/bookings': {
      post: {
        operationId: 'createBooking',
        summary: 'Create a new booking',
        security: [
          { bearerAuth: [] },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: createBookingSchema,
            },
          },
        },
        responses: {
          '201': {
            description: 'Booking created successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        flightId: { type: 'string' },
                        status: { type: 'string', enum: ['pending', 'confirmed', 'failed'] },
                        price: { type: 'string' },
                        currency: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': {
            description: 'Validation error',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    error: {
                      type: 'object',
                      properties: {
                        message: { type: 'string' },
                        code: { type: 'string' },
                        details: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/refunds/request': {
      post: {
        operationId: 'requestRefund',
        summary: 'Request a refund',
        security: [
          { bearerAuth: [] },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: createRefundSchema,
            },
          },
        },
        responses: {
          '201': {
            description: 'Refund request created successfully',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    data: {
                      type: 'object',
                      properties: {
                        id: { type: 'string' },
                        bookingId: { type: 'string' },
                        status: { type: 'string', enum: ['pending', 'approved', 'rejected', 'processing', 'completed', 'failed'] },
                        reason: { type: 'string' },
                        requestedAt: { type: 'string', format: 'date-time' },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': {
            description: 'Validation error',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    success: { type: 'boolean' },
                    error: {
                      type: 'object',
                      properties: {
                        message: { type: 'string' },
                        code: { type: 'string' },
                        details: { type: 'object' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/flights/search': {
      get: {
        operationId: 'searchFlights',
        summary: 'Search one-way flights (synchronous)',
        description:
          'Returns a page of bookable one-way flights. Results are keyset-paginated: pass pagination.next_cursor back as `cursor` with the same sort, sort_order and page_size.',
        parameters: [
          { name: 'from', in: 'query', schema: { type: 'string' } },
          { name: 'to', in: 'query', schema: { type: 'string' } },
          { name: 'origin', in: 'query', schema: { type: 'string' } },
          { name: 'destination', in: 'query', schema: { type: 'string' } },
          { name: 'date', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
          { name: 'passengers', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: 9 } },
          { name: 'class', in: 'query', schema: { type: 'string', enum: ['economy', 'premium_economy', 'business', 'first'] } },
          { name: 'price_min', in: 'query', schema: { type: 'integer' } },
          { name: 'price_max', in: 'query', schema: { type: 'integer' } },
          { name: 'airlines', in: 'query', schema: { type: 'string' } },
          { name: 'stops', in: 'query', schema: { type: 'string' } },
          { name: 'duration_max', in: 'query', schema: { type: 'integer' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: ['price', 'duration', 'departure_time', 'rating'] } },
          { name: 'sort_order', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
          { name: 'page_size', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } },
          { name: 'currency', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'Search results',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    data: { type: 'array', items: { type: 'object' } },
                    pagination: {
                      type: 'object',
                      properties: {
                        next_cursor: { type: 'string', nullable: true },
                        has_more: { type: 'boolean' },
                        page_size: { type: 'integer' },
                      },
                    },
                  },
                },
              },
            },
          },
          '400': { description: 'Validation error or unsupported search combination (code UNSUPPORTED_SEARCH_COMBINATION)' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/v1/flights/search/one-way': {
      post: {
        operationId: 'searchFlightsOneWay',
        summary: 'Search one-way flights (JSON body)',
        description:
          'Same contract as GET /api/v1/flights/search with the criteria in a JSON body. Only tripType "one_way" is supported; unsupported combinations return 400 with code UNSUPPORTED_SEARCH_COMBINATION.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: flightSearchRequestJsonSchema,
            },
          },
        },
        responses: {
          '200': { description: 'Search results (same shape as GET /search)' },
          '400': { description: 'Validation error or unsupported search combination' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/v1/flights/search/round-trip': {
      post: {
        operationId: 'searchRoundTripFlights',
        summary: 'Search round-trip flights',
        description:
          'Returns independently paginated outbound and inbound results. Each leg is capped by page_size (1-100); use outbound_cursor and inbound_cursor independently. returnDate must be a valid calendar date later than date.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['date', 'returnDate', 'passengers'],
                properties: {
                  from: { type: 'string' },
                  to: { type: 'string' },
                  origin: { type: 'string' },
                  destination: { type: 'string' },
                  date: { type: 'string', format: 'date' },
                  returnDate: { type: 'string', format: 'date' },
                  passengers: { type: 'integer', minimum: 1, maximum: 9 },
                  class: { type: 'string', enum: ['economy', 'premium_economy', 'business', 'first'] },
                  price_min: { type: 'integer', minimum: 0 },
                  price_max: { type: 'integer', minimum: 0 },
                  airlines: { type: 'array', items: { type: 'string' } },
                  stops: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 2 } },
                  duration_max: { type: 'integer', minimum: 30, maximum: 2000 },
                  sort: { type: 'string', enum: ['price', 'duration', 'departure_time', 'rating'] },
                  sort_order: { type: 'string', enum: ['asc', 'desc'] },
                  page_size: { type: 'integer', minimum: 1, maximum: 100 },
                  currency: { type: 'string', minLength: 3, maxLength: 3 },
                  tripType: { type: 'string', enum: ['round_trip'] },
                  outbound_cursor: { type: 'string' },
                  inbound_cursor: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'Outbound and inbound search results, each with its own pagination metadata',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['outbound', 'inbound'],
                  properties: {
                    outbound: { type: 'object', properties: { data: { type: 'array', items: { type: 'object' } }, pagination: { type: 'object' } } },
                    inbound: { type: 'object', properties: { data: { type: 'array', items: { type: 'object' } }, pagination: { type: 'object' } } },
                  },
                },
              },
            },
          },
          '400': { description: 'Invalid date, route, filters, or per-leg page size' },
          '429': { description: 'Rate limit exceeded' },
        },
      },
    },
    '/api/v1/flights/search/jobs': {
      post: {
        operationId: 'createFlightSearchJob',
        summary: 'Start an async flight search job',
        description:
          'Accepts the same body as POST /search/one-way and returns 202 with a job id. Follow progress on GET /search/jobs/{id}/events (SSE) and stop early with POST /search/jobs/{id}/cancel.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: flightSearchRequestJsonSchema,
            },
          },
        },
        responses: {
          '202': { description: 'Job accepted' },
          '400': { description: 'Validation error or unsupported search combination' },
          '429': { description: 'Rate limit or concurrency cap exceeded' },
        },
      },
    },
    '/api/v1/flights/search/jobs/{id}': {
      get: {
        operationId: 'getFlightSearchJob',
        summary: 'Get async search job status and result',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Job record (status queued|running|completed|failed|cancelled)' },
          '404': { description: 'Job not found or owned by another caller' },
        },
      },
    },
    '/api/v1/flights/search/jobs/{id}/events': {
      get: {
        operationId: 'streamFlightSearchJobEvents',
        summary: 'Stream search job progress (Server-Sent Events)',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'text/event-stream of progress/result/error events' },
          '404': { description: 'Job not found or owned by another caller' },
        },
      },
    },
    '/api/v1/flights/search/jobs/{id}/cancel': {
      post: {
        operationId: 'cancelFlightSearchJob',
        summary: 'Cancel a running search job',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Job cancelled' },
          '404': { description: 'Job not found or owned by another caller' },
        },
      },
    },
  },
});

// Export for use in other modules
export { openApiDocument };
