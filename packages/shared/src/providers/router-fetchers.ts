import {
  summarizeInstrument,
  type MarketSource,
  type AccountAssets,
  type CalcIndex,
  type CashFlowRecord,
  type FinancialProviderRouter,
  type Holding,
  type IntradayData,
  type InstrumentCandidateSummary,
  type Kline,
  type MarketStatus,
  type NewsItem,
  type PortfolioSnapshot,
  type ProviderError,
  type ProviderResult,
  type ProviderProvenance,
  type Quote,
  type StaticInfo,
} from '@finagent/core';
import type {
  CalendarEvent,
  CapitalFlow,
  Depth,
  DividendRecord,
  EpsForecast,
  FinancialReport,
  InstitutionRating,
  MarketTemperature,
  TradeTick,
} from '@finagent/core/market-data';
import type {
  GetCalendarEventsOptions,
  GetCashFlowOptions,
  GetKlineOptions,
} from '@finagent/longbridge-tools';
import { attachResolvedInstrument, type InstrumentQueryResolver } from './instrument.ts';
import type { CapabilityFetchResult } from '../capabilities/fetchers.ts';

/**
 * Normalized failure thrown by the router-backed fetchers. Carries the stable
 * `ProviderError.code` and user-safe `message` so callers can branch on the
 * machine code without importing vendor types.
 */
export class ProviderFetchError extends Error {
  readonly code: string;
  readonly retryable?: boolean;
  /** Present when `code` is `AMBIGUOUS_INSTRUMENT`. */
  readonly candidates?: InstrumentCandidateSummary[];

  constructor(error: ProviderError) {
    super(error.message);
    this.name = 'ProviderFetchError';
    this.code = error.code;
    this.retryable = error.retryable;
    this.candidates = error.candidates;
  }
}

/**
 * Fetcher surface produced by `createRouterFetchers`. Structurally the
 * post-migration `CapabilityFetchers` contract (portfolio methods carry the
 * neutral `@finagent/core` account shapes). Raw methods erase routing for
 * data-only consumers; matching `*Result` companions retain provenance for
 * traceable capabilities.
 */
export interface RouterCapabilityFetchers {
  getQuote: (symbol: string) => Promise<Quote>;
  getQuoteResult: (symbol: string, signal?: AbortSignal) => Promise<CapabilityFetchResult<Quote>>;
  getKline: (options: GetKlineOptions) => Promise<Kline[]>;
  getKlineResult: (options: GetKlineOptions, signal?: AbortSignal) => Promise<CapabilityFetchResult<Kline[]>>;
  getIntraday: (symbol: string) => Promise<IntradayData[]>;
  getIntradayResult: (symbol: string, signal?: AbortSignal) => Promise<CapabilityFetchResult<IntradayData[]>>;
  getMarketStatus: (signal?: AbortSignal) => Promise<MarketStatus[]>;
  getStaticInfo: (symbol: string) => Promise<StaticInfo>;
  getStaticInfoResult: (symbol: string, signal?: AbortSignal) => Promise<CapabilityFetchResult<StaticInfo>>;
  getCalcIndex: (symbol: string) => Promise<CalcIndex>;
  getCalcIndexResult: (symbol: string, signal?: AbortSignal) => Promise<CapabilityFetchResult<CalcIndex>>;
  getNews: (symbol: string) => Promise<NewsItem[]>;
  getNewsResult: (symbol: string, signal?: AbortSignal) => Promise<CapabilityFetchResult<NewsItem[]>>;
  getPortfolio: () => Promise<PortfolioSnapshot>;
  getDepth: (symbol: string) => Promise<Depth>;
  getTrades: (symbol: string, count?: number) => Promise<TradeTick[]>;
  getCapitalFlow: (symbol: string) => Promise<CapitalFlow>;
  getCapitalFlowResult: (symbol: string, signal?: AbortSignal) => Promise<CapabilityFetchResult<CapitalFlow>>;
  getMarketTemperature: (market?: string) => Promise<MarketTemperature>;
  getFinancialReport: (
    symbol: string,
    kind?: 'IS' | 'BS' | 'CF' | 'ALL',
    report?: string
  ) => Promise<FinancialReport>;
  getFinancialReportResult: (
    symbol: string,
    kind?: 'IS' | 'BS' | 'CF' | 'ALL',
    report?: string,
    signal?: AbortSignal
  ) => Promise<CapabilityFetchResult<FinancialReport>>;
  getFinancialReportCandidates: (
    symbol: string,
    kind?: 'IS' | 'BS' | 'CF' | 'ALL',
    report?: string
  ) => Promise<ProviderResult<FinancialReport>[]>;
  getInstitutionRating: (symbol: string) => Promise<InstitutionRating>;
  getInstitutionRatingResult: (
    symbol: string,
    signal?: AbortSignal
  ) => Promise<CapabilityFetchResult<InstitutionRating>>;
  getDividends: (symbol: string) => Promise<DividendRecord[]>;
  getEpsForecasts: (symbol: string) => Promise<EpsForecast[]>;
  getCalendarEvents: (options: GetCalendarEventsOptions) => Promise<CalendarEvent[]>;
  getCalendarEventsResult: (
    options: GetCalendarEventsOptions,
    signal?: AbortSignal
  ) => Promise<CapabilityFetchResult<CalendarEvent[]>>;
  getAccountPositions: () => Promise<Holding[]>;
  getAssets: (currency?: string) => Promise<AccountAssets[]>;
  getCashFlow: (options?: GetCashFlowOptions) => Promise<CashFlowRecord[]>;
}

