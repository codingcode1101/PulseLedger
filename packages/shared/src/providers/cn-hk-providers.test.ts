import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import {
  DEFAULT_INSTRUMENT_CATALOG,
  InstrumentResolver,
  type CapabilityId,
  type FinancialDataProvider,
  type ProviderHealth,
  type ProviderResult,
} from '@finagent/core';
import { createFullRegistry } from '../capabilities/index.ts';
import { buildComparison } from '../compare/index.ts';
import { CapabilityExecutor } from '../capabilities/executor.ts';
import { LocalResearchSynthesizer } from '../research/synthesizer-local.ts';
import { ResearchReportRepository } from '../research/repository.ts';
import { ResearchService } from '../research/service.ts';
import { ScreeningRunRepository, ScreeningService } from '../screening/index.ts';
import { JsonFileStore } from '../storage/json-file-store.ts';
import { parseCnHkSymbol, parseCnHkTimestamp } from './cn-hk-symbol.ts';
import { EastmoneyFinancialDataProvider } from './eastmoney/index.ts';
import {
  INSTRUMENT_CATALOG_FILE,
  InstrumentCatalogStore,
} from './instrument.ts';
import { createRouterFetchers } from './router-fetchers.ts';
import { inferInputMarket, ProviderRouter } from './router.ts';
import { TencentFinancialDataProvider } from './tencent/index.ts';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

const SAMPLE_EM_SNAPSHOT_SH = {
  rc: 0,
  data: {
    f43: 1531.44,
    f44: 1535.0,
    f45: 1518.0,
    f46: 1518.75,
    f47: 10929, // lots (100 shares)
    f48: 1670967343,
    f50: 0.72,
    f55: 51.57,
    f57: '600519',
    f58: '贵州茅台',
    f60: 1526.75,
    f84: 1250081601,
    f85: 1250081601,
    f86: 1798170431,
    f92: 216.95,
    f108: 65.72,
    f116: 1914424967035.44,
    f126: 3.5,
    f135: 789271728,
    f136: 814446848,
    f144: 881695616,
    f145: 856456160,
    f147: '-',
    f148: 64335,
    f162: 22.27,
    f164: 23.3,
    f167: 8.0,
    f168: 0.09,
    f169: 4.69,
    f170: 0.31,
    f171: 1.11,
    f250: 5.4,
  },
};

const SAMPLE_EM_SNAPSHOT_HK = {
  rc: 0,
  data: {
    f43: 359.0,
    f44: 361.6,
    f45: 355.8,
    f46: 356.8,
    f47: 10113183, // HK already in shares
    f50: 0.46,
    f55: 30.09,
    f57: '00700',
    f58: '腾讯控股',
    f60: 360.6,
    f84: 9090558139,
    f85: 9090558139,
    f86: 1798085328,
    f92: 155.23,
    f108: 30.09,
    f116: 3263510371901,
    f126: 1.48,
    f135: 509254555,
    f136: 465950224,
    f144: 822590448,
    f145: 761802400,
    f147: 340919840,
    f148: 400696384,
    f162: '-',
    f164: 11.93,
    f167: 2.31,
    f168: 0.11,
    f169: -1.6,
    f170: -0.44,
    f171: 1.61,
  },
};

const SAMPLE_TX_QT_SH =
  'v_sh600519="1~贵州茅台~600519~1531.44~1526.75~1518.75~10929~6626~4302~1530.72~1~1530.71~1~1530.18~2~1530.10~1~1530.00~1~1531.44~5~1531.45~5~1531.54~1~1531.80~1~1531.95~1~~20261225114711~4.69~0.31~1535.00~1518.00~1531.44/10929/1670967343~10929~167097~0.09~23.30~~1535.00~1518.00~1.11~19144.25~19144.25~8.00~1679.43~1374.08~0.72~-7~1528.99~22.27~23.26~~~-0.11~167096.7343~0.0000~0~   A~GP-A~15.71~0.99~3.50~30.29~26.74~1539.75~1125.41~0.99~5.85~26.42~1250081601~1250081601~-36.84~8.90~1250081601~~~12.56~0.15~~CNY~0~___D__F__N~1532.00~-35~";';

const SAMPLE_TX_QT_HK =
  'v_hk00700="100~腾讯控股~00700~359.000~360.600~356.800~10113183.0~0~0~359.000~0~0~0~0~0~0~0~0~0~359.000~0~0~0~0~0~0~0~0~0~10113183.0~2026/12/24 11:59:59~-1.600~-0.44~361.600~355.800~359.000~10113183.0~3621857086.630~0~13.11~~0~0~1.61~32635.1037~32635.1037~TENCENT~1.48~633.700~333.000~0.46~-39.79~0~0~0~0~0~11.87~2.31~0.11~100~-39.53~4.97~GP~19.38~10.24~2.75~5.28~-16.90~9090558139.00~9090558139.00~11.82~5.316~358.132~-28.59~HKD~1~50";';

