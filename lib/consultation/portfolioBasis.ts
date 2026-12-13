import type { HoldingVersion } from "../portfolio/contracts";
import { dateInput } from "../portfolio/financialInput";
import { selectInvestmentScope } from "../portfolio/investmentScope";
import { paymentReferenceDay } from "../portfolio/paymentSchedule";
import { buildPriceMap, type SymbolHistoryRow } from "../portfolio/prices";
import { SCOPE_UUID, type StoredScopeReview } from "../portfolio/scopeContract";
import { valuePositions } from "../portfolio/valuation";

// Pure check after authorized, owner-scoped reads. A valid valuation is not a
// permission, service receipt, advice, or instruction to mutate the ledger.
interface BasisInput {
  clientId: string;
  holdingsOwnerId: string;
  holdings: HoldingVersion;
  review: StoredScopeReview | null;
  expected: { holdingsVersionId: string; scopeReviewId: string };
  prices: readonly SymbolHistoryRow[];
  now: Date;
  // Must come from the service's approved freshness policy, never a browser default.
  earliestAllowedDay: string | null;
}

export function consultationPortfolioBasis(input: BasisInput) {
  const { clientId, holdingsOwnerId, holdings, review, expected, prices, now, earliestAllowedDay } = input;
  const block = (reason: string) => ({ status: "blocked" as const, reason, totalToman: null });
  if (!SCOPE_UUID.test(clientId) || clientId !== holdingsOwnerId) return block("owner_mismatch");
  if (!SCOPE_UUID.test(holdings.id) || expected.holdingsVersionId !== holdings.id) return block("holdings_changed");
  if (!review || !SCOPE_UUID.test(review.id) || review.id !== expected.scopeReviewId
      || review.rulesVersion !== "member-selected.v0.1" || !Number.isSafeInteger(review.scopeVersion)
      || review.scopeVersion < 1) return block("scope_changed");
  const scope = selectInvestmentScope(holdings, review, now);
  if (scope.status !== "ready") return block(scope.reasons[0]);
  const today = paymentReferenceDay(now);
  if (!today || !earliestAllowedDay) return block("freshness_missing");
  const current = (day: string) => {
    try { return dateInput(day) === day && day >= earliestAllowedDay && day <= today; }
    catch { return false; }
  };
  if (!current(earliestAllowedDay)) return block("freshness_invalid");
  const selected = scope.holdings.positions;
  if (selected.some(position => !current(position.asOf))) return block("position_out_of_date");
  const valuation = valuePositions(selected, prices, now);
  if (!valuation.fullCoverage || valuation.totalValue === null || valuation.totalValue <= 0)
    return block("incomplete_valuation");
  if (valuation.estimatedCount) return block("estimate_requires_review");
  for (const { position, price } of valuation.positions) {
    if (!price || !current(price.asOf)) return block("price_out_of_date");
    if (position.valuationMode === "declared") continue;
    // The dashboard resolves same-day duplicates by arrival order. A conflicting
    // source or amount cannot silently become the basis of personalized advice.
    const symbol = position.symbol?.trim();
    if (!symbol) return block("symbol_missing");
    for (const row of prices) {
      if (row.symbol.trim() !== symbol || row.trade_date !== price.asOf) continue;
      const candidate = buildPriceMap([row]).get(symbol);
      if (!candidate || candidate.toman !== price.toman || candidate.source !== price.source)
        return block("conflicting_quote");
    }
  }
  return {
    status: "valued" as const, totalToman: valuation.totalValue, scopeReviewId: review.id,
    holdingsVersionId: holdings.id, includedKeys: scope.denominator.includedPositionKeys,
    valuations: valuation.positions.map(({ position, value, price }) => ({
      key: position.positionKey, valueToman: value, source: price?.source, asOf: price?.asOf,
    })),
  };
}
