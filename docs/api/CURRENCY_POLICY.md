# Supported Currencies & Exchange-Rate Policy

Documents supported display/conversion currencies, settlement behavior, and exchange-rate source and freshness guarantees (`packages/backend/src/services/currencyService.ts`).

---

## 1. Supported Currencies (#1080)

Supported ISO-4217 currency codes:
`USD`, `EUR`, `GBP`, `JPY`, `CAD`, `AUD`, `NGN`, `KES`, `ZAR`, `BRL`, `INR`, `CNY`.

- **Validation:** `CurrencyService.assertSupportedCurrency` rejects any code outside `SUPPORTED_CURRENCIES` with HTTP `400 Bad Request` (`UNSUPPORTED_CURRENCY`) across `/api/v1/currencies/rates`, `/api/v1/currencies/convert`, and flight-search display currency conversion (`convertFlightSearchResultCurrency`).
- **Display vs. Settlement Currency:**
  - Supplier offers and flight search base prices are normalized in `USD` (and stored as integer `priceCents` in `Booking.amountCents` and `SupplierOffer.priceCents`).
  - Non-USD currencies are converted for traveler display; on-chain Soroban escrow settlement uses the configured Stellar settlement token (`config.contracts.token`) and exact server-side booking `amountCents`.

---

## 2. Exchange-Rate Source & Freshness (#1081)

- **Primary Source:** `https://api.exchangerate-api.com/v4/latest` (`source: 'exchangerate-api'`), cached per base currency for `5 minutes` (`cacheTtlMs = 300_000 ms`).
- **Fallback Source:** Static internal fallback table (`source: 'fallback'`) used only when the upstream FX API is unavailable, flagged in conversion metadata and logs.
- **Freshness & Acceptable Age:** Every cached entry records `fetchedAt` and `rateTimestamp` (ISO-8601). Maximum acceptable rate age is `1 hour` (`staleThresholdMs = 3_600_000 ms`); rates exceeding `maxAcceptableAgeMs` set `isStale: true` and emit a structured warning.
