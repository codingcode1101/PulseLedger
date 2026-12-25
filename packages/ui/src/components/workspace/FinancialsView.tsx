import React, { useEffect, useMemo, useState } from 'react';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import type {
  CalcIndex,
  FinancialReport,
  FinancialReportAccount,
  FinancialReportIndicator,
  FinancialReportValue,
  StaticInfo,
} from '@finagent/core';
import { activeSymbolAtom } from '../../atoms';
import { useFinagentClient } from '../../client';
import { currencyForSymbol } from '../../lib/money';

const DASH = '\u2014';
const MAX_DISPLAY_PERIODS = 5;

type StatementTab = 'IS' | 'BS' | 'CF';
type PeriodFilter = 'qf' | 'af' | 'saf';

const fmtNumber = (value: number): string => value.toLocaleString();
const fmtPercent = (value: number): string => `${value.toFixed(2)}%`;

function isPerShareField(field: string): boolean {
  return /eps|bps|dps|pershare/i.test(field);
}

function isRatioField(field: string): boolean {
  return /currentratio|quickratio/i.test(field);
}

function isPercentAccount(account: FinancialReportAccount): boolean {
  if (account.percent === true) return true;
  return /margin|mgn|roe|roa/i.test(account.field);
}

/**
 * Compact, locale-aware institutional scale formatting for statement cells.
 * Preserves explicit `0` as `0.00` and missing values as em dash `—`.
 */
