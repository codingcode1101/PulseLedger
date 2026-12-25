import { afterAll, beforeAll, expect, it } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createStore, Provider } from 'jotai';
import type {
  ApiResult,
  CalcIndex,
  FinancialReport,
  InstitutionRating,
  Quote,
  ResearchReport,
  StaticInfo,
} from '@finagent/core';
import { formatDateTime } from '@finagent/i18n';
import { installHappyDom } from '../../test/setupHappyDom';
import { TestI18n } from '../../test/testI18n';
import { FinagentClientProvider, fallbackClient, type FinagentClient } from '../../client';
import { quoteCacheAtomFamily } from '../../atoms/quoteAtoms';
import {
  buildValuationBenchmarks,
  computeRatingSummary,
  countVerifiedSources,
} from './KeyMetricsBenchmark';
import { ResearchReportView } from './ResearchReportView';

let restore: () => void;
// `./ResearchMarketWorkspace` pulls in the canvas chart (`klinecharts`), whose
// module initializer touches `window` — import it only after happy-dom is up,
// like `ResearchPanel.test.tsx` does.
let ResearchMarketWorkspace: typeof import('./ResearchMarketWorkspace')['ResearchMarketWorkspace'];

beforeAll(async () => {
  restore = installHappyDom().restore;
  ({ ResearchMarketWorkspace } = await import('./ResearchMarketWorkspace'));
});

afterAll(() => restore());

/** Epoch SECONDS — the repo convention for `Quote.timestamp`. */
const QUOTE_TS_SECONDS = 1_732_180_800;

const US_QUOTE: Quote = {
  symbol: 'NVDA.US',
  lastPrice: 812.31,
  change: 12.34,
  changePercent: 1.54,
  volume: 1_200_000,
  timestamp: QUOTE_TS_SECONDS,
  high: 815,
  low: 800,
  open: 805,
  prevClose: 800,
};

const US_INFO: StaticInfo = { symbol: 'NVDA.US', name: 'NVIDIA Corporation', currency: 'USD' };

const HK_QUOTE: Quote = {
  symbol: '0700.HK',
  lastPrice: 350,
  change: -1.5,
  changePercent: -0.43,
  volume: 8_000_000,
  timestamp: QUOTE_TS_SECONDS,
  high: 355,
  low: 348,
  open: 352,
  prevClose: 351.5,
};

const HK_INFO: StaticInfo = { symbol: '0700.HK', name: 'Tencent Holdings', currency: 'HKD' };

function stubClient(quote: Quote, info: StaticInfo): FinagentClient {
  return {
    ...fallbackClient,
    market: {
      ...fallbackClient.market,
      getQuote: async () => ({ ok: true, data: quote }) as ApiResult<Quote>,
      getStaticInfo: async () => ({ ok: true, data: info }) as ApiResult<StaticInfo>,
      // Keep the chart on its empty branch so the canvas chart never mounts.
      getKline: async () =>
        ({ ok: false, error: { code: 'NO_CHART', message: 'no chart data' } }) as ApiResult<never>,
    },
  };
}

async function renderWorkspace(quote: Quote, info: StaticInfo) {
  const store = createStore();
  store.set(quoteCacheAtomFamily(quote.symbol), {
    data: quote,
    timestamp: Date.now(),
    loading: false,
    error: null,
    isDemo: false,
  });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <TestI18n>
        <Provider store={store}>
          <FinagentClientProvider client={stubClient(quote, info)}>
            <ResearchMarketWorkspace
              symbol={quote.symbol}
              report={null}
              activeRun={null}
              loading={false}
              onStart={() => undefined}
            />
          </FinagentClientProvider>
        </Provider>
      </TestI18n>
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { container, root };
}

