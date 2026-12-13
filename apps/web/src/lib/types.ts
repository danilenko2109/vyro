/** Shapes returned by the API (money and counters arrive as strings). */
export type Scope = 'own' | 'assigned' | 'team' | 'org' | 'platform';

export interface Me {
  id: string; email: string; displayName: string; locale: string; timezone: string; status: string; emailVerified: boolean; mfaEnabled: boolean;
  activeOrganizationId: string; activeMembershipId: string;
  memberships: Array<{ membershipId: string; organization: { id: string; name: string; slug: string; baseCurrency: string }; roles: Array<{ key: string; name: string }> }>;
  permissions: Record<string, Scope>;
}

export interface WalletBalance {
  currency: string; availableMinor: string; reservedMinor: string; pendingEarningsMinor: string; approvedEarningsMinor: string;
  withdrawalHoldMinor: string; withdrawableMinor: string; paidMinor: string;
}
export interface Wallet { membershipId: string; walletId?: string; balances: WalletBalance[] }

export interface OfferGeo { countryCode: string; payoutOverrideMinor: string | null }
export interface Offer {
  id: string; name: string; description: string; status: string; payoutModel: string; payoutAmountMinor: string | null; revSharePercentBp: number | null;
  currency: string; accessMode: 'PUBLIC' | 'REQUIRES_APPROVAL' | 'PRIVATE'; devices: string[]; geos: OfferGeo[]; conversionRequirements: string;
  termsAndConditions: string; publicId: number; restrictions: Array<{ kind: string; value: string }>; favorite: boolean; access: 'GRANTED' | 'REQUIRED' | 'PENDING' | 'REJECTED' | 'REVOKED';
  advertiser: { id: string; name: string } | null; network: { id: string; name: string } | null; category: { id: string; name: string } | null; attributionWindowHours: number | null; holdPeriodDays: number | null;
  createdAt: string; updatedAt: string; [k: string]: unknown;
}

export interface CampaignBudget { currency: string; totalBudgetMinor: string; dailyBudgetMinor: string | null; maxSpendMinor: string | null; reservedMinor: string; spentMinor: string; releasedMinor: string; remainingMinor: string }
export interface Targeting { countries: string[]; regions: string[]; cities: string[]; ageMin: number | null; ageMax: number | null; genders: string[]; devices: string[]; operatingSystems: string[]; browsers: string[]; languages: string[] }
export interface Campaign {
  id: string; publicId: number; name: string; description: string | null; internalNotes?: string | null; status: string; version: number; ownerMembershipId: string;
  offer: { id: string; publicId: number; name: string; payoutModel: string; payoutAmountMinor: string | null; revSharePercentBp: number | null; currency: string; status: string; devices: string[] };
  trafficSourceId: string; buyingModel: string; bidAmountMinor: string | null; currency: string;
  schedule: { startAt: string | null; endAt: string | null; timezone: string; deliverySchedule: Record<string, number[]> | null };
  tracking: { utm?: Record<string, string>; subIds?: Record<string, string>; postbackUrl?: string | null; attributionModel: string | null; attributionWindowHours: number | null };
  targeting: Targeting | null; creatives: Array<{ id: string; name: string; status: string; mimeType: string; width: number | null; height: number | null; destinationUrl: string | null }>;
  budget: CampaignBudget | null; submittedAt: string | null; approvedAt: string | null; activatedAt: string | null; completedAt: string | null; createdAt: string; updatedAt: string;
  availableActions: string[];
}
export interface ValidationIssue { step: string; field?: string; code: string; message: string; blocking: boolean }
export interface TrafficSource { id: string; key: string; name: string; isActive?: boolean }
export interface Creative { id: string; name: string; status: string; mimeType: string; width: number | null; height: number | null; sizeBytes?: number; createdAt: string; reviewReason: string | null }

export interface StatsRow {
  key: string; currency: string; clicks: string; uniqueClicks: string; conversions: string; approvedConversions: string; rejectedConversions: string;
  revenueMinor: string; approvedRevenueMinor: string; spendMinor: string; profitMinor: string; conversionRate: string | null; epcMinor: string | null; roi: string | null;
}
