import type { SupabaseClient } from "@supabase/supabase-js";
import { loadPortfolioSnapshot } from "@/lib/portfolio/service";
import { SCOPE_UUID } from "@/lib/portfolio/scopeContract";
import { dateInput } from "@/lib/portfolio/financialInput";
import { withDeadline } from "@/lib/deadline";
import { cashFlowDb, getCashFlow } from "@/lib/portfolio/cashFlowServer";
import { validateCashFlowPeriod, validateCashFlowRead } from "@/lib/portfolio/cashFlowApiContract";
import type { CashFlowLane } from "@/lib/portfolio/cashFlow";
import { bindBudget, bindPortfolio } from "@/lab/pilot/care.mjs";

// A read-only dossier preview, not a valuation or an approved investment scope.
// Only fields shown in the consent preview may enter the frozen case.
async function syncHoldings(client: SupabaseClient, db: object, id: string, now: number) {
  bindPortfolio(db, id, { fileState: "error", file: null });
  const result = await loadPortfolioSnapshot(undefined, async () => client);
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

const lane = (value: CashFlowLane) => ({
  income: value.incomeKnown, expense: value.expenseKnown, complete: value.state === "complete",
});

// Select the most recently saved period, then reuse the ledger's authenticated
// read and validation. No external fetch or second financial store.
async function syncBudget(client: SupabaseClient, db: object, id: string, now: number) {
  bindBudget(db, id, { budgetState: "error", budget: null });
  try {
    const ledger = cashFlowDb(client);
    const head = await withDeadline(async signal => {
      const session = await ledger.authenticate();
      if (session.error || session.user?.id !== id || signal.aborted) throw new Error("owner mismatch");
      return await client.from("member_cash_flow_versions")
        .select("id,user_id,period_start,period_end").eq("user_id", id)
        .order("created_at", { ascending: false }).order("version", { ascending: false })
        .limit(1).abortSignal(signal).maybeSingle();
    }, 5000);
    if (head.error) return;
    if (!head.data) return bindBudget(db, id, { budgetState: "empty", budget: null });
    if (head.data.user_id !== id || !SCOPE_UUID.test(head.data.id)) return;
    const period = validateCashFlowPeriod({startOn: head.data.period_start, endOn: head.data.period_end});
    const url = new URL("https://ledger.invalid/api/personal-finance/cash-flow");
    url.searchParams.set("startOn", period.startOn);
    url.searchParams.set("endOn", period.endOn);
    const response = await getCashFlow(new Request(url), async () => ledger);
    if (!response.ok) return;
    const {snapshot, report} = validateCashFlowRead(await response.json(), {period, ownerId:id});
    if (!snapshot || snapshot.id !== head.data.id || !report || Date.parse(snapshot.createdAt) > now) return;
    const actual = lane(report.actual), planned = lane(report.planned);
    if ([actual, planned].every(v => v.income === null && v.expense === null)) {
      return bindBudget(db, id, { budgetState: "empty", budget: null });
    }
    bindBudget(db, id, { budgetState: "ready", budget: {
      cashFlowVersionId: snapshot.id, version: snapshot.version, asOf: Date.parse(snapshot.createdAt),
      ...period, planned, actual,
    } });
  } catch {
    // An unavailable or malformed ledger cannot authorize a budget request.
  }
}

export async function syncPortfolio(client: SupabaseClient, db: object, id: string, now: number) {
  // Bind both readers to one verified identity for the duration of this call only.
  let session: ReturnType<typeof client.auth.getUser> | undefined;
  const reader = {
    from: client.from.bind(client),
    auth: {
      async getUser() {
        session ??= client.auth.getUser();
        const response = await session;
        if (response.error || response.data.user?.id !== id) throw new Error("owner mismatch");
        return response;
      }
    }
  } as SupabaseClient;
  await syncHoldings(reader, db, id, now);
  await syncBudget(reader, db, id, now);
}
