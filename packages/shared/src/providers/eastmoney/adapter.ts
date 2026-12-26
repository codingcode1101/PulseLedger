import type {
  CalcIndex,
  CapabilityId,
  CapitalFlow,
  FinancialDataProvider,
  IntradayData,
  Kline,
  Market,
  ProviderError,
  ProviderHealth,
  ProviderPermission,
  ProviderProvenance,
  ProviderResult,
  Quote,
  StaticInfo,
} from '@finagent/core';
import { isRecord } from '../../guards.ts';
import {
  bindCnHkInput,
  CN_HK_MARKETS,
  parseCnHkSymbol,
  parseCnHkTimestamp,
  readCnHkKlineOptions,
  readInputSymbol,
  type ParsedCnHkSymbol,
  type ParsedKlineRequest,
} from '../cn-hk-symbol.ts';
import { stampProviderResult } from '../instrument.ts';
import { TtlCache } from '../massive/cache.ts';
import { fetchEastmoneyFinancialReport, fetchEastmoneyNews } from './financials.ts';
import {
  fetchEastmoneyCalendarEvents,
  fetchEastmoneyInstitutionRating,
  isSupportedEastmoneyEventType,
} from './ratings-calendar.ts';

/**
 * Eastmoney public market-data adapter for China A-shares (`SH`/`SZ`) and Hong
 * Kong (`HK`) equities. No CLI and no API key required.
 *
 * Unofficial public HTTP endpoints (`push2.eastmoney.com` /
 * `push2his.eastmoney.com`) intended for personal research use. Results are
 * marked `delayed: true` so the UI never claims licensed exchange feed status.
 */

export const EASTMONEY_PROVIDER_ID = 'eastmoney';
export const EASTMONEY_PROVIDER_NAME = 'Eastmoney';

const CAPABILITIES: readonly CapabilityId[] = [
  'market.quote',
  'market.kline',
  'market.intraday',
  'company.profile',
  'company.valuation',
  'market.capitalFlow',
  'research.news',
  'company.financials',
  'company.ratings',
  'research.events',
];

const PERMISSIONS: readonly ProviderPermission[] = [
  { id: 'cn-quotes', label: 'China A-share quotes & fundamentals', granted: true },
  { id: 'hk-quotes', label: 'Hong Kong quotes & fundamentals', granted: true },
];

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const DEFAULT_QUOTE_ORIGIN = 'https://push2.eastmoney.com';
const DEFAULT_KLINE_ORIGIN = 'https://push2his.eastmoney.com';

const SNAPSHOT_FIELDS = [
  'f43', // lastPrice
  'f44', // high
  'f45', // low
  'f46', // open
  'f47', // volume (lots for CN, shares for HK)
  'f48', // turnover amount
  'f50', // volumeRatio
  'f55', // eps
  'f57', // code
  'f58', // name
  'f60', // prevClose
  'f84', // totalShares
  'f85', // circulatingShares
  'f86', // timestamp (epoch seconds)
  'f92', // bps
  'f108', // epsTtm
  'f116', // totalMarketValue
  'f126', // dpsRate (%)
  'f135', // main/large inflow
  'f136', // main/large outflow
  'f144', // small inflow
  'f145', // small outflow
  'f147', // medium inflow
  'f148', // medium outflow
  'f162', // dynamic PE
  'f164', // PE (TTM)
  'f167', // PB
  'f168', // turnoverRate (%)
  'f169', // change
  'f170', // changePercent (%)
  'f171', // amplitude (%)
  'f250', // ytdChangeRate (%)
].join(',');

const KLT_BY_PERIOD: Record<ParsedKlineRequest['period'], number> = {
  '1m': 1,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '1d': 101,
  '1w': 102,
  '1M': 103,
};

const ABORTED: ProviderError = { code: 'ABORTED', message: 'Request aborted' };
const UNSUPPORTED: ProviderError = {
  code: 'UNSUPPORTED_CAPABILITY',
  message: 'Eastmoney does not provide this capability',
};