async function textOf(quote: Quote, info: StaticInfo, selector: string): Promise<string> {
  const { container, root } = await renderWorkspace(quote, info);
  try {
    return container.querySelector(selector)?.textContent ?? '';
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

it('formats the quote price through the unified money layer', async () => {
  const price = await textOf(US_QUOTE, US_INFO, '.folio-research-price-line strong');
  // en-US: `$812.31`. The old local helper produced "812.31 USD" — the
  // "plain number + ISO code" shape `lib/money.ts` reserves for currencies it
  // cannot format, which made one USD quote render two ways in the same app.
  expect(price).toBe('$812.31');
});

it('prices a Hong Kong instrument in HKD, not "<number> HKD"', async () => {
  // The old helper rendered `350.00 HKD`; the unified layer renders `HK$350.00`,
  // matching every other quote surface in the app.
  const price = await textOf(HK_QUOTE, HK_INFO, '.folio-research-price-line strong');
  expect(price).toBe('HK$350.00');
});

it('formats the open/high/low/prev-close strip through the unified money layer', async () => {
  const strip = await textOf(HK_QUOTE, HK_INFO, '.folio-research-stat-strip');
  const money = strip.match(/HK\$[\d,.]+/g) ?? [];
  // open, high, low, prevClose — the volume/market-status cells are not money.
  expect(money).toEqual(['HK$352.00', 'HK$355.00', 'HK$348.00', 'HK$351.50']);
});

it('formats the last-updated line through the i18n date layer', async () => {
  const meta = await textOf(US_QUOTE, US_INFO, '.folio-research-market-meta');
  // The old line used `new Date(ts).toLocaleString()`, which follows the OS
  // locale instead of the app locale chosen in the UI.
  expect(meta).toContain(formatDateTime(QUOTE_TS_SECONDS * 1000));
});

it('builds honest multi-year valuation benchmarks without inventing historical PE/PB series', () => {
  const calcIndex: CalcIndex = { symbol: '600519.SH', pe: 23.3, pb: 8.0, dpsRate: 3.5 };
  const financialReport: FinancialReport = {
    symbol: '600519.SH',
    report: 'af',
    statements: {
      IS: {
        indicators: [
          {
            title: '利润表',
            currency: 'CNY',
            accounts: [
              {
                field: 'OperatingRevenue',
                name: '营业总收入(CNY)',
                values: [
                  { fpEnd: 300, period: 'FY 2025', year: 2025, value: 1700e8, yoy: '+15.66%' },
                  { fpEnd: 200, period: 'FY 2024', year: 2024, value: 1500e8, yoy: '+18.04%' },
                  { fpEnd: 100, period: 'FY 2023', year: 2023, value: 1270e8, yoy: '+16.50%' },
                ],
              },
              {
                field: 'GrossMgn',
                name: '销售毛利率(CNY)',
                percent: true,
                values: [
                  { fpEnd: 300, period: 'FY 2025', year: 2025, value: 92.1 },
                  { fpEnd: 200, period: 'FY 2024', year: 2024, value: 91.8 },
                  { fpEnd: 100, period: 'FY 2023', year: 2023, value: 91.5 },
                ],
              },
              {
                field: 'BasicEPS',
                name: '基本每股收益(CNY)',
                values: [
                  { fpEnd: 300, period: 'FY 2025', year: 2025, value: 66.0 },
                  { fpEnd: 200, period: 'FY 2024', year: 2024, value: 58.0 },
                  { fpEnd: 100, period: 'FY 2023', year: 2023, value: 56.0 },
                ],
              },
            ],
          },
        ],
      },
    },
  };

  const model = buildValuationBenchmarks({
    calcIndex,
    staticInfo: { symbol: '600519.SH', name: '贵州茅台', currency: 'CNY' },
    financialReport,
    reportCadence: 'af',
  });

  expect(model.basis).toBe('annual');
  expect(model.maxSampleCount).toBe(3);

  const peRow = model.rows.find((row) => row.id === 'pe')!;
  expect(peRow.current).toBe('23.30x');
  expect(peRow.historicalAvg).toBe('—');
  expect(peRow.delta).toBe('—');

  const grossRow = model.rows.find((row) => row.id === 'grossMargin')!;
  expect(grossRow.current).toBe('92.10%');
  expect(grossRow.historicalAvg).toBe('91.80%');
  expect(grossRow.delta).toBe('+30 bps');
  expect(grossRow.deltaTone).toBe('positive');

  const epsRow = model.rows.find((row) => row.id === 'basicEps')!;
  expect(epsRow.current).toBe('66.00');
  expect(epsRow.historicalAvg).toBe('60.00');
  expect(epsRow.delta).toBe('+10.0%');
});

it('renders target price, implied upside, and verified source count in workspace and report view', async () => {
  const rating: InstitutionRating = {
    symbol: 'NVDA.US',
    recommend: 'strong_buy',
    target: 893.541,
    analyst: {
      distribution: { buy: 38, hold: 4, sell: 0, total: 42 },
      lowestTarget: 760,
      highestTarget: 1000,
    },
  };

  const summary = computeRatingSummary(rating, US_QUOTE.lastPrice, 'USD');
  expect(summary.consensusKey).toBe('strongBuy');
  expect(summary.targetPriceText).toBe('$893.54');
  expect(summary.impliedReturnText).toBe('+10.00%');
  expect(summary.impliedTone).toBe('positive');

  const report: ResearchReport = {
    id: 'rep-nvda-1',
    symbol: 'NVDA.US',
    generatedAt: QUOTE_TS_SECONDS * 1000,
    runStatus: 'completed',
    stance: 'bullish',
    confidence: 0.84,
    summary: 'Data-center demand remains strong.',
    sections: [
      {
        key: 'valuation',
        title: 'Valuation',
        verdict: 'positive',
        summary: 'Supported by forward growth.',
        evidence: [
          {
            runId: 'cap-1',
            capabilityId: 'company.valuation',
            claim: 'PE 35x',
            fetchedAt: QUOTE_TS_SECONDS * 1000,
          },
        ],
      },
    ],
    bullCase: ['Strong AI capex'],
    bearCase: ['Supply constraints'],
    catalysts: ['Next earnings'],
    risks: ['Customer concentration'],
    capabilityRuns: [
      { runId: 'cap-0', capabilityId: 'market.quote', status: 'success' },
      { runId: 'cap-1', capabilityId: 'company.valuation', status: 'success' },
      { runId: 'cap-2', capabilityId: 'company.financials', status: 'success' },
      { runId: 'cap-3', capabilityId: 'research.news', status: 'success' },
    ],
  };

  expect(countVerifiedSources(report)).toBe(4);

  const client: FinagentClient = {
    ...stubClient(US_QUOTE, US_INFO),
    market: {
      ...stubClient(US_QUOTE, US_INFO).market,
      getInstitutionRating: async () => ({ ok: true, data: rating }),
    },
  };

  const store = createStore();
  store.set(quoteCacheAtomFamily(US_QUOTE.symbol), {
    data: US_QUOTE,
    timestamp: Date.now(),
    loading: false,
    error: null,
    isDemo: false,
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <TestI18n>
          <Provider store={store}>
            <FinagentClientProvider client={client}>
              <ResearchMarketWorkspace
                symbol={US_QUOTE.symbol}
                report={report}
                activeRun={null}
                loading={false}
                onStart={() => undefined}
              />
              <ResearchReportView report={report} />
            </FinagentClientProvider>
          </Provider>
        </TestI18n>
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(container.querySelector('[data-testid="decision-price-target"]')?.textContent).toContain(
      '$893.54'
    );
    expect(
      container.querySelector('[data-testid="decision-potential-return"]')?.textContent
    ).toContain('+10.00%');
    expect(
      container.querySelector('[data-testid="research-verified-sources"]')?.textContent
    ).toContain('Based on 4 verified sources');
    expect(
      container.querySelector('[data-testid="research-target-price-card"]')?.textContent
    ).toContain('Strong Buy');
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
