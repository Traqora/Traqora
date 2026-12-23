# Canonical Money Representation

This document defines how monetary amounts are represented across Traqora.
The implementation lives in `packages/backend/src/utils/money.ts`.

## Canonical form

```ts
interface Money {
  /** Integer amount in minor units (e.g. cents for USD, whole yen for JPY). */
  amountMinor: number;
  /** ISO 4217 alphabetic currency code, uppercase (e.g. "USD", "JPY"). */
  currency: string;
}
```

Rules:

- **Integer minor units only.** Persisted and in-flight amounts are always
  `amountMinor` (a safe integer) plus `currency`. Floating-point major units
  (`19.99`) are never stored.
- **ISO 4217 codes**, uppercase. Non-ISO codes such as `USDC`/`USDT` are
  tolerated but fall back to 2 minor-unit decimals.
- **Minor-unit exponent is per-currency** via CLDR (`Intl.NumberFormat`):
  USD/EUR → 2, JPY → 0, KWD → 3. `currencyExponent()` is the single source.
- **No implicit cross-currency math.** `addMoney`/`subtractMoney`/
  `compareMoney` throw `MoneyError` on currency mismatch; convert first via
  `CurrencyService` / `PriceOracleService`.

## Conversion boundaries

| Direction | Helper | Notes |
|-----------|--------|-------|
| Major units → `Money` | `moneyFromMajor(amount, currency)` | Rounds half-up to the minor unit; the only place floats touch money |
| `Money` → major units | `moneyToMajor(money)` | For display and legacy API fields |
| Integer minor units | `createMoney(amountMinor, currency)` | Validates safe integer + code |

`Money` is JSON-serializable as-is (`{ amountMinor, currency }`).

## Persistence convention

Database columns follow the existing `<name>Cents` integer + `currency`
varchar pattern:

| Entity | Amount column | Currency column |
|--------|---------------|-----------------|
| `Booking` | `amountCents` | — (implicit USD / booking currency) |
| `Flight` (search repo) | `priceCents` | — |
| `PriceObservation` | `priceCents` | `currency` varchar(8) |
| `AncillaryPurchase` | `amountCents` | — |
| `GroupBooking` | `totalAmountCents`, `paidAmountCents` | — |

New monetary columns MUST use an integer minor-unit type (`integer`/`bigint`)
plus a `currency` column when the amount is not guaranteed USD.

## API boundary

Legacy endpoints still emit major-unit floats (`price`, `pricing.usd`,
`ConversionResult.amount`) for backward compatibility. New endpoints should
expose `Money` objects or explicit `<field>Minor`/`<field>Cents` + `currency`
pairs. `formatMoney(money, locale?)` is the canonical display formatter.

## Helpers

`createMoney`, `moneyFromMajor`, `moneyToMajor`, `addMoney`, `subtractMoney`,
`sumMoney`, `compareMoney`, `moneyEquals`, `isZeroMoney`, `negateMoney`,
`formatMoney`, `currencyExponent`, `isMoney`, `MoneyError`.
