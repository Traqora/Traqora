# Traveler Controls for Sustainability Displays

**Owner:** Sustainability Engineering Team  
**Service:** `packages/backend/src/services/sustainabilityPreferences.ts`  
**Routes:** `GET /api/v1/carbon/preferences`, `PUT /api/v1/carbon/preferences`

## Traveler Display Controls

Travelers can independently toggle optional sustainability surfaces:

- `showEmissionsEstimates`: Show or hide estimated CO₂ figures on flight results.
- `showOffsetOptions`: Show or hide optional carbon offset cards.
- `showUncertaintyDetails`: Show or hide confidence tiers and uncertainty ranges.

## Price Integrity Guarantee

`autoIncludeOffsetInPrice` is locked to `false` and rejected if set to `true`. Displaying or toggling sustainability information never alters booking price; `applyBookingPriceGuard` only adds offset charges when `explicitOffsetOptIn === true`.
