import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPortfolioSnapshot } from "@/lib/portfolio/service";
import { SCOPE_UUID } from "@/lib/portfolio/scopeContract";
import { dateInput } from "@/lib/portfolio/financialInput";
import { bindPortfolio } from "@/lab/pilot/care.mjs";

// A read-only dossier preview, not a valuation or an approved investment scope.
// Only fields shown in the consent preview may enter the frozen case.
export async function syncPortfolio(client: SupabaseClient, db: object, id: string, now: number) {
  bindPortfolio(db, id, { fileState: "error", file: null });
  const result = await loadPortfolioSnapshot(undefined, async () => ({
    from: client.from.bind(client),
    auth: {
      async getUser() {
        const response = await client.auth.getUser();
        if (response.error || response.data.user?.id !== id) throw new Error("owner mismatch");
        return response;
      }
    }
  } as SupabaseClient));
  if (!result.ready) return;
  const h = result.holdings;
  if (!h || !h.positions.length) {
    bindPortfolio(db, id, { fileState: "empty", file: null });
    return;
  }
  const head = result.history[0];
  const asOf = Date.parse(head?.createdAt);
  if (!SCOPE_UUID.test(h.id) || head?.id !== h.id || !Number.isSafeInteger(h.version) ||
      h.version < 1 || !Number.isFinite(asOf) || asOf > now) return;
  try {
    const positions = h.positions.map(p => {
      const title = p.title || p.manualLabel || p.symbol;
      if (!title?.trim() || !p.unit?.trim() || (p.qty !== null && !Number.isFinite(p.qty))) {
        throw new Error("invalid stored position");
      }
      return { title, quantity: p.qty, unit: p.unit, asOf: dateInput(p.asOf) };
    });
    bindPortfolio(db, id, { fileState: "ready", file: {
      version: h.version, holdingsVersionId: h.id, asOf, positions,
    } });
  } catch {
    // Invalid ledger data must never become an empty dossier or spend a review.
  }
}