describe('parseCnHkSymbol & parseCnHkTimestamp', () => {
  it('normalizes Folio, Yahoo, Eastmoney, and Tencent symbol formats across SH/SZ/HK', () => {
    expect(parseCnHkSymbol('600519.sh')).toMatchObject({
      displaySymbol: '600519.SH',
      market: 'CN',
      exchange: 'SSE',
      currency: 'CNY',
      eastmoneySecid: '1.600519',
      tencentCode: 'sh600519',
      volumeLotMultiplier: 100,
    });
    expect(parseCnHkSymbol('0.300750', '300750.SZ')).toMatchObject({
      displaySymbol: '300750.SZ',
      market: 'CN',
      exchange: 'SZSE',
      eastmoneySecid: '0.300750',
      tencentCode: 'sz300750',
    });
    expect(parseCnHkSymbol('116.00700', '0700.HK')).toMatchObject({
      displaySymbol: '0700.HK',
      market: 'HK',
      exchange: 'HKEX',
      currency: 'HKD',
      eastmoneySecid: '116.00700',
      tencentCode: 'hk00700',
      volumeLotMultiplier: 1,
    });
    expect(parseCnHkSymbol('AAPL.US')).toBeNull();
    expect(parseCnHkSymbol('D05.SG')).toBeNull();
  });

  it('parses UTC+08:00 exchange timestamps deterministically', () => {
    expect(parseCnHkTimestamp('2026-12-25')).toBe(
      Math.floor(Date.parse('2026-12-25T00:00:00+08:00') / 1000)
    );
    expect(parseCnHkTimestamp('20261225114711')).toBe(
      Math.floor(Date.parse('2026-12-25T11:47:11+08:00') / 1000)
    );
    expect(parseCnHkTimestamp('2026/12/24 11:59:59')).toBe(
      Math.floor(Date.parse('2026-12-24T11:59:59+08:00') / 1000)
    );
    expect(parseCnHkTimestamp('202612251130')).toBe(
      Math.floor(Date.parse('2026-12-25T11:30:00+08:00') / 1000)
    );
  });

  it('infers target markets for router pre-filtering without guessing bare tickers', () => {
    expect(inferInputMarket({ symbol: '600519.SH' })).toBe('CN');
    expect(inferInputMarket({ symbol: '300750.SZ' })).toBe('CN');
    expect(inferInputMarket({ symbol: '0700.HK' })).toBe('HK');
    expect(inferInputMarket({ symbol: 'AAPL.US' })).toBe('US');
    expect(inferInputMarket({ symbol: 'AAPL' })).toBeUndefined();
    expect(inferInputMarket({})).toBeUndefined();
  });
});

