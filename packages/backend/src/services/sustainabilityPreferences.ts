export interface TravelerSustainabilityPreferences {
  userId: string;
  showEmissionsEstimates: boolean;
  showOffsetOptions: boolean;
  showUncertaintyDetails: boolean;
  /** Always false: optional sustainability displays must never silently change booking prices. */
  autoIncludeOffsetInPrice: false;
  updatedAt: string;
}

export interface SustainabilityPreferencesUpdate {
  showEmissionsEstimates?: boolean;
  showOffsetOptions?: boolean;
  showUncertaintyDetails?: boolean;
  autoIncludeOffsetInPrice?: boolean;
}

export interface BookingPriceGuardResult {
  basePriceCents: number;
  optionalOffsetCents: number;
  offsetIncluded: boolean;
  totalPriceCents: number;
  priceUnchangedByDisplay: true;
}

export class SustainabilityPreferencesService {
  private readonly store = new Map<string, TravelerSustainabilityPreferences>();

  getPreferences(userId: string): TravelerSustainabilityPreferences {
    if (!userId || !userId.trim()) {
      throw new Error('userId is required');
    }
    const existing = this.store.get(userId);
    if (existing) {
      return { ...existing };
    }
    return {
      userId,
      showEmissionsEstimates: true,
      showOffsetOptions: true,
      showUncertaintyDetails: true,
      autoIncludeOffsetInPrice: false,
      updatedAt: new Date(0).toISOString(),
    };
  }

  updatePreferences(
    userId: string,
    patch: SustainabilityPreferencesUpdate,
  ): TravelerSustainabilityPreferences {
    if (!userId || !userId.trim()) {
      throw new Error('userId is required');
    }
    if (patch.autoIncludeOffsetInPrice === true) {
      throw new Error(
        'Sustainability offsets cannot be auto-included in booking price without explicit checkout opt-in',
      );
    }

    const current = this.getPreferences(userId);
    const updated: TravelerSustainabilityPreferences = {
      userId,
      showEmissionsEstimates:
        patch.showEmissionsEstimates ?? current.showEmissionsEstimates,
      showOffsetOptions: patch.showOffsetOptions ?? current.showOffsetOptions,
      showUncertaintyDetails:
        patch.showUncertaintyDetails ?? current.showUncertaintyDetails,
      autoIncludeOffsetInPrice: false,
      updatedAt: new Date().toISOString(),
    };
    this.store.set(userId, updated);
    return { ...updated };
  }

  resetPreferences(userId: string): TravelerSustainabilityPreferences {
    if (!userId || !userId.trim()) {
      throw new Error('userId is required');
    }
    this.store.delete(userId);
    return this.getPreferences(userId);
  }
}

export function applyBookingPriceGuard(
  basePriceCents: number,
  optionalOffsetCents: number,
  explicitOffsetOptIn: boolean = false,
): BookingPriceGuardResult {
  if (!Number.isInteger(basePriceCents) || basePriceCents < 0) {
    throw new Error('basePriceCents must be a non-negative integer');
  }
  if (!Number.isInteger(optionalOffsetCents) || optionalOffsetCents < 0) {
    throw new Error('optionalOffsetCents must be a non-negative integer');
  }

  const offsetIncluded = explicitOffsetOptIn === true;
  return {
    basePriceCents,
    optionalOffsetCents,
    offsetIncluded,
    totalPriceCents: offsetIncluded
      ? basePriceCents + optionalOffsetCents
      : basePriceCents,
    priceUnchangedByDisplay: true,
  };
}

export const sustainabilityPreferencesService = new SustainabilityPreferencesService();