const SOURCE_CAPABILITIES = new Set([
  'market.quote',
  'market.kline',
  'portfolio.summary',
]);

async function fetchResult<T>(
  router: FinancialProviderRouter,
  capabilityId: string,
  input: unknown,
  signal?: AbortSignal
): Promise<CapabilityFetchResult<T>> {
  const result: ProviderResult<T> = await router.execute<T>(capabilityId, input, signal);
  if (result.ok) {
    const data = SOURCE_CAPABILITIES.has(capabilityId)
      ? stampMarketSource(result.data, result.provenance)
      : result.data;
    return { data, provenance: cloneProvenance(result.provenance) };
  }
  throw new ProviderFetchError(result.error);
}

async function fetch<T>(
  router: FinancialProviderRouter,
  capabilityId: string,
  input: unknown
): Promise<T> {
  return (await fetchResult<T>(router, capabilityId, input)).data;
}

function marketSourceOf(provenance: ProviderProvenance): MarketSource {
  return {
    providerId: provenance.providerId,
    providerName: provenance.providerName,
    ...(provenance.delayed === true ? { delayed: true } : {}),
  };
}

/** Attach the answering provider so UI freshness lines are not hard-coded. */
function stampMarketSource<T>(data: T, provenance: ProviderProvenance): T {
  const source = marketSourceOf(provenance);
  if (Array.isArray(data)) {
    return data.map((item) =>
      typeof item === 'object' && item !== null ? { ...item, source } : item
    ) as T;
  }
  if (typeof data === 'object' && data !== null) {
    return { ...data, source };
  }
  return data;
}

function cloneProvenance(provenance: ProviderProvenance): ProviderProvenance {
  return {
    ...provenance,
    ...(provenance.failoverTrail
      ? { failoverTrail: provenance.failoverTrail.map((step) => ({ ...step })) }
      : {}),
  };
}

export interface RouterFetcherOptions {
  /** Resolve user/ticker input to a canonical instrument before adapters run. */
  resolve?: InstrumentQueryResolver;
}

function bindSymbolInput(
  symbol: string,
  extra: Record<string, unknown>,
  resolve?: InstrumentQueryResolver
): Record<string, unknown> {
  const input: Record<string, unknown> = { ...extra, symbol };
  if (!resolve) return input;
  const resolution = resolve(symbol);
  if (resolution.status === 'ambiguous') {
    const candidates = resolution.candidates.map(summarizeInstrument);
    throw new ProviderFetchError({
      code: 'AMBIGUOUS_INSTRUMENT',
      message: `Multiple instruments match "${symbol}" (${candidates
        .map((candidate) => candidate.instrumentId)
        .join(', ')}). Choose a market or a canonical id.`,
      candidates,
    });
  }
  return attachResolvedInstrument(input, resolution);
}

/**
 * Build the router-backed fetchers. Each fetcher delegates to
 * `router.execute` with its capability id and input, then maps the
 * `ProviderResult` back to a plain `Promise` (throwing a normalized
 * `ProviderFetchError` on failure). The router owns primary/fallback routing;
 * these methods stay oblivious to which provider answered.
 */