function formatStatementValue(
  value: number | undefined,
  account: FinancialReportAccount,
  isZh: boolean
): string {
  if (value === undefined || !Number.isFinite(value)) return DASH;
  if (isPercentAccount(account)) {
    return `${value.toFixed(2)}%`;
  }
  if (isPerShareField(account.field) || isRatioField(account.field)) {
    return value.toFixed(2);
  }
  const abs = Math.abs(value);
  if (abs === 0) return '0.00';

  if (isZh) {
    if (abs >= 1e12) return `${(value / 1e12).toFixed(2)}万亿`;
    if (abs >= 1e8) return `${(value / 1e8).toFixed(2)}亿`;
    if (abs >= 1e4) return `${(value / 1e4).toFixed(2)}万`;
    return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }

  if (abs >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${(value / 1e3).toFixed(2)}K`;
  return value.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function parseYoyNumber(raw: string | undefined): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().replace(/%$/, '');
  if (!cleaned || cleaned === '-') return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function cleanAccountLabel(name: string): string {
  return name.replace(/\([A-Z]{3}\)\s*$/i, '').trim() || name;
}

interface ExtractedMetric {
  account?: FinancialReportAccount;
  latest?: FinancialReportValue;
}

function findLatestMetric(
  report: FinancialReport | null,
  statementKey: StatementTab,
  fieldCandidates: string[]
): ExtractedMetric {
  const stmt = report?.statements?.[statementKey];
  if (!stmt) return {};
  for (const field of fieldCandidates) {
    for (const indicator of stmt.indicators ?? []) {
      const account = indicator.accounts.find((acc) => acc.field === field);
      if (account && account.values.length > 0) {
        const sorted = [...account.values].sort((a, b) => b.fpEnd - a.fpEnd);
        const latest = sorted.find((v) => v.value !== undefined) ?? sorted[0];
        return { account, latest };
      }
    }
  }
  return {};
}

interface LedgerColumn {
  key: string;
  period: string;
  fpEnd: number;
}

function collectLedgerColumns(indicators: FinancialReportIndicator[]): LedgerColumn[] {
  const byPeriod = new Map<string, LedgerColumn>();
  for (const indicator of indicators) {
    for (const account of indicator.accounts) {
      for (const v of account.values) {
        const existing = byPeriod.get(v.period);
        if (!existing || v.fpEnd > existing.fpEnd) {
          byPeriod.set(v.period, { key: v.period, period: v.period, fpEnd: v.fpEnd });
        }
      }
    }
  }
  return [...byPeriod.values()]
    .sort((a, b) => b.fpEnd - a.fpEnd)
    .slice(0, MAX_DISPLAY_PERIODS);
}

function detectReportCurrency(
  report: FinancialReport | null,
  staticInfo: StaticInfo | null,
  symbol: string
): string {
  for (const key of ['IS', 'BS', 'CF'] as const) {
    const ccy = report?.statements?.[key]?.indicators?.find((ind) => ind.currency)?.currency;
    if (ccy) return ccy.toUpperCase();
  }
  if (staticInfo?.currency) return staticInfo.currency.toUpperCase();
  return currencyForSymbol(symbol);
}

interface RowProps {
  label: string;
  value: string;
}

const Row: React.FC<RowProps> = ({ label, value }) => (
  <tr className="border-b border-border/70 last:border-b-0">
    <td className="h-9 py-1.5 pr-4 text-[12px] text-foreground/56">{label}</td>
    <td className="h-9 py-1.5 text-right font-mono text-[13px] font-medium tabular-nums text-foreground">
      {value}
    </td>
  </tr>
);

const YoyDelta: React.FC<{ raw?: string }> = ({ raw }) => {
  const num = parseYoyNumber(raw);
  if (num === undefined) return null;
  const sign = num > 0 ? '+' : '';
  const tone =
    num > 0 ? 'text-positive' : num < 0 ? 'text-negative' : 'text-foreground/44';
  return (
    <span className={`font-mono text-[11px] tabular-nums ${tone}`}>
      {sign}
      {num.toFixed(2)}%
    </span>
  );
};

export const FinancialsView: React.FC = () => {
  const { t, i18n } = useTranslation();
  const client = useFinagentClient();
  const symbol = useAtomValue(activeSymbolAtom);
  const isZh = (i18n.language ?? '').toLowerCase().startsWith('zh');

  const [statementTab, setStatementTab] = useState<StatementTab>('IS');
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter>('qf');

  const [calcState, setCalcState] = useState<{ symbol: string; data: CalcIndex | null } | null>(null);
  const [infoState, setInfoState] = useState<{ symbol: string; data: StaticInfo | null } | null>(null);
  const [reportState, setReportState] = useState<{
    symbol: string;
    filter: PeriodFilter;
    loading: boolean;
    report: FinancialReport | null;
    unavailable: boolean;
  } | null>(null);

  // Valuation + Static Info per-symbol fetch (strictly symbol-isolated).
  useEffect(() => {
    if (!symbol) {
      setCalcState(null);
      setInfoState(null);
      return;
    }

    let cancelled = false;
    setCalcState(null);
    setInfoState(null);

    client.market
      .getCalcIndex(symbol)
      .then((res) => {
        if (!cancelled) setCalcState({ symbol, data: res.ok ? res.data : null });
      })
      .catch(() => {
        if (!cancelled) setCalcState({ symbol, data: null });
      });

    client.market
      .getStaticInfo(symbol)
      .then((res) => {
        if (!cancelled) setInfoState({ symbol, data: res.ok ? res.data : null });
      })
      .catch(() => {
        if (!cancelled) setInfoState({ symbol, data: null });
      });

    return () => {
      cancelled = true;
    };
  }, [client, symbol]);

  // Three-statement FinancialReport fetch per (symbol, periodFilter).
  useEffect(() => {
    if (!symbol) {
      setReportState(null);
      return;
    }

    const fetcher = client.market.getFinancialReport;
    if (typeof fetcher !== 'function') {
      setReportState({
        symbol,
        filter: periodFilter,
        loading: false,
        report: null,
        unavailable: true,
      });
      return;
    }

    let cancelled = false;
    setReportState({
      symbol,
      filter: periodFilter,
      loading: true,
      report: null,
      unavailable: false,
    });

    fetcher({ symbol, kind: 'ALL', report: periodFilter })
      .then((res) => {
        if (cancelled) return;
        if (res.ok && res.data) {
          setReportState({
            symbol,
            filter: periodFilter,
            loading: false,
            report: res.data,
            unavailable: false,
          });
        } else {
          setReportState({
            symbol,
            filter: periodFilter,
            loading: false,
            report: null,
            unavailable: true,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReportState({
            symbol,
            filter: periodFilter,
            loading: false,
            report: null,
            unavailable: true,
          });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, symbol, periodFilter]);

  const calcIndex = calcState?.symbol === symbol ? calcState.data : null;
  const staticInfo = infoState?.symbol === symbol ? infoState.data : null;
  const activeReportState =
    reportState?.symbol === symbol && reportState.filter === periodFilter ? reportState : null;
  const report = activeReportState?.report ?? null;
  const reportLoading = activeReportState ? activeReportState.loading : Boolean(symbol);

  const reportCurrency = useMemo(
    () => (symbol ? detectReportCurrency(report, staticInfo, symbol) : 'USD'),
    [report, staticInfo, symbol]
  );

  const highlights = useMemo(() => {
    const rev = findLatestMetric(report, 'IS', ['OperatingRevenue', 'TotalRevenue']);
    const net = findLatestMetric(report, 'IS', ['NetIncome', 'ParentNetProfit']);
    const grossMgn = findLatestMetric(report, 'IS', ['GrossMgn']);
    const netMgn = findLatestMetric(report, 'IS', ['NetProfitMargin']);
    const roe = findLatestMetric(report, 'IS', ['ROE']);
    const ocf = findLatestMetric(report, 'CF', ['OperatingCashFlow']);
    return { rev, net, grossMgn, netMgn, roe, ocf };
  }, [report]);

  if (!symbol) return null;

  const activeIndicators = report?.statements?.[statementTab]?.indicators ?? [];
  const columns = collectLedgerColumns(activeIndicators);
  const hasAnyStatement = Boolean(
    report?.statements?.IS || report?.statements?.BS || report?.statements?.CF
  );

  const statementTabs: Array<{ id: StatementTab; label: string }> = [
    { id: 'IS', label: t('security.financials.incomeStatement') },
    { id: 'BS', label: t('security.financials.balanceSheet') },
    { id: 'CF', label: t('security.financials.cashFlow') },
  ];

  const periodOptions: Array<{ id: PeriodFilter; label: string }> = [
    { id: 'qf', label: t('security.financials.periodAll') },
    { id: 'af', label: t('security.financials.periodAnnual') },
    { id: 'saf', label: t('security.financials.periodInterim') },
  ];

  const latestPeriodTag =
    highlights.rev.latest?.period ??
    highlights.net.latest?.period ??
    columns[0]?.period;

  return (
    <div className="space-y-4 p-4" data-testid="financials-view">
      {/* 1. Quiet 4-cell Fundamental Snapshot Strip (rendered when statement metrics exist) */}
      {hasAnyStatement && (
        <section
          className="grid grid-cols-2 divide-y divide-border rounded-[12px] border border-border bg-surface lg:grid-cols-4 lg:divide-x lg:divide-y-0"
          data-testid="financials-highlights"
        >
          <div className="px-4 py-3">
            <div className="flex items-center justify-between gap-2 text-[11px] text-foreground/52">
              <span>{t('security.financials.highlightRevenue')}</span>
              {latestPeriodTag && (
                <span className="font-mono text-[10px] text-foreground/38">{latestPeriodTag}</span>
              )}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-mono text-[16px] font-semibold tabular-nums text-foreground">
                {highlights.rev.account
                  ? formatStatementValue(highlights.rev.latest?.value, highlights.rev.account, isZh)
                  : DASH}
              </span>
              <YoyDelta raw={highlights.rev.latest?.yoy} />
            </div>
          </div>

          <div className="border-l border-border px-4 py-3 lg:border-l-0">
            <div className="text-[11px] text-foreground/52">
              {t('security.financials.highlightNetIncome')}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-mono text-[16px] font-semibold tabular-nums text-foreground">
                {highlights.net.account
                  ? formatStatementValue(highlights.net.latest?.value, highlights.net.account, isZh)
                  : DASH}
              </span>
              <YoyDelta raw={highlights.net.latest?.yoy} />
            </div>
          </div>

          <div className="px-4 py-3">
            <div className="text-[11px] text-foreground/52">
              {t('security.financials.highlightMargins')}
            </div>
            <div className="mt-1 flex items-baseline gap-2 font-mono text-[15px] font-semibold tabular-nums text-foreground">
              <span>
                {highlights.grossMgn.latest?.value != null
                  ? fmtPercent(highlights.grossMgn.latest.value)
                  : DASH}
              </span>
              <span className="text-foreground/30">/</span>
              <span className="text-[13px] font-medium text-foreground/74">
                {highlights.netMgn.latest?.value != null
                  ? fmtPercent(highlights.netMgn.latest.value)
                  : DASH}
              </span>
            </div>
          </div>

          <div className="border-l border-border px-4 py-3 lg:border-l-0">
            <div className="text-[11px] text-foreground/52">
              {t('security.financials.highlightRoeOcf')}
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 font-mono text-[15px] font-semibold tabular-nums text-foreground">
              <span className="whitespace-nowrap">
                {highlights.roe.latest?.value != null
                  ? fmtPercent(highlights.roe.latest.value)
                  : DASH}
              </span>
              <span className="text-foreground/30">/</span>
              <span className="whitespace-nowrap text-[13px] font-medium text-foreground/74">
                {highlights.ocf.account
                  ? formatStatementValue(highlights.ocf.latest?.value, highlights.ocf.account, isZh)
                  : DASH}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* 2. Multi-Period Financial Statements Ledger (IS / BS / CF) */}
      <section
        className="overflow-hidden rounded-[12px] border border-border bg-surface"
        data-testid="financials-statements-ledger"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-muted/45 px-3.5 py-2.5">
          <div
            className="inline-flex rounded-[8px] border border-border bg-surface p-0.5"
            role="tablist"
            aria-label={t('security.financials.statementsTitle')}
          >
            {statementTabs.map((tab) => {
              const active = statementTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`statement-tab-${tab.id}`}
                  onClick={() => setStatementTab(tab.id)}
                  className={`rounded-[6px] px-3 py-1 text-[12px] font-medium transition-colors ${
                    active
                      ? 'bg-accent text-accent-foreground'
                      : 'text-foreground/62 hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="rounded-md bg-surface px-2 py-0.5 font-mono text-[11px] text-foreground/54 ring-1 ring-border"
              data-testid="financials-currency-pill"
            >
              {t('security.financials.currencyLabel', { currency: reportCurrency })}
            </span>

            <div className="inline-flex rounded-[8px] border border-border bg-surface p-0.5">
              {periodOptions.map((opt) => {
                const active = periodFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`period-filter-${opt.id}`}
                    onClick={() => setPeriodFilter(opt.id)}
                    className={`rounded-[6px] px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-surface-muted text-foreground'
                        : 'text-foreground/52 hover:text-foreground'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {reportLoading ? (
          <div
            className="px-4 py-8 text-center text-[12px] text-foreground/48"
            data-testid="financials-loading"
          >
            {t('security.financials.loadingStatements')}
          </div>
        ) : !hasAnyStatement ? (
          <div
            className="px-4 py-8 text-center text-[12px] text-foreground/52"
            data-testid="financials-unavailable"
          >
            {t('security.financials.statementsUnavailable')}
          </div>
        ) : columns.length === 0 ? (
          <div
            className="px-4 py-8 text-center text-[12px] text-foreground/52"
            data-testid="financials-empty-filter"
          >
            {t('security.financials.noStatementRows')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[12px]" data-testid="financials-table">
              <thead>
                <tr className="border-b border-border bg-surface-muted/25">
                  <th className="sticky left-0 z-10 min-w-[168px] bg-surface px-4 py-2.5 text-left text-[11px] font-medium text-foreground/52">
                    {t('security.financials.lineItem')}
                  </th>
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      className="min-w-[116px] px-3.5 py-2.5 text-right font-mono text-[11px] font-medium tabular-nums text-foreground/56"
                    >
                      {col.period}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeIndicators.map((indicator, indIdx) => (
                  <React.Fragment key={`${indicator.title}-${indIdx}`}>
                    {activeIndicators.length > 1 && indicator.title && (
                      <tr className="border-b border-border/70 bg-surface-muted/35">
                        <td
                          colSpan={columns.length + 1}
                          className="px-4 py-1.5 text-[11px] font-medium text-foreground/62"
                        >
                          {indicator.title}
                        </td>
                      </tr>
                    )}
                    {indicator.accounts.map((account) => {
                      const byPeriod = new Map<string, FinancialReportValue>();
                      for (const entry of account.values) {
                        if (!byPeriod.has(entry.period)) {
                          byPeriod.set(entry.period, entry);
                        }
                      }
                      return (
                        <tr
                          key={account.field}
                          data-testid={`statement-row-${account.field}`}
                          className="border-b border-border/60 transition-colors last:border-b-0 hover:bg-surface-muted/30"
                        >
                          <td className="sticky left-0 z-10 bg-surface px-4 py-2.5 pr-3 text-[12px] text-foreground/80">
                            {cleanAccountLabel(account.name || account.field)}
                          </td>
                          {columns.map((col) => {
                            const cell = byPeriod.get(col.period);
                            const formatted = formatStatementValue(cell?.value, account, isZh);
                            return (
                              <td
                                key={col.key}
                                className="px-3.5 py-2 text-right align-top font-mono tabular-nums"
                              >
                                <div className="text-[13px] font-medium text-foreground">
                                  {formatted}
                                </div>
                                {cell?.yoy && (
                                  <div className="mt-0.5 leading-tight">
                                    <YoyDelta raw={cell.yoy} />
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3. Valuation & Per-Share Reference Panels */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <section className="rounded-[12px] border border-border bg-surface p-4">
          <h3 className="mb-2 text-[12px] font-medium text-foreground/60">
            {t('security.financials.valuationMetrics')}
          </h3>
          <table className="w-full">
            <tbody>
              <Row
                label={t('security.financials.pe')}
                value={calcIndex?.pe != null ? calcIndex.pe.toFixed(2) : DASH}
              />
              <Row
                label={t('security.financials.pb')}
                value={calcIndex?.pb != null ? calcIndex.pb.toFixed(2) : DASH}
              />
              <Row
                label={t('security.financials.dpsRate')}
                value={calcIndex?.dpsRate != null ? fmtPercent(calcIndex.dpsRate) : DASH}
              />
              <Row
                label={t('security.financials.turnoverRate')}
                value={
                  calcIndex?.turnoverRate != null
                    ? fmtPercent(calcIndex.turnoverRate)
                    : DASH
                }
              />
              <Row
                label={t('security.financials.totalMarketValue')}
                value={
                  calcIndex?.totalMarketValue != null
                    ? fmtNumber(calcIndex.totalMarketValue)
                    : DASH
                }
              />
            </tbody>
          </table>
        </section>

        <section className="rounded-[12px] border border-border bg-surface p-4">
          <h3 className="mb-2 text-[12px] font-medium text-foreground/60">
            {t('security.financials.staticInfo')}
          </h3>
          <table className="w-full">
            <tbody>
              <Row
                label={t('security.financials.eps')}
                value={staticInfo?.eps != null ? staticInfo.eps.toFixed(2) : DASH}
              />
              <Row
                label={t('security.financials.epsTtm')}
                value={staticInfo?.epsTtm != null ? staticInfo.epsTtm.toFixed(2) : DASH}
              />
              <Row
                label={t('security.financials.dps')}
                value={
                  staticInfo?.dividend != null ? staticInfo.dividend.toFixed(4) : DASH
                }
              />
              <Row
                label={t('security.financials.bps')}
                value={staticInfo?.bps != null ? staticInfo.bps.toFixed(2) : DASH}
              />
              <Row
                label={t('security.financials.totalShares')}
                value={
                  staticInfo?.totalShares != null
                    ? fmtNumber(staticInfo.totalShares)
                    : DASH
                }
              />
              <Row
                label={t('security.financials.circulatingShares')}
                value={
                  staticInfo?.circulatingShares != null
                    ? fmtNumber(staticInfo.circulatingShares)
                    : DASH
                }
              />
            </tbody>
          </table>
        </section>
      </div>
    </div>
  );
};
