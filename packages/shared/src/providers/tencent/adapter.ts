import type {
  CalcIndex,
  CapabilityId,
  FinancialDataProvider,
  IntradayData,
  Kline,
  Market,
  NewsItem,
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

/**
 * Tencent Finance public market-data adapter for China A-shares (`SH`/`SZ`) and
 * Hong Kong (`HK`) equities. No CLI and no API key required.
 *
 * Serves as the secondary/failover domestic CN/HK provider alongside Eastmoney.
 * Unofficial public HTTP endpoints (`qt.gtimg.cn` / `web.ifzq.gtimg.cn` /
 * `ifzq.gtimg.cn`) intended for personal research use; results carry
 * `delayed: true`.
 */

export const TENCENT_PROVIDER_ID = 'tencent';
export const TENCENT_PROVIDER_NAME = 'Tencent Finance';

const CAPABILITIES: readonly CapabilityId[] = [
  'market.quote',
  'market.kline',
  'market.intraday',
  'company.profile',
  'company.valuation',
  'research.news',
];

const PERMISSIONS: readonly ProviderPermission[] = [
  { id: 'cn-quotes', label: 'China A-share quotes & valuation', granted: true },
  { id: 'hk-quotes', label: 'Hong Kong quotes & valuation', granted: true },
];

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const DEFAULT_QT_ORIGIN = 'https://qt.gtimg.cn';
const DEFAULT_WEB_KLINE_ORIGIN = 'https://web.ifzq.gtimg.cn';
const DEFAULT_MKLINE_ORIGIN = 'https://ifzq.gtimg.cn';
const DEFAULT_NEWS_ORIGIN = 'https://proxy.finance.qq.com';

const MINUTE_PERIOD_MAP: Partial<Record<ParsedKlineRequest['period'], string>> = {
  '1m': 'm1',
  '5m': 'm5',
  '15m': 'm15',
  '30m': 'm30',
  '1h': 'm60',
};

const DAY_PERIOD_MAP: Partial<Record<ParsedKlineRequest['period'], 'day' | 'week' | 'month'>> = {
  '1d': 'day',
  '1w': 'week',
  '1M': 'month',
};

const ABORTED: ProviderError = { code: 'ABORTED', message: 'Request aborted' };
const UNSUPPORTED: ProviderError = {
  code: 'UNSUPPORTED_CAPABILITY',
  message: 'Tencent Finance does not provide this capability',
};

export type TencentFetch = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface TencentConfig {
  /** Optional custom HTTPS origin override for quote requests. */
  getEndpoint?: () => Promise<string | undefined> | string | undefined;
  /** Injectable fetch implementation for deterministic offline tests. */
  fetchImpl?: TencentFetch;
  /** Result cache override. */
  cache?: TtlCache<ProviderResult<unknown>>;
  /** Shared raw `qt` fields cache override (coalesces quote/profile/valuation). */
  snapshotCache?: TtlCache<string[]>;
}

class ProviderHttpError extends Error {
  readonly providerError: ProviderError;
  constructor(providerError: ProviderError) {
    super(providerError.message);
    this.name = 'ProviderHttpError';
    this.providerError = providerError;
  }
}

export class TencentFinancialDataProvider implements FinancialDataProvider {
  readonly kind = 'financial-data' as const;
  readonly id = TENCENT_PROVIDER_ID;
  readonly name = TENCENT_PROVIDER_NAME;
  readonly dataAccess = 'delayed' as const;
  readonly credentialRequirement = 'none' as const;

  private readonly fetchImpl: TencentFetch;
  private readonly getEndpoint?: () => Promise<string | undefined> | string | undefined;
  private readonly cache: TtlCache<ProviderResult<unknown>>;
  private readonly snapshotCache: TtlCache<string[]>;

  constructor(config: TencentConfig = {}) {
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.getEndpoint = config.getEndpoint;
    this.cache = config.cache ?? new TtlCache<ProviderResult<unknown>>({ ttlMs: 30_000 });
    this.snapshotCache = config.snapshotCache ?? new TtlCache<string[]>({ ttlMs: 15_000 });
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

    const rawCallerSymbol = readInputSymbol(input);
    const bound = bindCnHkInput(input, TENCENT_PROVIDER_ID);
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
          message: 'Tencent Finance in Folio serves China A-share (SH/SZ) and Hong Kong (HK) symbols only.',
        },
      };
    }

    if (capabilityId === 'market.kline') {
      const options = readCnHkKlineOptions(input);
      if (!options) {
        return {
          ok: false,
          error: {
            code: 'UNSUPPORTED_CAPABILITY',
            message: 'Unsupported K-line period for Tencent Finance.',
          },
        };
      }
      // Tencent minute K-line endpoint serves CN symbols only; HK supports day/week/month.
      if (parsed.market === 'HK' && MINUTE_PERIOD_MAP[options.period]) {
        return {
          ok: false,
          error: {
            code: 'UNSUPPORTED_CAPABILITY',
            message: 'Tencent Finance provides daily/weekly/monthly candles only for Hong Kong listings.',
          },
        };
      }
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
          error: { code: 'TIMEOUT', message: 'Tencent Finance request timed out.', retryable: true },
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
        error: { code: 'NETWORK_ERROR', message: 'Could not reach Tencent Finance.', retryable: true },
      };
    }
  }

  private async resolveOrigin(defaultOrigin: string): Promise<string> {
    const custom = await this.getEndpoint?.();
    if (typeof custom === 'string' && custom.trim().startsWith('https://')) {
      return custom.trim().replace(/\/+$/, '');
    }
    return defaultOrigin;
  }

  private async fetchQtFields(parsed: ParsedCnHkSymbol, signal?: AbortSignal): Promise<string[]> {
    const hit = this.snapshotCache.get(parsed.tencentCode);
    if (hit) return hit;

    const origin = await this.resolveOrigin(DEFAULT_QT_ORIGIN);
    const url = `${origin}/q=${encodeURIComponent(parsed.tencentCode)}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Referer: 'https://gu.qq.com/',
        },
        redirect: 'follow',
        signal,
      });
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      throw new ProviderHttpError({
        code: 'NETWORK_ERROR',
        message: 'Could not reach Tencent Finance.',
        retryable: true,
      });
    }

    if (!response.ok) {
      throw new ProviderHttpError(mapHttpStatus(response.status));
    }

    const bytes = await response.arrayBuffer();
    const decoded = decodeTencentBuffer(bytes, response.headers.get('content-type'));
    if (decoded.includes('v_pv_none_match')) {
      throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No data found for this symbol.' });
    }
    const match = /="([^"]*)";?/.exec(decoded);
    if (!match || !match[1]) {
      throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No data found for this symbol.' });
    }
    const fields = match[1].split('~');
    if (fields.length < 35) {
      throw new ProviderHttpError({
        code: 'PARSE_FAILURE',
        message: 'Unexpected quote payload from Tencent Finance.',
      });
    }
    this.snapshotCache.set(parsed.tencentCode, fields);
    return fields;
  }

  private async fetchJson(url: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
          Referer: 'https://gu.qq.com/',
        },
        redirect: 'follow',
        signal,
      });
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) throw error;
      throw new ProviderHttpError({
        code: 'NETWORK_ERROR',
        message: 'Could not reach Tencent Finance.',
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
        message: 'Unexpected response format from Tencent Finance.',
      });
    }
    if (!isRecord(parsed)) {
      throw new ProviderHttpError({
        code: 'PARSE_FAILURE',
        message: 'Unexpected response format from Tencent Finance.',
      });
    }
    return parsed;
  }

  private async fetchAndMap(
    capabilityId: CapabilityId,
    parsed: ParsedCnHkSymbol,
    input: unknown,
    signal?: AbortSignal
  ): Promise<ProviderResult<unknown>> {
    switch (capabilityId) {
      case 'market.quote': {
        const fields = await this.fetchQtFields(parsed, signal);
        const quote = mapQtToQuote(parsed, fields);
        return { ok: true, data: quote, provenance: provenance(quote.timestamp * 1000) };
      }
      case 'company.profile': {
        const fields = await this.fetchQtFields(parsed, signal);
        const profile = mapQtToProfile(parsed, fields);
        const ts = parseCnHkTimestamp(fields[30] ?? '');
        return { ok: true, data: profile, provenance: provenance(ts ? ts * 1000 : undefined) };
      }
      case 'company.valuation': {
        const fields = await this.fetchQtFields(parsed, signal);
        const index = mapQtToValuation(parsed, fields);
        const ts = parseCnHkTimestamp(fields[30] ?? '');
        return { ok: true, data: index, provenance: provenance(ts ? ts * 1000 : undefined) };
      }
      case 'market.kline': {
        const options = readCnHkKlineOptions(input);
        if (!options) return { ok: false, error: UNSUPPORTED };
        const minuteCode = MINUTE_PERIOD_MAP[options.period];
        if (minuteCode) {
          const origin = await this.resolveOrigin(DEFAULT_MKLINE_ORIGIN);
          const url = `${origin}/appstock/app/kline/mkline?param=${encodeURIComponent(parsed.tencentCode)},${minuteCode},,${options.count}`;
          const body = await this.fetchJson(url, signal);
          const klines = mapTencentKlines(parsed, body, [minuteCode]).slice(-options.count);
          const latest = klines.at(-1);
          return {
            ok: true,
            data: klines,
            provenance: provenance(latest ? latest.timestamp * 1000 : undefined),
          };
        }
        const dayPeriod = DAY_PERIOD_MAP[options.period];
        if (!dayPeriod) return { ok: false, error: UNSUPPORTED };
        const origin = await this.resolveOrigin(DEFAULT_WEB_KLINE_ORIGIN);
        const endpointPath =
          parsed.market === 'HK' ? '/appstock/app/hkfqkline/get' : '/appstock/app/fqkline/get';
        const url = `${origin}${endpointPath}?param=${encodeURIComponent(parsed.tencentCode)},${dayPeriod},,,${options.count},qfq`;
        const body = await this.fetchJson(url, signal);
        const klines = mapTencentKlines(parsed, body, [`qfq${dayPeriod}`, dayPeriod]).slice(
          -options.count
        );
        const latest = klines.at(-1);
        return {
          ok: true,
          data: klines,
          provenance: provenance(latest ? latest.timestamp * 1000 : undefined),
        };
      }
      case 'market.intraday': {
        const origin = await this.resolveOrigin(DEFAULT_WEB_KLINE_ORIGIN);
        const endpointPath =
          parsed.market === 'HK' ? '/appstock/app/hkMinute/query' : '/appstock/app/minute/query';
        const url = `${origin}${endpointPath}?code=${encodeURIComponent(parsed.tencentCode)}`;
        const body = await this.fetchJson(url, signal);
        const intraday = mapTencentIntraday(parsed, body);
        const latest = intraday.at(-1);
        return {
          ok: true,
          data: intraday,
          provenance: provenance(latest ? latest.timestamp * 1000 : undefined),
        };
      }
      case 'research.news': {
        const origin = await this.resolveOrigin(DEFAULT_NEWS_ORIGIN);
        const newsUrl = `${origin}/ifzqgtimg/appstock/news/info/search?symbol=${encodeURIComponent(parsed.tencentCode)}&page=1&n=12&type=2`;
        const noticeUrl = `${origin}/ifzqgtimg/appstock/news/info/search?symbol=${encodeURIComponent(parsed.tencentCode)}&page=1&n=8&type=0`;
        const settled = await Promise.allSettled([
          this.fetchJson(newsUrl, signal),
          this.fetchJson(noticeUrl, signal),
        ]);
        const fulfilled = settled
          .filter((r): r is PromiseFulfilledResult<Record<string, unknown>> => r.status === 'fulfilled')
          .map((r) => r.value);
        if (fulfilled.length === 0) {
          const firstRejected = settled.find(
            (r): r is PromiseRejectedResult => r.status === 'rejected'
          );
          throw firstRejected?.reason ?? new ProviderHttpError({
            code: 'NETWORK_ERROR',
            message: 'Could not reach Tencent Finance news.',
            retryable: true,
          });
        }
        const news = mapTencentNews(parsed, fulfilled);
        const latest = news[0];
        return {
          ok: true,
          data: news,
          provenance: provenance(latest ? latest.timestamp * 1000 : undefined),
        };
      }
      default:
        return { ok: false, error: UNSUPPORTED };
    }
  }
}

function decodeTencentBuffer(buffer: ArrayBuffer, contentType?: string | null): string {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('gbk') || ct.includes('gb18030') || ct.includes('gb2312')) {
    return new TextDecoder('gb18030').decode(buffer);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('gb18030').decode(buffer);
  }
}

function buildCacheKey(capabilityId: CapabilityId, keySymbol: string, input: unknown): string {
  if (capabilityId === 'market.kline') {
    const opts = readCnHkKlineOptions(input);
    return `${capabilityId}:${keySymbol}:${opts?.period ?? '1d'}:${opts?.count ?? 100}`;
  }
  return `${capabilityId}:${keySymbol}`;
}

function mapHttpStatus(status: number): ProviderError {
  if (status === 404) return { code: 'NOT_FOUND', message: 'No data found for this symbol.' };
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      message: 'Tencent Finance rate limit reached. Try again shortly.',
      retryable: true,
    };
  }
  return {
    code: status >= 500 ? 'UPSTREAM_ERROR' : 'UNKNOWN',
    message: 'Tencent Finance returned an error.',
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

function roundTo(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function mapQtToQuote(parsed: ParsedCnHkSymbol, f: string[]): Quote {
  const prevClose = positiveFinite(f[4]);
  const lastPrice = positiveFinite(f[3]) ?? prevClose;
  if (lastPrice === undefined || prevClose === undefined) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No quote data found for this symbol.' });
  }
  const open = positiveFinite(f[5]) ?? lastPrice;
  const high = positiveFinite(f[33]) ?? lastPrice;
  const low = positiveFinite(f[34]) ?? lastPrice;
  const rawVol = finite(f[6]) ?? 0;
  const volume = Math.max(0, Math.round(rawVol * parsed.volumeLotMultiplier));
  const change = finite(f[31]) ?? roundTo(lastPrice - prevClose, 4);
  const changePercent =
    finite(f[32]) ?? (prevClose > 0 ? roundTo(((lastPrice - prevClose) / prevClose) * 100, 2) : 0);
  const timestamp = parseCnHkTimestamp(f[30] ?? '') ?? Math.floor(Date.now() / 1000);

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

function mapQtToProfile(parsed: ParsedCnHkSymbol, f: string[]): StaticInfo {
  const name = (f[1] ?? '').trim();
  if (!name && positiveFinite(f[3]) === undefined && positiveFinite(f[4]) === undefined) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No company profile found for this symbol.' });
  }

  const isHk = parsed.market === 'HK';
  const lotSize = isHk ? positiveFinite(f[60]) : 100;
  // Verified against live CN (`[72]=circulating, [73]=total`) and HK (`[69],[70]=shares`) payloads.
  const circulatingShares = isHk ? positiveFinite(f[69]) : positiveFinite(f[72]);
  const totalShares = isHk ? positiveFinite(f[70]) : positiveFinite(f[73]);

  return {
    symbol: parsed.displaySymbol,
    name: name || parsed.displaySymbol,
    exchange: parsed.exchange,
    currency: parsed.currency,
    ...(lotSize !== undefined ? { lotSize } : {}),
    ...(totalShares !== undefined ? { totalShares } : {}),
    ...(circulatingShares !== undefined ? { circulatingShares } : {}),
  };
}

function mapQtToValuation(parsed: ParsedCnHkSymbol, f: string[]): CalcIndex {
  if (positiveFinite(f[3]) === undefined && positiveFinite(f[4]) === undefined) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No valuation data found for this symbol.' });
  }

  const isHk = parsed.market === 'HK';
  // Tencent reports market value in 100M units (`亿元` / `亿港元`) in slot [45].
  const rawMktCap100M = positiveFinite(f[45]);
  const totalMarketValue = rawMktCap100M !== undefined ? Math.round(rawMktCap100M * 1e8) : undefined;
  const pe = isHk ? (finite(f[57]) ?? finite(f[39])) : (finite(f[39]) ?? finite(f[52]));
  const pb = isHk ? finite(f[58]) : finite(f[46]);
  const dpsRate = isHk ? finite(f[47]) : finite(f[64]);
  const turnoverRate = isHk ? finite(f[59]) : finite(f[38]);
  const volumeRatio = isHk ? finite(f[50]) : finite(f[49]);
  const amplitude = finite(f[43]);

  return {
    symbol: parsed.displaySymbol,
    ...(pe !== undefined ? { pe } : {}),
    ...(pb !== undefined ? { pb } : {}),
    ...(dpsRate !== undefined ? { dpsRate } : {}),
    ...(totalMarketValue !== undefined ? { totalMarketValue } : {}),
    ...(turnoverRate !== undefined ? { turnoverRate } : {}),
    ...(volumeRatio !== undefined ? { volumeRatio } : {}),
    ...(amplitude !== undefined ? { amplitude } : {}),
  };
}

function mapTencentKlines(
  parsed: ParsedCnHkSymbol,
  body: Record<string, unknown>,
  seriesKeys: string[]
): Kline[] {
  const data = isRecord(body.data) ? body.data : null;
  const stockRaw = data ? data[parsed.tencentCode] : undefined;
  const stockNode = isRecord(stockRaw) ? stockRaw : null;
  if (!stockNode) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No K-line data found for this symbol.' });
  }

  let rows: unknown[] | undefined;
  for (const key of seriesKeys) {
    const candidate = stockNode[key];
    if (Array.isArray(candidate)) {
      rows = candidate;
      break;
    }
  }
  if (!rows) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No K-line data found for this symbol.' });
  }

  const bars: Kline[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 6) continue;
    // Format: [dateOrMinute, open, close, high, low, volume, ...]
    const timestamp = typeof row[0] === 'string' ? parseCnHkTimestamp(row[0]) : undefined;
    const open = finite(row[1]);
    const close = finite(row[2]);
    const high = finite(row[3]);
    const low = finite(row[4]);
    const rawVol = finite(row[5]);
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

function mapTencentIntraday(parsed: ParsedCnHkSymbol, body: Record<string, unknown>): IntradayData[] {
  const root = isRecord(body.data) ? body.data : null;
  const stockRaw = root ? root[parsed.tencentCode] : undefined;
  const stockNode = isRecord(stockRaw) ? stockRaw : null;
  const innerRaw = stockNode ? stockNode.data : undefined;
  const inner = isRecord(innerRaw) ? innerRaw : null;
  const rows = inner && Array.isArray(inner.data) ? inner.data : null;
  const dateRaw = inner && typeof inner.date === 'string' ? inner.date.trim() : '';
  if (!rows || !/^\d{8}$/.test(dateRaw)) {
    throw new ProviderHttpError({ code: 'NOT_FOUND', message: 'No intraday data found for this symbol.' });
  }

  // Tencent minute rows carry cumulative session volume ("HHMM price cumVol cumAmount");
  // convert cumulative volume into per-minute delta volume in shares.
  const points: IntradayData[] = [];
  let prevCumVol = 0;
  for (const row of rows) {
    if (typeof row !== 'string') continue;
    const parts = row.trim().split(/\s+/);
    if (parts.length < 3 || !/^\d{4}$/.test(parts[0])) continue;
    const timestamp = parseCnHkTimestamp(`${dateRaw}${parts[0]}`);
    const price = finite(parts[1]);
    const cumVol = finite(parts[2]) ?? prevCumVol;
    if (timestamp === undefined || price === undefined) continue;
    const deltaLotsOrShares = Math.max(0, cumVol - prevCumVol);
    prevCumVol = Math.max(prevCumVol, cumVol);
    points.push({
      symbol: parsed.displaySymbol,
      timestamp,
      price,
      volume: Math.round(deltaLotsOrShares * parsed.volumeLotMultiplier),
    });
  }
  points.sort((a, b) => a.timestamp - b.timestamp);
  return points;
}

function mapTencentNews(
  parsed: ParsedCnHkSymbol,
  bodies: Record<string, unknown>[]
): NewsItem[] {
  const items: NewsItem[] = [];
  const seenUrls = new Set<string>();
  const seenIds = new Set<string>();

  for (const body of bodies) {
    if (body.code !== undefined && body.code !== 0) continue;
    const data = isRecord(body.data) ? body.data : null;
    const rows = data && Array.isArray(data.data) ? data.data : [];
    for (const entry of rows) {
      if (!isRecord(entry)) continue;
      const rawId = typeof entry.id === 'string' && entry.id.trim() !== '' ? entry.id.trim() : '';
      const title =
        typeof entry.title === 'string' ? entry.title.replace(/\s+/g, ' ').trim() : '';
      const timeStr =
        typeof entry.time === 'string' && entry.time.trim() !== ''
          ? entry.time
          : typeof entry.create_time === 'string'
            ? entry.create_time
            : '';
      const timestamp = parseCnHkTimestamp(timeStr);
      if (!title || timestamp === undefined) continue;

      const id = rawId ? `tx-news-${rawId}` : `tx-news-${timestamp}-${items.length}`;
      if (seenIds.has(id)) continue;

      const rawUrl = typeof entry.url === 'string' ? entry.url.trim() : '';
      // Ensure every item has a non-empty, unique URL so retrieval deduplication never collapses distinct notices.
      const url = rawUrl.startsWith('http://')
        ? `https://${rawUrl.slice('http://'.length)}`
        : rawUrl.startsWith('https://')
          ? rawUrl
          : `https://gu.qq.com/${parsed.tencentCode}/notice/${encodeURIComponent(rawId || String(timestamp))}`;
      if (seenUrls.has(url)) continue;

      const src = typeof entry.src === 'string' ? entry.src.trim() : '';
      const typeStr = typeof entry.typeStr === 'string' ? entry.typeStr.trim() : '';
      const rawSummary = typeof entry.summary === 'string' ? entry.summary.trim() : '';
      const badge = src || typeStr;
      const summary = badge && rawSummary ? `[${badge}] ${rawSummary}` : rawSummary || badge;

      seenIds.add(id);
      seenUrls.add(url);
      items.push({
        id,
        title,
        summary,
        url,
        timestamp,
        symbols: [parsed.displaySymbol],
      });
    }
  }

  items.sort((a, b) => b.timestamp - a.timestamp);
  return items.slice(0, 15);
}

function provenance(marketTime?: number): ProviderProvenance {
  return {
    providerId: TENCENT_PROVIDER_ID,
    providerName: TENCENT_PROVIDER_NAME,
    fetchedAt: Date.now(),
    ...(marketTime !== undefined ? { marketTime } : {}),
    delayed: true,
    stale: false,
  };
}