export type EastmoneyFetch = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface EastmoneyConfig {
  /** Optional custom HTTPS origin override for quote/trends endpoints. */
  getEndpoint?: () => Promise<string | undefined> | string | undefined;
  /** Injectable fetch implementation for deterministic offline tests. */
  fetchImpl?: EastmoneyFetch;
  /** Result cache override. */
  cache?: TtlCache<ProviderResult<unknown>>;
  /** Shared raw snapshot cache override (coalesces quote/profile/valuation/flow). */
  snapshotCache?: TtlCache<Record<string, unknown>>;
}

class ProviderHttpError extends Error {
  readonly providerError: ProviderError;
  constructor(providerError: ProviderError) {
    super(providerError.message);
    this.name = 'ProviderHttpError';
    this.providerError = providerError;
  }
}

export class EastmoneyFinancialDataProvider implements FinancialDataProvider {
  readonly kind = 'financial-data' as const;
  readonly id = EASTMONEY_PROVIDER_ID;
  readonly name = EASTMONEY_PROVIDER_NAME;
  readonly dataAccess = 'delayed' as const;
  readonly credentialRequirement = 'none' as const;

  private readonly fetchImpl: EastmoneyFetch;
  private readonly getEndpoint?: () => Promise<string | undefined> | string | undefined;
  private readonly cache: TtlCache<ProviderResult<unknown>>;
  private readonly snapshotCache: TtlCache<Record<string, unknown>>;

  constructor(config: EastmoneyConfig = {}) {
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.getEndpoint = config.getEndpoint;
    this.cache = config.cache ?? new TtlCache<ProviderResult<unknown>>({ ttlMs: 30_000 });
    this.snapshotCache =
      config.snapshotCache ?? new TtlCache<Record<string, unknown>>({ ttlMs: 15_000 });
  }

  async status(): Promise<ProviderHealth> {
    return {
      status: 'connected',
      lastCheck: Date.now(),
      message: 'No API key required. Public CN/HK market data for personal research.',
      permissions: [...PERMISSIONS],
    };
  }

  capabilities(): CapabilityId[] {
    return [...CAPABILITIES];
  }

  markets(): Market[] {
    return [...CN_HK_MARKETS];
  }

  clearCache(): void {
    this.cache.clear();
    this.snapshotCache.clear();
  }