describe('EastmoneyFinancialDataProvider', () => {
  it('coalesces quote, profile, valuation, and capitalFlow from one stock/get snapshot and converts A-share lots to shares', async () => {
    let snapshotCalls = 0;
    const provider = new EastmoneyFinancialDataProvider({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/api/qt/stock/get')) {
          snapshotCalls += 1;
          if (url.includes('116.00700')) return jsonResponse(SAMPLE_EM_SNAPSHOT_HK);
          return jsonResponse(SAMPLE_EM_SNAPSHOT_SH);
        }
        if (url.includes('/api/qt/stock/kline/get')) {
          return jsonResponse({
            data: {
              klines: [
                '2026-12-24,1529.57,1526.75,1538.00,1518.00,20362,3107973162.00',
                '2026-12-25,1518.75,1531.44,1535.00,1518.00,10929,1670967343.00',
              ],
            },
          });
        }
        if (url.includes('/api/qt/stock/trends2/get')) {
          return jsonResponse({
            data: {
              trends: [
                '2026-12-25 09:30,1518.75,1518.75,1518.75,1518.75,403,61205625.00,1518.750',
                '2026-12-25 09:31,1518.75,1527.61,1528.00,1518.75,408,62271744.00,1523.180',
              ],
            },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const quote = await provider.execute<{ lastPrice: number; volume: number; symbol: string }>(
      'market.quote',
      { symbol: '600519.SH' }
    );
    const profile = await provider.execute<{ name: string; currency: string; lotSize?: number }>(
      'company.profile',
      { symbol: '600519.SH' }
    );
    const valuation = await provider.execute<{ pe?: number; pb?: number; dpsRate?: number }>(
      'company.valuation',
      { symbol: '600519.SH' }
    );
    const flow = await provider.execute<{
      capitalIn: { large: number; medium: number; small: number };
      capitalOut: { large: number; medium: number; small: number };
    }>('market.capitalFlow', { symbol: '600519.SH' });

    expect(snapshotCalls).toBe(1);
    expect(quote.ok && quote.data).toMatchObject({
      symbol: '600519.SH',
      lastPrice: 1531.44,
      volume: 1_092_900, // 10929 lots * 100
    });
    expect(profile.ok && profile.data).toMatchObject({
      name: '贵州茅台',
      currency: 'CNY',
      lotSize: 100,
    });
    expect(valuation.ok && valuation.data).toMatchObject({
      pe: 23.3,
      pb: 8.0,
      dpsRate: 3.5,
    });
    expect(flow.ok && flow.data.capitalIn).toEqual({
      large: 789271728,
      medium: 0,
      small: 881695616,
    });

    // HK volume is already in shares (multiplier = 1).
    const hkQuote = await provider.execute<{ volume: number; symbol: string }>('market.quote', {
      symbol: '0700.HK',
    });
    expect(hkQuote.ok && hkQuote.data).toMatchObject({
      symbol: '0700.HK',
      volume: 10_113_183,
    });

    const klines = await provider.execute<Array<{ open: number; close: number; high: number; volume: number }>>(
      'market.kline',
      { symbol: '600519.SH', period: '5m', limit: 2 }
    );
    expect(klines.ok).toBe(true);
    if (klines.ok) {
      expect(klines.data[1]).toMatchObject({
        open: 1518.75,
        close: 1531.44,
        high: 1535.0,
        volume: 1_092_900,
      });
    }

    const intraday = await provider.execute<Array<{ price: number; volume: number }>>(
      'market.intraday',
      { symbol: '600519.SH' }
    );
    expect(intraday.ok && intraday.data).toHaveLength(2);
    if (intraday.ok) {
      expect(intraday.data[1]).toMatchObject({ price: 1527.61, volume: 40_800 });
    }
  });
});

describe('TencentFinancialDataProvider', () => {
  it('maps CN and HK quote/profile/valuation fields and converts cumulative intraday volume to deltas', async () => {
    const provider = new TencentFinancialDataProvider({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('q=sh600519')) return textResponse(SAMPLE_TX_QT_SH);
        if (url.includes('q=hk00700')) return textResponse(SAMPLE_TX_QT_HK);
        if (url.includes('/appstock/app/minute/query')) {
          return jsonResponse({
            data: {
              sh600519: {
                data: {
                  date: '20261225',
                  data: [
                    '0930 1518.75 403 61205625.00',
                    '0931 1527.61 811 123477369.71',
                    '0932 1527.37 1100 167625904.18',
                  ],
                },
              },
            },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const shVal = await provider.execute<{ pe?: number; pb?: number; dpsRate?: number; totalMarketValue?: number }>(
      'company.valuation',
      { symbol: '600519.SH' }
    );
    expect(shVal.ok && shVal.data).toMatchObject({
      pe: 23.3,
      pb: 8.0,
      dpsRate: 3.5,
      totalMarketValue: 1_914_425_000_000,
    });

    const hkProfile = await provider.execute<{ name: string; currency: string; lotSize?: number }>(
      'company.profile',
      { symbol: '0700.HK' }
    );
    const hkVal = await provider.execute<{ pe?: number; pb?: number; dpsRate?: number }>(
      'company.valuation',
      { symbol: '0700.HK' }
    );
    expect(hkProfile.ok && hkProfile.data).toMatchObject({
      name: '腾讯控股',
      currency: 'HKD',
      lotSize: 100,
    });
    expect(hkVal.ok && hkVal.data).toMatchObject({
      pe: 11.87,
      pb: 2.31,
      dpsRate: 1.48,
    });

    const intraday = await provider.execute<Array<{ price: number; volume: number }>>(
      'market.intraday',
      { symbol: '600519.SH' }
    );
    expect(intraday.ok).toBe(true);
    if (intraday.ok) {
      // Cumulative lots 403 -> 811 -> 1100 => delta lots 403, 408, 289 => shares * 100
      expect(intraday.data.map((d) => d.volume)).toEqual([40_300, 40_800, 28_900]);
    }

    // HK minute K-line is unsupported on Tencent so router can fail over cleanly.
    const hk5m = await provider.execute('market.kline', {
      symbol: '0700.HK',
      period: '5m',
      limit: 5,
    });
    expect(hk5m).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_CAPABILITY' } });
  });
});

describe('Multi-market ProviderRouter + CapabilityRegistry provenance integration', () => {
  it('skips US-only providers without tripping their breakers and fails over from Eastmoney to Tencent with authentic provenance', async () => {
    let usCalls = 0;
    const usOnlyProvider: FinancialDataProvider = {
      kind: 'financial-data',
      id: 'us-only',
      name: 'US Only',
      status: async (): Promise<ProviderHealth> => ({ status: 'connected', lastCheck: 1 }),
      capabilities: (): CapabilityId[] => ['market.quote', 'company.valuation'],
      markets: () => [{ id: 'US', name: 'United States' }],
      execute: async <T>(): Promise<ProviderResult<T>> => {
        usCalls += 1;
        return {
          ok: false,
          error: { code: 'UNSUPPORTED_CAPABILITY', message: 'US only' },
        };
      },
    };

    let eastmoneyDown = true;
    const eastmoney = new EastmoneyFinancialDataProvider({
      fetchImpl: async () => {
        if (eastmoneyDown) return jsonResponse({}, 503);
        return jsonResponse(SAMPLE_EM_SNAPSHOT_SH);
      },
    });
    const tencent = new TencentFinancialDataProvider({
      fetchImpl: async () => textResponse(SAMPLE_TX_QT_SH),
    });

    const router = new ProviderRouter({
      breaker: { failureThreshold: 2, cooldownMs: 60_000 },
      retry: { maxAttempts: 1 },
    });
    router.register(usOnlyProvider);
    router.register(eastmoney);
    router.register(tencent);
    router.setRouting({ primary: 'us-only' });

    const resolver = new InstrumentResolver(DEFAULT_INSTRUMENT_CATALOG);
    const fetchers = createRouterFetchers(router, {
      resolve: (q, opts) => resolver.resolve(q, opts),
    });
    const registry = createFullRegistry(fetchers);

    // 1. Eastmoney returns 503 -> router skips us-only (market filter) and fails over to Tencent!
    const valCap = registry.get('company.valuation')!;
    const valResult = await valCap.execute({ symbol: '600519.SH' });

    expect(usCalls).toBe(0);
    expect(valResult.provenance.provider).toBe('tencent');
    expect(valResult.provenance.providerId).toBe('tencent');
    expect(valResult.provenance.providerName).toBe('Tencent Finance');
    expect(valResult.provenance.instrumentId).toBe('XSHG:600519');
    expect(valResult.provenance.failoverTrail?.[0]).toMatchObject({
      providerId: 'eastmoney',
      code: 'UPSTREAM_ERROR',
    });

    // 2. Eastmoney recovers -> capitalFlow (only supported by Eastmoney) succeeds with Eastmoney provenance!
    eastmoneyDown = false;
    const flowCap = registry.get('market.capitalFlow')!;
    const flowResult = await flowCap.execute({ symbol: '600519.SH' });
    expect(flowResult.provenance.provider).toBe('eastmoney');
    expect(flowResult.provenance.providerName).toBe('Eastmoney');
    expect(flowResult.provenance.instrumentId).toBe('XSHG:600519');
  });

  it('backfills new CN/HK seed instruments and provider aliases into an existing instruments.json snapshot', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'folio-catalog-'));
    try {
      const store = new JsonFileStore(dir);
      // Simulate an older persisted snapshot that only had XHKG:0700 with longbridge alias.
      await store.write(INSTRUMENT_CATALOG_FILE, {
        schemaVersion: 1,
        updatedAt: 1000,
        instruments: [
          {
            instrumentId: 'XHKG:0700',
            symbol: '0700',
            name: 'Tencent Holdings Limited',
            exchangeMic: 'XHKG',
            exchange: 'HKEX',
            market: 'HK',
            country: 'HK',
            assetType: 'equity',
            currency: 'HKD',
            providerAliases: [{ providerId: 'longbridge', symbol: '0700.HK' }],
          },
        ],
      });

      const catalogStore = new InstrumentCatalogStore(store, () => 2000);
      const loaded = await catalogStore.load();

      expect(loaded.resolve('茅台')).toMatchObject({
        status: 'resolved',
        instrument: { instrumentId: 'XSHG:600519' },
      });
      expect(loaded.resolve('116.00700', { providerId: 'eastmoney' })).toMatchObject({
        status: 'resolved',
        instrument: { instrumentId: 'XHKG:0700' },
      });
      expect(loaded.resolve('hk00700', { providerId: 'tencent' })).toMatchObject({
        status: 'resolved',
        instrument: { instrumentId: 'XHKG:0700' },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Phase 2: CN/HK research.news, company.financials, Compare, Screening & Deep Research', () => {
  const SAMPLE_CN_GINCOME = {
    result: {
      data: [
        {
          SECUCODE: '300750.SZ',
          REPORT_DATE: '2026-09-30 00:00:00',
          NOTICE_DATE: '2026-10-21 00:00:00',
          CURRENCY: 'CNY',
          TOTAL_OPERATE_INCOME: 442_137_424_000,
          TOTAL_OPERATE_INCOME_YOY: 56.1926,
          OPERATE_COST: 341_695_013_000,
          FINANCE_EXPENSE: 0, // explicit zero must stay 0
          RESEARCH_EXPENSE: null, // missing must omit `value`
          OPERATE_PROFIT: 80_933_059_000,
          PARENT_NETPROFIT: 64_530_063_000,
          PARENT_NETPROFIT_YOY: 31.6024,
          BASIC_EPS: 14.13,
        },
        {
          SECUCODE: '300750.SZ',
          REPORT_DATE: '2025-12-31 00:00:00',
          NOTICE_DATE: '2026-03-20 00:00:00',
          CURRENCY: 'CNY',
          TOTAL_OPERATE_INCOME: 400_917_000_000,
          TOTAL_OPERATE_INCOME_YOY: 12.5,
          PARENT_NETPROFIT: 50_745_000_000,
          BASIC_EPS: 11.58,
        },
      ],
    },
  };

  const SAMPLE_CN_MAINFINA = {
    result: {
      data: [
        {
          REPORT_DATE: '2026-09-30 00:00:00',
          XSMLL: 24.85,
          XSJLL: 15.72,
          ROEJQ: 21.4,
        },
        {
          REPORT_DATE: '2025-12-31 00:00:00',
          XSMLL: 23.1,
          XSJLL: 14.2,
          ROEJQ: 19.8,
        },
      ],
    },
  };

  const SAMPLE_CN_GBALANCE = {
    result: {
      data: [
        {
          REPORT_DATE: '2026-09-30 00:00:00',
          NOTICE_DATE: '2026-10-21 00:00:00',
          TOTAL_ASSETS: 1_183_173_567_000,
          TOTAL_ASSETS_YOY: 32.04,
          MONETARYFUNDS: 369_813_786_000,
          TOTAL_LIABILITIES: 759_956_800_000,
          TOTAL_PARENT_EQUITY: 386_880_990_000,
        },
      ],
    },
  };

  const SAMPLE_CN_GCASHFLOW = {
    result: {
      data: [
        {
          REPORT_DATE: '2026-09-30 00:00:00',
          NETCASH_OPERATE: 61_625_487_000,
          NETCASH_INVEST: -57_425_825_000,
          NETCASH_FINANCE: 35_239_952_000,
          END_CCE: 333_397_571_000,
        },
      ],
    },
  };

  const SAMPLE_HK_MAININDICATOR = {
    result: {
      data: [
        {
          SECUCODE: '00700.HK',
          REPORT_DATE: '2026-09-30 00:00:00',
          CURRENCY: 'HKD',
          OPERATE_INCOME: 608_579_000_000,
          OPERATE_INCOME_YOY: 11.82,
          GROSS_PROFIT: 345_609_000_000,
          GROSS_PROFIT_YOY: 9.96,
          OPERATE_PROFIT: 193_798_000_000,
          PRETAX_PROFIT: 217_850_000_000,
          HOLDER_PROFIT: 177_727_000_000,
          HOLDER_PROFIT_YOY: 6.69,
          BASIC_EPS: 19.697,
          DILUTED_EPS: 19.354,
          GROSS_PROFIT_RATIO: 56.79,
          NET_PROFIT_RATIO: 29.99,
          ROE_AVG: 18.5,
          ROA: 8.1,
          TOTAL_ASSETS: 2_346_717_000_000,
          TOTAL_LIABILITIES: 1_048_773_000_000,
          TOTAL_PARENT_EQUITY: 1_211_581_000_000,
          DEBT_ASSET_RATIO: 44.69,
          CURRENT_RATIO: 1.3,
          NETCASH_OPERATE: 156_713_000_000,
          NETCASH_INVEST: -122_357_000_000,
          NETCASH_FINANCE: 60_910_000_000,
          END_CASH: 231_717_000_000,
        },
      ],
    },
  };

  it('maps CN and HK three-statement financials, preserves missing vs explicit zero, and feeds Compare + Screening + Deep Research', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'folio-cn-hk-p2-'));
    try {
      const eastmoney = new EastmoneyFinancialDataProvider({
        fetchImpl: async (input) => {
          const url = String(input);
          if (url.includes('/api/qt/stock/get')) {
            if (url.includes('116.00700')) return jsonResponse(SAMPLE_EM_SNAPSHOT_HK);
            return jsonResponse({
              rc: 0,
              data: {
                ...SAMPLE_EM_SNAPSHOT_SH.data,
                f43: 207.36,
                f60: 206.41,
                f57: '300750',
                f58: '宁德时代',
                f164: 14.5,
                f167: 2.48,
                f126: 1.8,
              },
            });
          }
          if (url.includes('/api/qt/stock/kline/get')) {
            return jsonResponse({
              data: {
                klines: [
                  '2026-11-25,190.00,195.00,196.00,189.00,100000,1950000000.00',
                  '2026-12-24,204.00,206.41,208.00,203.00,110000,2270000000.00',
                  '2026-12-25,206.20,207.36,208.20,205.60,127355,2637274045.00',
                ],
              },
            });
          }
          if (url.includes('RPT_F10_FINANCE_GINCOME')) return jsonResponse(SAMPLE_CN_GINCOME);
          if (url.includes('RPT_F10_FINANCE_MAINFINADATA')) return jsonResponse(SAMPLE_CN_MAINFINA);
          if (url.includes('RPT_F10_FINANCE_GBALANCE')) return jsonResponse(SAMPLE_CN_GBALANCE);
          if (url.includes('RPT_F10_FINANCE_GCASHFLOW')) return jsonResponse(SAMPLE_CN_GCASHFLOW);
          if (url.includes('RPT_HKF10_FN_MAININDICATOR')) return jsonResponse(SAMPLE_HK_MAININDICATOR);
          if (url.includes('/api/security/ann')) {
            return jsonResponse({
              data: {
                list: [
                  {
                    art_code: 'AN20261224001',
                    title_ch: '<em>宁德时代</em>:2026年三季度分红实施公告',
                    display_time: '2026-12-24 18:00:00:123',
                    columns: [{ column_name: '权益分派' }],
                  },
                ],
              },
            });
          }
          if (url.includes('/search/jsonp')) {
            return textResponse(
              'cb(' +
                JSON.stringify({
                  code: 0,
                  result: {
                    cmsArticleWebOld: [
                      {
                        code: '20261225999',
                        title: '<em>腾讯控股</em>AI业务加速增长',
                        content: '游戏与广告毛利率持续提升',
                        mediaName: '财经快讯',
                        date: '2026-12-25 10:30:00',
                        url: 'https://finance.eastmoney.com/a/20261225999.html',
                      },
                    ],
                  },
                }) +
                ')'
            );
          }
          return jsonResponse({}, 404);
        },
      });

      const router = new ProviderRouter();
      router.register(eastmoney);
      const resolver = new InstrumentResolver(DEFAULT_INSTRUMENT_CATALOG);
      const registry = createFullRegistry(
        createRouterFetchers(router, {
          resolve: (q, opts) => resolver.resolve(q, opts),
        })
      );

      // 1. Verify missing vs explicit zero + annual report filter ('af')
      const finCap = registry.get('company.financials')!;
      const cnFin = await finCap.execute({ symbol: '300750.SZ', kind: 'ALL' });
      expect(cnFin.provenance.provider).toBe('eastmoney');
      expect(cnFin.provenance.instrumentId).toBe('XSHE:300750');

      const wire = JSON.parse(JSON.stringify(cnFin.data)) as {
        statements: {
          IS: { indicators: Array<{ accounts: Array<{ field: string; values: Array<Record<string, unknown>> }> }> };
          BS: { indicators: unknown[] };
          CF: { indicators: unknown[] };
        };
      };
      const isAccounts = wire.statements.IS.indicators.flatMap((i) => i.accounts);
      const finExp = isAccounts.find((a) => a.field === 'FinanceExpense')!.values[0];
      const rndExp = isAccounts.find((a) => a.field === 'ResearchExpense')!.values[0];
      expect(finExp.value).toBe(0);
      expect(rndExp).not.toHaveProperty('value');

      const annualOnly = await finCap.execute({ symbol: '300750.SZ', kind: 'IS', report: 'af' });
      const annualPeriods = (annualOnly.data as { statements: { IS: { indicators: Array<{ periods: string[] }> } } })
        .statements.IS.indicators[0].periods;
      expect(annualPeriods).toEqual(['FY 2025']);

      // 2. Verify Compare extracts Revenue Growth YoY, Gross Margin, and ROE for both CN & HK!
      const comparison = await buildComparison(['300750.SZ', '0700.HK'], registry);
      const rowByMetric = new Map(comparison.rows.map((r) => [r.metric, r.cells]));
      expect(Number(rowByMetric.get('Revenue Growth')?.['300750.SZ']?.value)).toBeCloseTo(56.19, 1);
      expect(Number(rowByMetric.get('Gross Margin')?.['300750.SZ']?.value)).toBeCloseTo(24.85, 1);
      expect(Number(rowByMetric.get('ROE')?.['300750.SZ']?.value)).toBeCloseTo(21.4, 1);
      expect(Number(rowByMetric.get('Revenue Growth')?.['0700.HK']?.value)).toBeCloseTo(11.82, 1);
      expect(Number(rowByMetric.get('Gross Margin')?.['0700.HK']?.value)).toBeCloseTo(56.79, 1);
      expect(Number(rowByMetric.get('ROE')?.['0700.HK']?.value)).toBeCloseTo(18.5, 1);

      // 3. Verify Discover `quality-growth` screen matches CN/HK symbols from real statements!
      const screening = new ScreeningService({
        registry,
        executor: new CapabilityExecutor(),
        repository: new ScreeningRunRepository(new JsonFileStore(dir)),
      });
      const screenRun = await screening.runScreening({
        strategy: 'quality-growth',
        universe: ['300750.SZ', '0700.HK'],
        limit: 10,
      });
      expect(screenRun.candidates.map((c) => c.symbol).sort()).toEqual(['0700.HK', '300750.SZ']);

      // 4. Verify Deep Research (`ResearchService`) runs end-to-end on `0700.HK` with 7/10 capabilities succeeding!
      const research = new ResearchService({
        registry,
        synthesizer: new LocalResearchSynthesizer(),
        repository: new ResearchReportRepository(new JsonFileStore(dir)),
      });
      const { id: runId } = await research.start('0700.HK');
      let run = await research.getRun(runId);
      for (let i = 0; i < 80 && !run?.reportId; i += 1) {
        await new Promise((r) => setTimeout(r, 15));
        run = await research.getRun(runId);
      }
      expect(run?.reportId).toBeDefined();
      const report = await research.getReport(run!.reportId!);
      expect(report).toBeDefined();
      const succeededCaps = (report?.capabilityRuns ?? [])
        .filter((r) => r.status === 'success')
        .map((r) => r.capabilityId);
      expect(succeededCaps).toEqual(
        expect.arrayContaining([
          'company.profile',
          'market.quote',
          'market.kline',
          'company.valuation',
          'company.financials',
          'research.news',
          'market.capitalFlow',
        ])
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails over research.news from Eastmoney to Tencent Finance with authentic provenance and unique HTTPS URLs', async () => {
    const eastmoney = new EastmoneyFinancialDataProvider({
      fetchImpl: async () => jsonResponse({}, 503),
    });
    const tencent = new TencentFinancialDataProvider({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('type=2')) {
          return jsonResponse({
            code: 0,
            data: {
              data: [
                {
                  id: 'nes001',
                  title: '大行上调贵州茅台目标价',
                  time: '2026-12-25 11:03:00',
                  url: 'http://gu.qq.com/news/nes001',
                  src: '投研快讯',
                },
              ],
            },
          });
        }
        return jsonResponse({
          code: 0,
          data: {
            data: [
              {
                id: 'nos002',
                title: '贵州茅台2026年中期权益分派实施公告',
                time: '2026-12-11 17:04:51',
                url: '',
                typeStr: '公告',
              },
            ],
          },
        });
      },
    });

    const router = new ProviderRouter();
    router.register(eastmoney);
    router.register(tencent);
    const resolver = new InstrumentResolver(DEFAULT_INSTRUMENT_CATALOG);
    const registry = createFullRegistry(
      createRouterFetchers(router, {
        resolve: (q, opts) => resolver.resolve(q, opts),
      })
    );

    const newsCap = registry.get('research.news')!;
    const res = await newsCap.execute({ symbol: '600519.SH' });

    expect(res.provenance.provider).toBe('tencent');
    expect(res.provenance.providerName).toBe('Tencent Finance');
    expect(res.provenance.instrumentId).toBe('XSHG:600519');
    expect(res.provenance.failoverTrail?.[0]).toMatchObject({
      providerId: 'eastmoney',
      code: 'UPSTREAM_ERROR',
    });
    const items = res.data as Array<{ id: string; url: string; title: string }>;
    expect(items).toHaveLength(2);
    expect(items[0].url).toBe('https://gu.qq.com/news/nes001');
    expect(items[1].url).toContain('https://gu.qq.com/sh600519/notice/nos002');
  });
});

describe('Direction A: Eastmoney CN/HK company.ratings & research.events', () => {
  it('deduplicates broker target prices per institution for CN & HK ratings and stamps authentic eastmoney provenance', async () => {
    const eastmoney = new EastmoneyFinancialDataProvider({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/PC_HSF10/ProfitForecast/PageAjax?code=SH600519')) {
          return jsonResponse({
            pjtj: [
              {
                SECUCODE: '600519.SH',
                DATE_TYPE_CODE: 4,
                DATE_TYPE: '6月内',
                COMPRE_RATING_NUM: 4.82,
                COMPRE_RATING: '买入',
                RATING_ORG_NUM: 34,
                RATING_BUY_NUM: 26,
                RATING_ADD_NUM: 8,
                RATING_NEUTRAL_NUM: null,
                RATING_REDUCE_NUM: null,
                RATING_SALE_NUM: null,
              },
            ],
            jgyc: [{ PUBLISH_DATE: '2026-12-20 00:00:00' }],
          });
        }
        if (url.includes('/report/list') && url.includes('code=600519')) {
          return jsonResponse({
            hits: 3,
            data: [
              // Newer report from 群益证券 should supersede its older 1430 target.
              {
                orgCode: '80000119',
                orgSName: '群益证券',
                publishDate: '2026-11-02 00:00:00.000',
                emRatingName: '增持',
                indvInduName: '白酒Ⅱ',
                indvAimPriceT: '1610.00',
                indvAimPriceL: '1610.00',
              },
              {
                orgCode: '80000119',
                orgSName: '群益证券',
                publishDate: '2026-08-18 00:00:00.000',
                emRatingName: '持有',
                indvAimPriceT: '1430.00',
                indvAimPriceL: '1430.00',
              },
              {
                orgCode: '80000222',
                orgSName: '东兴证券',
                publishDate: '2026-10-15 00:00:00.000',
                emRatingName: '买入',
                indvAimPriceT: '1716.96',
                indvAimPriceL: '1716.96',
              },
            ],
          });
        }
        if (url.includes('RPT_HKF10_INFO_ORGRATING')) {
          return jsonResponse({
            result: {
              data: [
                {
                  SECUCODE: '00700.HK',
                  ORG_CODE: '10088497',
                  ORG_NAME: '交银国际',
                  RATING_NAME_NEW: '买入',
                  TARGET_PRICE: '488.0',
                  PUBLISH_DATE: '2026-12-10 00:00:00',
                  RATINGAVG: '买入',
                },
                {
                  SECUCODE: '00700.HK',
                  ORG_CODE: '10524166',
                  ORG_NAME: '华兴证券',
                  RATING_NAME_NEW: '买入',
                  TARGET_PRICE: '600.0',
                  PUBLISH_DATE: '2026-12-08 00:00:00',
                  RATINGAVG: '买入',
                },
                {
                  SECUCODE: '00700.HK',
                  ORG_CODE: '10194966',
                  ORG_NAME: '国盛证券',
                  RATING_NAME_NEW: '买入',
                  TARGET_PRICE: '615.0',
                  PUBLISH_DATE: '2026-12-05 00:00:00',
                  RATINGAVG: '买入',
                },
              ],
            },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const router = new ProviderRouter();
    router.register(eastmoney);
    const resolver = new InstrumentResolver(DEFAULT_INSTRUMENT_CATALOG);
    const registry = createFullRegistry(
      createRouterFetchers(router, {
        resolve: (q, opts) => resolver.resolve(q, opts),
      })
    );

    const ratingsCap = registry.get('company.ratings')!;
    const cnRes = await ratingsCap.execute({ symbol: '600519.SH' });
    expect(cnRes.provenance.provider).toBe('eastmoney');
    expect(cnRes.data).toMatchObject({
      symbol: '600519.SH',
      recommend: 'strong_buy',
      // (1610.00 + 1716.96) / 2 = 1663.48 (superseded 1430.00 excluded!)
      target: 1663.48,
      analyst: {
        industryName: '白酒Ⅱ',
        lowestTarget: 1610,
        highestTarget: 1716.96,
        distribution: { buy: 34, hold: 0, sell: 0, strongBuy: 26, over: 8, total: 34 },
      },
      institutional: { currency: 'CNY' },
    });

    const hkRes = await ratingsCap.execute({ symbol: '0700.HK' });
    expect(hkRes.provenance.provider).toBe('eastmoney');
    expect(hkRes.data).toMatchObject({
      symbol: '0700.HK',
      recommend: 'strong_buy',
      // (488 + 600 + 615) / 3 = 567.67
      target: 567.67,
      analyst: {
        lowestTarget: 488,
        highestTarget: 615,
        distribution: { buy: 3, hold: 0, sell: 0, total: 3 },
      },
      institutional: { currency: 'HKD' },
    });
  });

  it('merges CN disclosures, CN ex-dividends, and HK ex-dividends chronologically and pre-filters US-only symbol arrays', async () => {
    expect(inferInputMarket({ symbols: ['AAPL.US', 'NVDA.US'] })).toBe('US');
    expect(inferInputMarket({ symbols: ['600519.SH', '300750.SZ'] })).toBe('CN');
    expect(inferInputMarket({ symbols: ['AAPL.US', '0700.HK', '600519.SH'] })).toBeUndefined();

    const eastmoney = new EastmoneyFinancialDataProvider({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('RPT_PUBLIC_BS_APPOIN')) {
          return jsonResponse({
            result: {
              data: [
                {
                  SECUCODE: '600519.SH',
                  SECURITY_NAME_ABBR: '贵州茅台',
                  REPORT_TYPE_NAME: '2026年 年报',
                  APPOINT_PUBLISH_DATE: '2027-04-26 00:00:00',
                  IS_PUBLISH: '0',
                  TRADE_MARKET: '上交所主板',
                },
              ],
            },
          });
        }
        if (url.includes('RPT_SHAREBONUS_DET')) {
          return jsonResponse({
            result: {
              data: [
                {
                  SECUCODE: '000596.SZ',
                  SECURITY_NAME_ABBR: '古井贡酒',
                  IMPL_PLAN_PROFILE: '10派10.00元(含税)',
                  EQUITY_RECORD_DATE: '2026-12-25 00:00:00',
                  EX_DIVIDEND_DATE: '2026-12-28 00:00:00',
                  DIVIDENT_RATIO: 0.00956,
                },
              ],
            },
          });
        }
        if (url.includes('RPT_HKF10_INFO_DIVIDEND')) {
          return jsonResponse({
            result: {
              data: [
                {
                  SECUCODE: '09888.HK',
                  SECURITY_NAME_ABBR: '百度集团-W',
                  ASSIGN_PERIOD: '特别分配',
                  EX_DIVIDEND_DATE: '2026-12-29 00:00:00',
                  DIVIDEND_DATE: '2027-01-29',
                  PLAN_EXPLAIN: '每股派美元0.055元',
                },
              ],
            },
          });
        }
        return jsonResponse({}, 404);
      },
    });

    const router = new ProviderRouter();
    router.register(eastmoney);
    const registry = createFullRegistry(createRouterFetchers(router));
    const eventsCap = registry.get('research.events')!;

    const res = await eventsCap.execute({
      eventType: 'financial',
      start: '2026-12-26',
    });
    expect(res.provenance.provider).toBe('eastmoney');
    const eventItems = res.data as Array<{ symbol: string; type: string }>;
    expect(eventItems).toHaveLength(3);
    // Chronological order: 2026-12-28 (000596.SZ) -> 2026-12-29 (9888.HK normalized from 09888.HK!) -> 2027-04-26 (600519.SH)
    expect(eventItems.map((e) => e.symbol)).toEqual(['000596.SZ', '9888.HK', '600519.SH']);
    expect(eventItems.map((e) => e.type)).toEqual(['dividend', 'dividend', 'report']);

    // Unsupported calendar subtype fails honestly so router can fail over or report unsupported.
    const closedRes = await eastmoney.execute('research.events', { eventType: 'closed' });
    expect(closedRes.ok).toBe(false);
    if (!closedRes.ok) {
      expect(closedRes.error.code).toBe('UNSUPPORTED_CAPABILITY');
    }
  });
});
