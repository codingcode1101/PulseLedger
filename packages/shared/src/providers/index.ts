// Financial Provider Platform (V4) — router, registry, coverage, connections,
// router-backed fetchers, health aggregation, and the #25 resilience layer.
export { ProviderRegistry, type AnyProvider } from './registry.ts';
export {
  ProviderRouter,
  inferInputMarket,
  normalizeMarketCode,
  type ProviderResilienceOptions,
} from './router.ts';
export { BROKER_CAPABILITY_IDS, capabilityMapping } from './coverage.ts';
export { ConnectionStore, type ConnectionState } from './connection.ts';
export {
  ProviderFetchError,
  createRouterFetchers,
  type RouterCapabilityFetchers,
  type RouterFetcherOptions,
} from './router-fetchers.ts';
export {
  InstrumentCatalogStore,
  INSTRUMENT_CATALOG_FILE,
  attachResolvedInstrument,
  bindProviderInput,
  stampInstrumentId,
  stampProviderResult,
} from './instrument.ts';
export { healthAll } from './health.ts';
export { MassiveFinancialDataProvider } from './massive/index.ts';
export { YahooChartFinancialDataProvider } from './yahoo/index.ts';
export {
  EASTMONEY_PROVIDER_ID,
  EASTMONEY_PROVIDER_NAME,
  EastmoneyFinancialDataProvider,
  type EastmoneyConfig,
} from './eastmoney/index.ts';
export {
  TENCENT_PROVIDER_ID,
  TENCENT_PROVIDER_NAME,
  TencentFinancialDataProvider,
  type TencentConfig,
} from './tencent/index.ts';
export {
  CN_HK_MARKETS,
  CN_MARKET,
  HK_MARKET,
  bindCnHkInput,
  parseCnHkSymbol,
  parseCnHkTimestamp,
  readCnHkKlineOptions,
  type ParsedCnHkSymbol,
  type ParsedKlineRequest,
} from './cn-hk-symbol.ts';
export { TtlCache } from './massive/cache.ts';
export {
  // typed failure model
  classifyFailure,
  isRetryableKind,
  isRetryableError,
  type FailureKind,
  // bounded retry
  runWithRetry,
  backoffDelayMs,
  type RetryOptions,
  type RetryBudget,
  type RetryOutcome,
  // circuit breaker
  CircuitBreaker,
  CircuitBreakerRegistry,
  type BreakerState,
  type BreakerSnapshot,
  type CircuitBreakerOptions,
  // typed TTL cache
  TypedProviderCache,
  classifyCapability,
  DEFAULT_CACHE_TTL_MS,
  type CacheDataClass,
  type CacheLookup,
  type TypedCacheOptions,
} from './resilience.ts';