  async execute<T>(
    capabilityId: CapabilityId,
    input: unknown,
    signal?: AbortSignal
  ): Promise<ProviderResult<T>> {
    if (signal?.aborted) return { ok: false, error: ABORTED };
    if (!CAPABILITIES.includes(capabilityId)) return { ok: false, error: UNSUPPORTED };

    if (capabilityId === 'research.events') {
      return this.executeCalendarEvents<T>(input, signal);
    }

    const rawCallerSymbol = readInputSymbol(input);
    const bound = bindCnHkInput(input, EASTMONEY_PROVIDER_ID);
    if (!bound.ok) return { ok: false, error: bound.error };
    const candidate = (bound.symbol || rawCallerSymbol || '').trim();
    if (!candidate) {
      return { ok: false, error: { code: 'INVALID_INPUT', message: 'A stock symbol is required' } };
    }

    const parsed = parseCnHkSymbol(candidate, rawCallerSymbol);
    if (!parsed) {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_CAPABILITY',
          message: 'Eastmoney in Folio serves China A-share (SH/SZ) and Hong Kong (HK) symbols only.',
        },
      };
    }

    if (capabilityId === 'market.kline' && !readCnHkKlineOptions(input)) {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_CAPABILITY',
          message: 'Unsupported K-line period for Eastmoney.',
        },
      };
    }

    const cacheKey = buildCacheKey(capabilityId, bound.instrumentId ?? parsed.displaySymbol, input);
    const cached = this.cache.get(cacheKey);
    if (cached) return cached as ProviderResult<T>;

    try {
      const result = await this.fetchAndMap(capabilityId, parsed, input, signal);
      const stamped = stampProviderResult(result, bound.instrumentId);
      if (stamped.ok) this.cache.set(cacheKey, stamped);
      return stamped as ProviderResult<T>;
    } catch (error) {
      if (
        signal?.aborted &&
        signal.reason instanceof DOMException &&
        signal.reason.name === 'TimeoutError'
      ) {
        return {
          ok: false,
          error: { code: 'TIMEOUT', message: 'Eastmoney request timed out.', retryable: true },
        };
      }
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return { ok: false, error: ABORTED };
      }
      if (error instanceof ProviderHttpError) {
        return { ok: false, error: error.providerError };
      }
      return {
        ok: false,
        error: { code: 'NETWORK_ERROR', message: 'Could not reach Eastmoney.', retryable: true },
      };
    }
  }

  private async resolveQuoteOrigin(): Promise<string> {
    const custom = await this.getEndpoint?.();
    if (typeof custom === 'string' && custom.trim().startsWith('https://')) {
      return custom.trim().replace(/\/+$/, '');
    }
    return DEFAULT_QUOTE_ORIGIN;
  }

  private async resolveKlineOrigin(): Promise<string> {
    const custom = await this.getEndpoint?.();
    if (typeof custom === 'string' && custom.trim().startsWith('https://')) {
      return custom.trim().replace(/\/+$/, '');
    }
    return DEFAULT_KLINE_ORIGIN;
  }

  private async executeCalendarEvents<T>(
    input: unknown,
    signal?: AbortSignal
  ): Promise<ProviderResult<T>> {
    const req = isRecord(input) ? input : {};
    const rawEventType = req.eventType ?? 'financial';
    if (!isSupportedEastmoneyEventType(rawEventType)) {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_CAPABILITY',
          message: `Eastmoney calendar supports financial, report, and dividend events (received "${String(rawEventType)}").`,
        },
      };
    }

    const symbols = Array.isArray(req.symbols)
      ? req.symbols.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      : undefined;
    const cacheKey = `research.events:${rawEventType}:${(symbols ?? []).join(',')}:${String(req.start ?? '')}:${String(req.end ?? '')}:${String(req.count ?? '')}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached as ProviderResult<T>;

    try {
      const customOrigin = await this.getEndpoint?.();
      const cleanCustom =
        typeof customOrigin === 'string' && customOrigin.trim().startsWith('https://')
          ? customOrigin.trim().replace(/\/+$/, '')
          : undefined;

      const events = await fetchEastmoneyCalendarEvents({
        eventType: rawEventType,
        symbols,
        start: req.start,
        end: req.end,
        count: req.count,
        ...(cleanCustom
          ? { datacenterOrigin: cleanCustom, datacenterWebOrigin: cleanCustom }
          : {}),
        fetchJson: (u, s) => this.fetchJson(u, s),
        signal,
      });
      const result: ProviderResult<unknown> = {
        ok: true,
        data: events,
        provenance: provenance(),
      };
      this.cache.set(cacheKey, result);
      return result as ProviderResult<T>;
    } catch (error) {
      if (
        signal?.aborted &&
        signal.reason instanceof DOMException &&
        signal.reason.name === 'TimeoutError'
      ) {
        return {
          ok: false,
          error: { code: 'TIMEOUT', message: 'Eastmoney request timed out.', retryable: true },
        };
      }
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return { ok: false, error: ABORTED };
      }
      if (error instanceof ProviderHttpError) {
        return { ok: false, error: error.providerError };
      }
      return {
        ok: false,
        error: { code: 'NETWORK_ERROR', message: 'Could not reach Eastmoney.', retryable: true },
      };
    }
  }

  private async fetchSnapshot(
    parsed: ParsedCnHkSymbol,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    const hit = this.snapshotCache.get(parsed.eastmoneySecid);
    if (hit) return hit;

    const origin = await this.resolveQuoteOrigin();
    const url = `${origin}/api/qt/stock/get?invt=2&fltt=2&fields=${SNAPSHOT_FIELDS}&secid=${encodeURIComponent(parsed.eastmoneySecid)}`;
    const body = await this.fetchJson(url, signal);
    const data = isRecord(body.data) ? body.data : null;
    if (!data) {
      throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No data found for this symbol.' });
    }
    this.snapshotCache.set(parsed.eastmoneySecid, data);
    return data;
  }

  private async fetchJson(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          Referer: 'https://quote.eastmoney.com/',
        },
        redirect: 'follow',
        signal,
      });
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      throw new ProviderHttpError({
        code: 'NETWORK_ERROR',
        message: 'Could not reach Eastmoney.',
        retryable: true,
      });
    }

    if (!response.ok) {
      throw new ProviderHttpError(mapHttpStatus(response.status));
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ProviderHttpError({
        code: 'PARSE_FAILURE',
        message: 'Unexpected response format from Eastmoney.',
      });
    }
    if (!isRecord(parsed)) {
      throw new ProviderHttpError({
        code: 'PARSE_FAILURE',
        message: 'Unexpected response format from Eastmoney.',
      });
    }
    return parsed;
  }

  private async fetchText(
    url: string,
    signal?: AbortSignal,
    referer = 'https://quote.eastmoney.com/'
  ): Promise<string> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: {
          Accept: '*/*',
          'User-Agent': USER_AGENT,
          Referer: referer,
        },
        redirect: 'follow',
        signal,
      });
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      throw new ProviderHttpError({
        code: 'NETWORK_ERROR',
        message: 'Could not reach Eastmoney.',
        retryable: true,
      });
    }
    if (!response.ok) {
      throw new ProviderHttpError(mapHttpStatus(response.status));
    }
    return response.text();
  }

  private async fetchAndMap(
    capabilityId: CapabilityId,
    parsed: ParsedCnHkSymbol,
    input: unknown,
    signal?: AbortSignal
  ): Promise<ProviderResult<unknown>> {
    switch (capabilityId) {
      case 'market.quote': {
        const snap = await this.fetchSnapshot(parsed, signal);
        const quote = mapSnapshotToQuote(parsed, snap);
        return { ok: true, data: quote, provenance: provenance(quote.timestamp * 1000) };
      }
      case 'company.profile': {
        const snap = await this.fetchSnapshot(parsed, signal);
        const profile = mapSnapshotToProfile(parsed, snap);
        const ts = epochSeconds(snap.f86);
        return { ok: true, data: profile, provenance: provenance(ts ? ts * 1000 : undefined) };
      }
      case 'company.valuation': {
        const snap = await this.fetchSnapshot(parsed, signal);
        const index = mapSnapshotToValuation(parsed, snap);
        const ts = epochSeconds(snap.f86);
        return { ok: true, data: index, provenance: provenance(ts ? ts * 1000 : undefined) };
      }
      case 'market.capitalFlow': {
        const snap = await this.fetchSnapshot(parsed, signal);
        const flow = mapSnapshotToCapitalFlow(parsed, snap);
        return { ok: true, data: flow, provenance: provenance(flow.timestamp * 1000) };
      }
      case 'market.kline': {
        const options = readCnHkKlineOptions(input);
        if (!options) return { ok: false, error: UNSUPPORTED };
        const origin = await this.resolveKlineOrigin();
        const klt = KLT_BY_PERIOD[options.period];
        const url = `${origin}/api/qt/stock/kline/get?secid=${encodeURIComponent(parsed.eastmoneySecid)}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57&klt=${klt}&fqt=1&end=20500101&lmt=${options.count}`;
        const body = await this.fetchJson(url, signal);
        const klines = mapKlines(parsed, body).slice(-options.count);
        const latest = klines.at(-1);
        return {
          ok: true,
          data: klines,
          provenance: provenance(latest ? latest.timestamp * 1000 : undefined),
        };
      }
      case 'market.intraday': {
        const origin = await this.resolveQuoteOrigin();
        const url = `${origin}/api/qt/stock/trends2/get?secid=${encodeURIComponent(parsed.eastmoneySecid)}&fields1=f1,f2,f3,f4,f5,f6,f7,f8&fields2=f51,f52,f53,f54,f55,f56,f57,f58&iscr=0&ndays=1`;
        const body = await this.fetchJson(url, signal);
        const intraday = mapIntraday(parsed, body);
        const latest = intraday.at(-1);
        return {
          ok: true,
          data: intraday,
          provenance: provenance(latest ? latest.timestamp * 1000 : undefined),
        };
      }
      case 'research.news': {
        const customOrigin = await this.getEndpoint?.();
        const cleanCustom =
          typeof customOrigin === 'string' && customOrigin.trim().startsWith('https://')
            ? customOrigin.trim().replace(/\/+$/, '')
            : undefined;
        // Best-effort stock name enrichment from cached snapshot (or optional instrument name).
        const cachedSnap = this.snapshotCache.get(parsed.eastmoneySecid);
        const snapName =
          typeof cachedSnap?.f58 === 'string' && cachedSnap.f58.trim() !== ''
            ? cachedSnap.f58.trim()
            : isRecord(input) &&
                isRecord(input.instrument) &&
                typeof input.instrument.name === 'string'
              ? input.instrument.name.trim()
              : undefined;
        const news = await fetchEastmoneyNews({
          parsed,
          stockName: snapName,
          ...(cleanCustom ? { anoticeOrigin: cleanCustom, searchOrigin: cleanCustom } : {}),
          fetchJson: (u, s) => this.fetchJson(u, s),
          fetchText: (u, s, ref) => this.fetchText(u, s, ref),
          signal,
        });
        const latest = news[0];
        return {
          ok: true,
          data: news,
          provenance: provenance(latest ? latest.timestamp * 1000 : undefined),
        };
      }
      case 'company.financials': {
        const customOrigin = await this.getEndpoint?.();
        const cleanCustom =
          typeof customOrigin === 'string' && customOrigin.trim().startsWith('https://')
            ? customOrigin.trim().replace(/\/+$/, '')
            : undefined;
        const kind = isRecord(input) ? input.kind : undefined;
        const reportPeriod = isRecord(input) ? input.report : undefined;
        const report = await fetchEastmoneyFinancialReport({
          parsed,
          kind,
          report: reportPeriod,
          ...(cleanCustom ? { datacenterOrigin: cleanCustom } : {}),
          fetchJson: (u, s) => this.fetchJson(u, s),
          signal,
        });
        if (!report) {
          throw new ProviderHttpError({
            code: 'NOT_FOUND',
            message: 'No financial statement data found for this symbol.',
          });
        }
        const latestFpEnd = latestStatementTimestampSeconds(report);
        return {
          ok: true,
          data: report,
          provenance: provenance(latestFpEnd ? latestFpEnd * 1000 : undefined),
        };
      }
      case 'company.ratings': {
        const customOrigin = await this.getEndpoint?.();
        const cleanCustom =
          typeof customOrigin === 'string' && customOrigin.trim().startsWith('https://')
            ? customOrigin.trim().replace(/\/+$/, '')
            : undefined;
        const rating = await fetchEastmoneyInstitutionRating({
          parsed,
          ...(cleanCustom
            ? {
                datacenterOrigin: cleanCustom,
                emwebOrigin: cleanCustom,
                reportApiOrigin: cleanCustom,
              }
            : {}),
          fetchJson: (u, s) => this.fetchJson(u, s),
          signal,
        });
        if (!rating) {
          throw new ProviderHttpError({
            code: 'NOT_FOUND',
            message: 'No institutional rating coverage found for this symbol.',
          });
        }
        return {
          ok: true,
          data: rating,
          provenance: provenance(rating.updatedAt ? rating.updatedAt * 1000 : undefined),
        };
      }
      default:
        return { ok: false, error: UNSUPPORTED };
    }
  }
}

function buildCacheKey(capabilityId: CapabilityId, keySymbol: string, input: unknown): string {
  if (capabilityId === 'market.kline') {
    const opts = readCnHkKlineOptions(input);
    return `${capabilityId}:${keySymbol}:${opts?.period ?? '1d'}:${opts?.count ?? 100}`;
  }
  if (capabilityId === 'company.financials') {
    const kind = isRecord(input) && typeof input.kind === 'string' ? input.kind : 'ALL';
    const rpt = isRecord(input) && typeof input.report === 'string' ? input.report : 'qf';
    return `${capabilityId}:${keySymbol}:${kind}:${rpt}`;
  }
  return `${capabilityId}:${keySymbol}`;
}

function latestStatementTimestampSeconds(report: {
  statements: {
    IS?: { indicators: Array<{ accounts: Array<{ values: Array<{ fpEnd: number }> }> }> };
    BS?: { indicators: Array<{ accounts: Array<{ values: Array<{ fpEnd: number }> }> }> };
    CF?: { indicators: Array<{ accounts: Array<{ values: Array<{ fpEnd: number }> }> }> };
  };
}): number | undefined {
  let latest: number | undefined;
  for (const stmt of [report.statements.IS, report.statements.BS, report.statements.CF]) {
    for (const ind of stmt?.indicators ?? []) {
      for (const acc of ind.accounts) {
        const fp = acc.values[0]?.fpEnd;
        if (typeof fp === 'number' && Number.isFinite(fp) && (!latest || fp > latest)) {
          latest = fp;
        }
      }
    }
  }
  return latest;
}

function mapHttpStatus(status: number): ProviderError {
  if (status === 404) return { code: 'NOT_FOUND', message: 'No data found for this symbol.' };
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      message: 'Eastmoney rate limit reached. Try again shortly.',
      retryable: true,
    };
  }
  return {
    code: status >= 500 ? 'UPSTREAM_ERROR' : 'UNKNOWN',
    message: 'Eastmoney returned an error.',
    retryable: status >= 500,
  };
}

function finite(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '-') return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function positiveFinite(value: unknown): number | undefined {
  const n = finite(value);
  return n !== undefined && n > 0 ? n : undefined;
}

function epochSeconds(value: unknown): number | undefined {
  const n = finite(value);
  if (n === undefined || n <= 0) return undefined;
  return Math.floor(n > 1e12 ? n / 1000 : n);
}

function roundTo(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function mapSnapshotToQuote(parsed: ParsedCnHkSymbol, snap: Record<string, unknown>): Quote {
  const prevClose = positiveFinite(snap.f60);
  const lastPrice = positiveFinite(snap.f43) ?? prevClose;
  if (lastPrice === undefined || prevClose === undefined) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No quote data found for this symbol.' });
  }
  const open = positiveFinite(snap.f46) ?? lastPrice;
  const high = positiveFinite(snap.f44) ?? lastPrice;
  const low = positiveFinite(snap.f45) ?? lastPrice;
  const rawVol = finite(snap.f47) ?? 0;
  const volume = Math.max(0, Math.round(rawVol * parsed.volumeLotMultiplier));
  const change = finite(snap.f169) ?? roundTo(lastPrice - prevClose, 4);
  const changePercent =
    finite(snap.f170) ?? (prevClose > 0 ? roundTo(((lastPrice - prevClose) / prevClose) * 100, 2) : 0);
  const timestamp = epochSeconds(snap.f86) ?? Math.floor(Date.now() / 1000);

  return {
    symbol: parsed.displaySymbol,
    lastPrice,
    change,
    changePercent,
    volume,
    timestamp,
    high,
    low,
    open,
    prevClose,
  };
}

function mapSnapshotToProfile(parsed: ParsedCnHkSymbol, snap: Record<string, unknown>): StaticInfo {
  const name = typeof snap.f58 === 'string' && snap.f58.trim() !== '' ? snap.f58.trim() : '';
  if (!name && positiveFinite(snap.f43) === undefined && positiveFinite(snap.f60) === undefined) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No company profile found for this symbol.' });
  }
  const totalShares = positiveFinite(snap.f84);
  const circulatingShares = positiveFinite(snap.f85);
  const eps = finite(snap.f55);
  const epsTtm = finite(snap.f108);
  const bps = finite(snap.f92);

  return {
    symbol: parsed.displaySymbol,
    name: name || parsed.displaySymbol,
    exchange: parsed.exchange,
    currency: parsed.currency,
    ...(parsed.market === 'CN' ? { lotSize: 100 } : {}),
    ...(totalShares !== undefined ? { totalShares } : {}),
    ...(circulatingShares !== undefined ? { circulatingShares } : {}),
    ...(eps !== undefined ? { eps } : {}),
    ...(epsTtm !== undefined ? { epsTtm } : {}),
    ...(bps !== undefined ? { bps } : {}),
  };
}

function mapSnapshotToValuation(parsed: ParsedCnHkSymbol, snap: Record<string, unknown>): CalcIndex {
  if (positiveFinite(snap.f43) === undefined && positiveFinite(snap.f60) === undefined) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No valuation data found for this symbol.' });
  }
  const pe = finite(snap.f164) ?? finite(snap.f162);
  const pb = finite(snap.f167);
  const dpsRate = finite(snap.f126);
  const totalMarketValue = positiveFinite(snap.f116);
  const turnoverRate = finite(snap.f168);
  const ytdChangeRate = finite(snap.f250);
  const volumeRatio = finite(snap.f50);
  const amplitude = finite(snap.f171);

  return {
    symbol: parsed.displaySymbol,
    ...(pe !== undefined ? { pe } : {}),
    ...(pb !== undefined ? { pb } : {}),
    ...(dpsRate !== undefined ? { dpsRate } : {}),
    ...(totalMarketValue !== undefined ? { totalMarketValue } : {}),
    ...(turnoverRate !== undefined ? { turnoverRate } : {}),
    ...(ytdChangeRate !== undefined ? { ytdChangeRate } : {}),
    ...(volumeRatio !== undefined ? { volumeRatio } : {}),
    ...(amplitude !== undefined ? { amplitude } : {}),
  };
}

function mapSnapshotToCapitalFlow(parsed: ParsedCnHkSymbol, snap: Record<string, unknown>): CapitalFlow {
  const fields = [snap.f135, snap.f136, snap.f144, snap.f145, snap.f147, snap.f148];
  const anyPresent = fields.some((field) => finite(field) !== undefined);
  if (!anyPresent) {
    throw new ProviderHttpError({
      code: 'NOT_FOUND',
      message: 'No intraday capital-flow data available for this symbol.',
    });
  }
  const nonNeg = (v: unknown): number => Math.max(0, finite(v) ?? 0);
  const timestamp = epochSeconds(snap.f86) ?? Math.floor(Date.now() / 1000);

  return {
    symbol: parsed.displaySymbol,
    timestamp,
    capitalIn: {
      large: nonNeg(snap.f135),
      medium: nonNeg(snap.f147),
      small: nonNeg(snap.f144),
    },
    capitalOut: {
      large: nonNeg(snap.f136),
      medium: nonNeg(snap.f148),
      small: nonNeg(snap.f145),
    },
  };
}

function mapKlines(parsed: ParsedCnHkSymbol, body: Record<string, unknown>): Kline[] {
  const data = isRecord(body.data) ? body.data : null;
  const rows = data && Array.isArray(data.klines) ? data.klines : null;
  if (!rows) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No K-line data found for this symbol.' });
  }
  const bars: Kline[] = [];
  for (const row of rows) {
    if (typeof row !== 'string') continue;
    // Format: "date,open,close,high,low,volume,amount"
    const cols = row.split(',');
    if (cols.length < 6) continue;
    const timestamp = parseCnHkTimestamp(cols[0]);
    const open = finite(cols[1]);
    const close = finite(cols[2]);
    const high = finite(cols[3]);
    const low = finite(cols[4]);
    const rawVol = finite(cols[5]);
    if (
      timestamp === undefined ||
      open === undefined ||
      close === undefined ||
      high === undefined ||
      low === undefined
    ) {
      continue;
    }
    bars.push({
      symbol: parsed.displaySymbol,
      timestamp,
      open,
      high,
      low,
      close,
      volume: Math.max(0, Math.round((rawVol ?? 0) * parsed.volumeLotMultiplier)),
    });
  }
  bars.sort((a, b) => a.timestamp - b.timestamp);
  return bars;
}

function mapIntraday(parsed: ParsedCnHkSymbol, body: Record<string, unknown>): IntradayData[] {
  const data = isRecord(body.data) ? body.data : null;
  const rows = data && Array.isArray(data.trends) ? data.trends : null;
  if (!rows) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No intraday data found for this symbol.' });
  }
  const points: IntradayData[] = [];
  for (const row of rows) {
    if (typeof row !== 'string') continue;
    // Format: "YYYY-MM-DD HH:mm,open,close,high,low,volume,amount,avgPrice"
    const cols = row.split(',');
    if (cols.length < 6) continue;
    const timestamp = parseCnHkTimestamp(cols[0]);
    const price = finite(cols[2]);
    const rawVol = finite(cols[5]);
    if (timestamp === undefined || price === undefined) continue;
    points.push({
      symbol: parsed.displaySymbol,
      timestamp,
      price,
      volume: Math.max(0, Math.round((rawVol ?? 0) * parsed.volumeLotMultiplier)),
    });
  }
  points.sort((a, b) => a.timestamp - b.timestamp);
  return points;
}

function provenance(marketTime?: number): ProviderProvenance {
  return {
    providerId: EASTMONEY_PROVIDER_ID,
    providerName: EASTMONEY_PROVIDER_NAME,
    fetchedAt: Date.now(),
    ...(marketTime !== undefined ? { marketTime } : {}),
    delayed: true,
    stale: false,
  };
}
