import { ConflictError } from "../utils/errors";

/**
 * Provider reprice gate (#917, #1084).
 *
 * If the confirmed provider total differs from the traveler-accepted offer,
 * stop before payment capture and require a new explicit acceptance.
 */

export const REPRICE_REASONS = {
  REQUIRES_CONFIRMATION: "provider_reprice_requires_confirmation",
  MATCHES_ACCEPTED: "matches_accepted_offer",
} as const;

export type RepriceDecision =
  | { action: "capture"; reason: typeof REPRICE_REASONS.MATCHES_ACCEPTED }
  | {
      action: "require_traveler_confirmation";
      reason: typeof REPRICE_REASONS.REQUIRES_CONFIRMATION;
      acceptedCents: number;
      confirmedCents: number;
      deltaCents: number;
      direction: "increase" | "decrease";
    };

export function evaluateProviderReprice(
  acceptedCents: number,
  confirmedProviderCents: number,
): RepriceDecision {
  if (acceptedCents === confirmedProviderCents) {
    return { action: "capture", reason: REPRICE_REASONS.MATCHES_ACCEPTED };
  }

  const deltaCents = confirmedProviderCents - acceptedCents;
  return {
    action: "require_traveler_confirmation",
    reason: REPRICE_REASONS.REQUIRES_CONFIRMATION,
    acceptedCents,
    confirmedCents: confirmedProviderCents,
    deltaCents,
    direction: deltaCents > 0 ? "increase" : "decrease",
  };
}

/**
 * Enforce explicit traveler confirmation whenever a revalidated supplier price
 * differs from the selected offer before checkout commitment (#1084).
 */
export function assertCheckoutPriceAccepted(
  acceptedCents: number,
  confirmedProviderCents: number,
  repriceAccepted?: boolean,
): RepriceDecision {
  const decision = evaluateProviderReprice(acceptedCents, confirmedProviderCents);
  if (decision.action === "require_traveler_confirmation" && repriceAccepted !== true) {
    throw new ConflictError("Supplier price changed; explicit traveler confirmation is required.", {
      code: decision.reason,
      acceptedCents: decision.acceptedCents,
      confirmedCents: decision.confirmedCents,
      deltaCents: decision.deltaCents,
      direction: decision.direction,
      refreshPath: "/api/v1/flights/search",
    });
  }
  return decision;
}
