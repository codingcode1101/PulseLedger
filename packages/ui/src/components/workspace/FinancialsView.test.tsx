import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider, createStore } from 'jotai';
import type { FinancialReport } from '@finagent/core';
import { installHappyDom } from '../../test/setupHappyDom';
import { TestI18n } from '../../test/testI18n';
import { FinagentClientProvider, fallbackClient, type FinagentClient } from '../../client';
import { activeSymbolAtom } from '../../atoms';

let restoreDom: () => void;
let FinancialsView: typeof import('./FinancialsView')['FinancialsView'];

beforeAll(async () => {
  restoreDom = installHappyDom().restore;
  ({ FinancialsView } = await import('./FinancialsView'));
});

afterAll(() => restoreDom());

const SAMPLE_REPORT: FinancialReport = {
  symbol: '600519.SH',
  report: 'qf',
  statements: {
    IS: {
      indicators: [
        {
          title: '利润表',
          currency: 'CNY',
          hasYoy: true,
          periods: ['Q3 2026', 'FY 2025'],
          accounts: [
            {
              field: 'OperatingRevenue',
              name: '营业总收入(CNY)',
              values: [
                { fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 133_283_652_508, yoy: '1.82' },
                { fpEnd: 1767139200, period: 'FY 2025', year: 2025, value: 174_144_000_000, yoy: '15.66' },
              ],
            },
            {
              field: 'FinanceExpense',
              name: '财务费用(CNY)',
              values: [
                { fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 0 },
                { fpEnd: 1767139200, period: 'FY 2025', year: 2025 }, // unreported / missing
              ],
            },
            {
              field: 'NetIncome',
              name: '归母净利润(CNY)',
              values: [
                { fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 64_467_425_981, yoy: '-0.25' },
                { fpEnd: 1767139200, period: 'FY 2025', year: 2025, value: 86_228_000_000, yoy: '15.38' },
              ],
            },
          ],
        },
        {
          title: '盈利能力比率',
          currency: 'CNY',
          accounts: [
            {
              field: 'GrossMgn',
              name: '销售毛利率(%)(CNY)',
              percent: true,
              values: [{ fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 89.58 }],
            },
            {
              field: 'NetProfitMargin',
              name: '销售净利率(%)(CNY)',
              percent: true,
              values: [{ fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 50.94 }],
            },
            {
              field: 'ROE',
              name: '净资产收益率ROE(%)(CNY)',
              percent: true,
              values: [{ fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 24.47 }],
            },
          ],
        },
      ],
    },
    BS: {
      indicators: [
        {
          title: '资产负债表',
          currency: 'CNY',
          accounts: [
            {
              field: 'TotalAssets',
              name: '总资产(CNY)',
              values: [{ fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 298_500_000_000 }],
            },
          ],
        },
      ],
    },
    CF: {
      indicators: [
        {
          title: '现金流量表',
          currency: 'CNY',
          accounts: [
            {
              field: 'OperatingCashFlow',
              name: '经营活动产生的现金流量净额(CNY)',
              values: [{ fpEnd: 1790726400, period: 'Q3 2026', year: 2026, value: 84_058_979_832 }],
            },
          ],
        },
      ],
    },
  },
};

describe('FinancialsView multi-period three-statement ledger', () => {
  it('renders highlight metrics, preserves explicit zero vs missing dash, switches IS/BS/CF tabs, and re-queries period filters', async () => {
    const reportRequests: Array<{ symbol: string; kind?: string; report?: string }> = [];
    const client: FinagentClient = {
      ...fallbackClient,
      market: {
        ...fallbackClient.market,
        getCalcIndex: async () => ({
          ok: true,
          data: { symbol: '600519.SH', pe: 23.3, pb: 8.0, dpsRate: 3.5 },
        }),
        getStaticInfo: async () => ({
          ok: true,
          data: { symbol: '600519.SH', name: '贵州茅台', currency: 'CNY', eps: 51.57 },
        }),
        getFinancialReport: async (req) => {
          reportRequests.push(req);
          return { ok: true, data: SAMPLE_REPORT };
        },
      },
    };

    const store = createStore();
    store.set(activeSymbolAtom, '600519.SH');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <TestI18n>
            <Provider store={store}>
              <FinagentClientProvider client={client}>
                <FinancialsView />
              </FinagentClientProvider>
            </Provider>
          </TestI18n>
        );
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(reportRequests[0]).toEqual({ symbol: '600519.SH', kind: 'ALL', report: 'qf' });

      const highlights = container.querySelector('[data-testid="financials-highlights"]');
      expect(highlights).not.toBeNull();
      expect(highlights?.textContent).toContain('89.58%');
      expect(highlights?.textContent).toContain('24.47%');

      const finExpRow = container.querySelector('[data-testid="statement-row-FinanceExpense"]');
      expect(finExpRow?.textContent).toContain('0.00');
      expect(finExpRow?.textContent).toContain('—');

      const revRow = container.querySelector('[data-testid="statement-row-OperatingRevenue"]');
      expect(revRow?.textContent).toContain('+1.82%');

      // Switch to Balance Sheet tab
      const bsTab = container.querySelector('[data-testid="statement-tab-BS"]') as HTMLButtonElement;
      await act(async () => {
        bsTab.click();
      });
      expect(container.querySelector('[data-testid="statement-row-TotalAssets"]')).not.toBeNull();

      // Switch to Cash Flow tab
      const cfTab = container.querySelector('[data-testid="statement-tab-CF"]') as HTMLButtonElement;
      await act(async () => {
        cfTab.click();
      });
      expect(container.querySelector('[data-testid="statement-row-OperatingCashFlow"]')).not.toBeNull();

      // Switch period filter to Annual ('af')
      const annualBtn = container.querySelector('[data-testid="period-filter-af"]') as HTMLButtonElement;
      await act(async () => {
        annualBtn.click();
        await new Promise((r) => setTimeout(r, 25));
      });
      expect(reportRequests[1]).toEqual({ symbol: '600519.SH', kind: 'ALL', report: 'af' });
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });

  it('degrades honestly when statements are unavailable while keeping valuation & static metrics visible', async () => {
    const client: FinagentClient = {
      ...fallbackClient,
      market: {
        ...fallbackClient.market,
        getCalcIndex: async () => ({ ok: true, data: { symbol: 'AAPL.US', pe: 31.42 } }),
        getStaticInfo: async () => ({
          ok: true,
          data: { symbol: 'AAPL.US', name: 'Apple Inc.', currency: 'USD', eps: 6.43 },
        }),
        getFinancialReport: async () => ({
          ok: false,
          error: { code: 'UNSUPPORTED_CAPABILITY', message: 'Yahoo Finance has no statements' },
        }),
      },
    };

    const store = createStore();
    store.set(activeSymbolAtom, 'AAPL.US');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          <TestI18n>
            <Provider store={store}>
              <FinagentClientProvider client={client}>
                <FinancialsView />
              </FinagentClientProvider>
            </Provider>
          </TestI18n>
        );
        await new Promise((r) => setTimeout(r, 25));
      });

      expect(container.querySelector('[data-testid="financials-unavailable"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="financials-highlights"]')).toBeNull();
      expect(container.textContent).toContain('31.42');
      expect(container.textContent).toContain('6.43');
    } finally {
      await act(async () => root.unmount());
      container.remove();
    }
  });
});
