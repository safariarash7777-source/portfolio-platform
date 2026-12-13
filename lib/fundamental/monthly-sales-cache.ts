import type { MonthlySalesScreen } from "./monthly-sales-screen";
import { MONTHLY_SCREEN_FRESH_MS, MONTHLY_SCREEN_RETAIN_MS } from "./monthly-sales-clocks";

export class MonthlySourceFailure extends Error {
  constructor(readonly transient: boolean, readonly retryMs=0) { super("Monthly source read failed"); }
}
export function applySalesThreshold(screen: MonthlySalesScreen, minGrowth: number): MonthlySalesScreen {
  let passed = 0;
  const rows = screen.rows.map(row => {
    const pass = row.growth === null ? null : row.growth >= minGrowth;
    if (pass) passed++;
    return row.passed === pass ? row : { ...row, passed: pass };
  });
  return { ...screen, minGrowth, rows, coverage: { ...screen.coverage, passed } };
}
export function retryDelay(raw:string|null,now=Date.now()) {
  const text=raw?.trim() || "";
  const ms=/^\d+$/.test(text) ? Number(text)*1000 : Date.parse(text)-now;
  return Number.isFinite(ms) && ms>0 ? Math.max(ms,1000) : MONTHLY_SCREEN_FRESH_MS;
}

type Completed = { checkedAt: string };
export type SnapshotRead<T> = { snapshot:T; readState:"fresh"|"retained" };
export function createMonthlyCache<T extends Completed>(now = Date.now, capacity = 32) {
  const complete = new Map<string,T>();
  const running = new Map<string,Promise<SnapshotRead<T>>>();
  const cooldown = new Map<string,number>();
  function put<V>(map:Map<string,V>,key:string,value:V) {
    map.delete(key);
    if(map.size>=capacity) map.delete(map.keys().next().value!);
    map.set(key,value);
  }
  function state(snapshot:T): SnapshotRead<T> | null {
    const age = now() - Date.parse(snapshot.checkedAt);
    if (!Number.isFinite(age) || age < -1000 || age > MONTHLY_SCREEN_RETAIN_MS) return null;
    return { snapshot, readState: age <= MONTHLY_SCREEN_FRESH_MS ? "fresh" : "retained" };
  }
  return async function read(key:string, load:()=>Promise<T>, reloadStale?:()=>Promise<T>):Promise<SnapshotRead<T>> {
    const old = complete.get(key);
    const saved = old && state(old);
    if (saved?.readState === "fresh") return saved;
    const pending = running.get(key);
    if (pending) return pending;
    const remaining = (cooldown.get(key) ?? 0) - now();
    if (remaining > 0) {
      if (saved) return saved;
      throw new MonthlySourceFailure(true,remaining);
    }
    cooldown.delete(key);
    let fallback = saved ? old : undefined;
    const request = Promise.resolve().then(load).then(async value => {
      // Next may return a retained value while its background refresh starts.
      // Keep the newest eligible fallback, but wait for that refresh on this request.
      let read = state(value);
      if (read && (!fallback || Date.parse(value.checkedAt) > Date.parse(fallback.checkedAt))) fallback = value;
      if (reloadStale && read?.readState !== "fresh") {
        value = await reloadStale();
        read = state(value);
        if (read?.readState !== "fresh") throw new MonthlySourceFailure(true);
      }
      if (!read) throw new MonthlySourceFailure(true);
      put(complete,key,value);
      return read;
    }).catch(error => {
      if(error instanceof MonthlySourceFailure && error.transient && error.retryMs > 0)
        put(cooldown,key,now()+error.retryMs);
      const prior = fallback && state(fallback);
      if (error instanceof MonthlySourceFailure && error.transient && prior) {
        put(complete,key,prior.snapshot);
        return { snapshot:prior.snapshot, readState:"retained" as const };
      }
      if (!(error instanceof MonthlySourceFailure) || !error.transient) complete.delete(key);
      throw error;
    }).finally(() => {running.delete(key);});
    running.set(key, request);
    return request;
  };
}

// Bound to one request. A stale hit and Next background revalidation share the same database work.
export function oncePerRead<T>(load:()=>Promise<T>) {
  let pending: Promise<T> | undefined;
  return () => pending ??= Promise.resolve().then(load);
}