export function createRouterFetchers(
  router: FinancialProviderRouter,
  options: RouterFetcherOptions = {}
): RouterCapabilityFetchers {
  const resolve = options.resolve;
  return {
    getQuote: (symbol) => fetch(router, 'market.quote', bindSymbolInput(symbol, {}, resolve)),
    getQuoteResult: (symbol, signal) =>
      fetchResult(router, 'market.quote', bindSymbolInput(symbol, {}, resolve), signal),
    getKline: (options) =>
      fetch(router, 'market.kline', bindSymbolInput(options.symbol, { ...options }, resolve)),
    getKlineResult: (options, signal) =>
      fetchResult(router, 'market.kline', bindSymbolInput(options.symbol, { ...options }, resolve), signal),
    getIntraday: (symbol) => fetch(router, 'market.intraday', bindSymbolInput(symbol, {}, resolve)),
    getIntradayResult: (symbol, signal) =>
      fetchResult(router, 'market.intraday', bindSymbolInput(symbol, {}, resolve), signal),
    getMarketStatus: async (signal) => (await fetchResult<MarketStatus[]>(router, 'market.status', {}, signal)).data,
    getStaticInfo: (symbol) =>
      fetch(router, 'company.profile', bindSymbolInput(symbol, {}, resolve)),
    getStaticInfoResult: (symbol, signal) =>
      fetchResult(router, 'company.profile', bindSymbolInput(symbol, {}, resolve), signal),
    getCalcIndex: (symbol) =>
      fetch(router, 'company.valuation', bindSymbolInput(symbol, {}, resolve)),
    getCalcIndexResult: (symbol, signal) =>
      fetchResult(router, 'company.valuation', bindSymbolInput(symbol, {}, resolve), signal),
    getNews: (symbol) => fetch(router, 'research.news', bindSymbolInput(symbol, {}, resolve)),
    getNewsResult: (symbol, signal) =>
      fetchResult(router, 'research.news', bindSymbolInput(symbol, {}, resolve), signal),
    getPortfolio: () => fetch(router, 'portfolio.summary', {}),
    getDepth: (symbol) => fetch(router, 'market.depth', bindSymbolInput(symbol, {}, resolve)),
    getTrades: (symbol, count) =>
      fetch(router, 'market.trades', bindSymbolInput(symbol, { count }, resolve)),
    getCapitalFlow: (symbol) =>
      fetch(router, 'market.capitalFlow', bindSymbolInput(symbol, {}, resolve)),
    getCapitalFlowResult: (symbol, signal) =>
      fetchResult(router, 'market.capitalFlow', bindSymbolInput(symbol, {}, resolve), signal),
    getMarketTemperature: (market) => fetch(router, 'market.sentiment', { market }),
    getFinancialReport: (symbol, kind, report) =>
      fetch(router, 'company.financials', bindSymbolInput(symbol, { kind, report }, resolve)),
    getFinancialReportResult: (symbol, kind, report, signal) =>
      fetchResult(router, 'company.financials', bindSymbolInput(symbol, { kind, report }, resolve), signal),
    getFinancialReportCandidates: (symbol, kind, report) =>
      router.executeAll<FinancialReport>('company.financials', bindSymbolInput(symbol, { kind, report }, resolve)),
    getInstitutionRating: (symbol) =>
      fetch(router, 'company.ratings', bindSymbolInput(symbol, {}, resolve)),
    getInstitutionRatingResult: (symbol, signal) =>
      fetchResult(router, 'company.ratings', bindSymbolInput(symbol, {}, resolve), signal),
    getDividends: (symbol) =>
      fetch(router, 'company.dividends', bindSymbolInput(symbol, {}, resolve)),
    getEpsForecasts: (symbol) =>
      fetch(router, 'company.earnings', bindSymbolInput(symbol, {}, resolve)),
    getCalendarEvents: (options) => fetch(router, 'research.events', options),
    getCalendarEventsResult: (options, signal) =>
      fetchResult(router, 'research.events', options, signal),
    getAccountPositions: () => fetch(router, 'portfolio.positions', {}),
    getAssets: (currency) => fetch(router, 'portfolio.assets', { currency }),
    getCashFlow: (options) => fetch(router, 'portfolio.cashFlow', { options }),
  };
}
