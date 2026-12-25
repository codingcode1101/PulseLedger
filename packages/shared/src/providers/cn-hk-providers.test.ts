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
