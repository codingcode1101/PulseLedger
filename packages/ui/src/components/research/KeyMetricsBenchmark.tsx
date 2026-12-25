import React, { useMemo } from 'react';
import { Scale } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  CalcIndex,
  FinancialReport,
  FinancialReportAccount,
  FinancialReportValue,
  InstitutionRating,
  ResearchReport,
  StaticInfo,
} from '@finagent/core';
import { formatMoney } from '../../lib/money';

const DASH = '\u2014';
const MAX_BENCHMARK_PERIODS = 5;

export type DeltaTone = 'positive' | 'negative' | 'neutral';

export interface BenchmarkMetricRow {
  id:
    | 'pe'
    | 'pb'
    | 'dividendYield'
    | 'grossMargin'
    | 'netMargin'
    | 'roe'
    | 'revenueYoy'
    | 'basicEps';
  labelKey: string;
  current: string;
  periodTag?: string;
  historicalAvg: string;
  sampleCount: number;
  delta: string;
  deltaTone: DeltaTone;
}

export interface ValuationBenchmarkModel {
  rows: BenchmarkMetricRow[];
  hasAnyData: boolean;
  basis: 'annual' | 'periodic' | 'none';
  maxSampleCount: number;
  latestPeriod?: string;
  reportCurrency?: string;
}

function parsePercentString(raw: string | undefined): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().replace(/%$/, '');
  if (!cleaned || cleaned === '-') return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

function findStatementAccount(
  report: FinancialReport | null,
  fieldCandidates: readonly string[]
): FinancialReportAccount | undefined {
  const indicators = report?.statements?.IS?.indicators ?? [];
  for (const field of fieldCandidates) {
    for (const indicator of indicators) {
      const account = indicator.accounts.find((acc) => acc.field === field);
      if (account && account.values.length > 0) return account;
    }
  }
  return undefined;
}

function sortedValues(account: FinancialReportAccount | undefined): FinancialReportValue[] {
  if (!account) return [];
  return [...account.values].sort((a, b) => b.fpEnd - a.fpEnd);
}

function formatBpsDelta(current: number, avg: number): { text: string; tone: DeltaTone } {
  const bps = Math.round((current - avg) * 100);
  if (bps === 0) return { text: '0 bps', tone: 'neutral' };
  return {
    text: `${bps > 0 ? '+' : ''}${bps} bps`,
    tone: bps > 0 ? 'positive' : 'negative',
  };
}

function formatPctDelta(current: number, avg: number): { text: string; tone: DeltaTone } {
  if (!Number.isFinite(avg) || Math.abs(avg) < 1e-9) {
    return { text: DASH, tone: 'neutral' };
  }
  // Avoid misleading percentage signs when average EPS was negative.
  if (avg < 0) {
    const diff = current - avg;
    if (Math.abs(diff) < 0.005) return { text: '0.00', tone: 'neutral' };
    return {
      text: `${diff > 0 ? '+' : ''}${diff.toFixed(2)}`,
      tone: diff > 0 ? 'positive' : 'negative',
    };
  }
  const pct = ((current - avg) / avg) * 100;
  if (Math.abs(pct) < 0.05) return { text: '0.0%', tone: 'neutral' };
  return {
    text: `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`,
    tone: pct > 0 ? 'positive' : 'negative',
  };
}

function buildRatioSeriesRow(
  id: BenchmarkMetricRow['id'],
  labelKey: string,
  account: FinancialReportAccount | undefined
): BenchmarkMetricRow {
  const series = sortedValues(account)
    .filter((entry): entry is FinancialReportValue & { value: number } =>
      entry.value !== undefined && Number.isFinite(entry.value)
    )
    .slice(0, MAX_BENCHMARK_PERIODS);

  if (series.length === 0) {
    return {
      id,
      labelKey,
      current: DASH,
      historicalAvg: DASH,
      sampleCount: 0,
      delta: DASH,
      deltaTone: 'neutral',
    };
  }

  const latest = series[0]!;
  if (series.length < 2) {
    return {
      id,
      labelKey,
      current: `${latest.value.toFixed(2)}%`,
      periodTag: latest.period,
      historicalAvg: DASH,
      sampleCount: 1,
      delta: DASH,
      deltaTone: 'neutral',
    };
  }

  const avg = series.reduce((sum, item) => sum + item.value, 0) / series.length;
  const delta = formatBpsDelta(latest.value, avg);
  return {
    id,
    labelKey,
    current: `${latest.value.toFixed(2)}%`,
    periodTag: latest.period,
    historicalAvg: `${avg.toFixed(2)}%`,
    sampleCount: series.length,
    delta: delta.text,
    deltaTone: delta.tone,
  };
}

function buildYoySeriesRow(
  id: BenchmarkMetricRow['id'],
  labelKey: string,
  account: FinancialReportAccount | undefined
): BenchmarkMetricRow {
  const series = sortedValues(account)
    .map((entry) => ({
      period: entry.period,
      yoy: parsePercentString(entry.yoy),
    }))
    .filter((entry): entry is { period: string; yoy: number } => entry.yoy !== undefined)
    .slice(0, MAX_BENCHMARK_PERIODS);

  if (series.length === 0) {
    return {
      id,
      labelKey,
      current: DASH,
      historicalAvg: DASH,
      sampleCount: 0,
      delta: DASH,
      deltaTone: 'neutral',
    };
  }

  const latest = series[0]!;
  const fmtSignedPct = (val: number) => `${val > 0 ? '+' : ''}${val.toFixed(2)}%`;
  if (series.length < 2) {
    return {
      id,
      labelKey,
      current: fmtSignedPct(latest.yoy),
      periodTag: latest.period,
      historicalAvg: DASH,
      sampleCount: 1,
      delta: DASH,
      deltaTone: 'neutral',
    };
  }

  const avg = series.reduce((sum, item) => sum + item.yoy, 0) / series.length;
  const delta = formatBpsDelta(latest.yoy, avg);
  return {
    id,
    labelKey,
    current: fmtSignedPct(latest.yoy),
    periodTag: latest.period,
    historicalAvg: fmtSignedPct(avg),
    sampleCount: series.length,
    delta: delta.text,
    deltaTone: delta.tone,
  };
}

function buildEpsSeriesRow(
  account: FinancialReportAccount | undefined,
  staticInfo: StaticInfo | null,
  annualBasis: boolean
): BenchmarkMetricRow {
  const series = sortedValues(account)
    .filter((entry): entry is FinancialReportValue & { value: number } =>
      entry.value !== undefined && Number.isFinite(entry.value)
    )
    .slice(0, MAX_BENCHMARK_PERIODS);

  const fallbackCurrent =
    staticInfo?.epsTtm != null && Number.isFinite(staticInfo.epsTtm)
      ? staticInfo.epsTtm
      : staticInfo?.eps != null && Number.isFinite(staticInfo.eps)
        ? staticInfo.eps
        : undefined;

  if (series.length === 0) {
    return {
      id: 'basicEps',
      labelKey: 'research.workspace.metricBasicEps',
      current: fallbackCurrent !== undefined ? fallbackCurrent.toFixed(2) : DASH,
      historicalAvg: DASH,
      sampleCount: 0,
      delta: DASH,
      deltaTone: 'neutral',
    };
  }

  const latest = series[0]!;
  // Only average EPS across full-year (`annual`) reports so cumulative Q1/Q2/Q3
  // seasonality never distorts per-share historical comparisons.
  if (!annualBasis || series.length < 2) {
    return {
      id: 'basicEps',
      labelKey: 'research.workspace.metricBasicEps',
      current: latest.value.toFixed(2),
      periodTag: latest.period,
      historicalAvg: DASH,
      sampleCount: annualBasis ? series.length : 0,
      delta: DASH,
      deltaTone: 'neutral',
    };
  }

  const avg = series.reduce((sum, item) => sum + item.value, 0) / series.length;
  const delta = formatPctDelta(latest.value, avg);
  return {
    id: 'basicEps',
    labelKey: 'research.workspace.metricBasicEps',
    current: latest.value.toFixed(2),
    periodTag: latest.period,
    historicalAvg: avg.toFixed(2),
    sampleCount: series.length,
    delta: delta.text,
    deltaTone: delta.tone,
  };
}

/**
 * Pure builder for the Key Metrics & Historical Benchmark ledger.
 * Never fabricates historical averages for point-in-time multiples (`PE`, `PB`,
 * `Dividend yield`) when the active provider does not report a historical series.
 */
export function buildValuationBenchmarks(input: {
  calcIndex: CalcIndex | null;
  staticInfo: StaticInfo | null;
  financialReport: FinancialReport | null;
  reportCadence?: 'af' | 'qf';
}): ValuationBenchmarkModel {
  const { calcIndex, staticInfo, financialReport } = input;
  const annualBasis = (input.reportCadence ?? financialReport?.report) === 'af';

  const peCurrent =
    calcIndex?.pe != null && Number.isFinite(calcIndex.pe) ? `${calcIndex.pe.toFixed(2)}x` : DASH;
  const pbCurrent =
    calcIndex?.pb != null && Number.isFinite(calcIndex.pb) ? `${calcIndex.pb.toFixed(2)}x` : DASH;
  const divCurrent =
    calcIndex?.dpsRate != null && Number.isFinite(calcIndex.dpsRate)
      ? `${calcIndex.dpsRate.toFixed(2)}%`
      : DASH;

  const grossMarginRow = buildRatioSeriesRow(
    'grossMargin',
    'research.workspace.metricGrossMargin',
    findStatementAccount(financialReport, ['GrossMgn', 'GrossMargin'])
  );
  const netMarginRow = buildRatioSeriesRow(
    'netMargin',
    'research.workspace.metricNetMargin',
    findStatementAccount(financialReport, ['NetProfitMargin', 'NetMargin'])
  );
  const roeRow = buildRatioSeriesRow(
    'roe',
    'research.workspace.metricRoe',
    findStatementAccount(financialReport, ['ROE'])
  );
  const revenueYoyRow = buildYoySeriesRow(
    'revenueYoy',
    'research.workspace.metricRevenueYoy',
    findStatementAccount(financialReport, ['OperatingRevenue', 'TotalRevenue'])
  );
  const basicEpsRow = buildEpsSeriesRow(
    findStatementAccount(financialReport, ['BasicEPS', 'EPS']),
    staticInfo,
    annualBasis
  );

  const rows: BenchmarkMetricRow[] = [
    {
      id: 'pe',
      labelKey: 'research.workspace.metricPe',
      current: peCurrent,
      historicalAvg: DASH,
      sampleCount: 0,
      delta: DASH,
      deltaTone: 'neutral',
    },
    {
      id: 'pb',
      labelKey: 'research.workspace.metricPb',
      current: pbCurrent,
      historicalAvg: DASH,
      sampleCount: 0,
      delta: DASH,
      deltaTone: 'neutral',
    },
    grossMarginRow,
    netMarginRow,
    roeRow,
    revenueYoyRow,
    basicEpsRow,
    {
      id: 'dividendYield',
      labelKey: 'research.workspace.metricDividendYield',
      current: divCurrent,
      historicalAvg: DASH,
      sampleCount: 0,
      delta: DASH,
      deltaTone: 'neutral',
    },
  ];

  const maxSampleCount = rows.reduce((max, row) => Math.max(max, row.sampleCount), 0);
  const hasAnyData = rows.some((row) => row.current !== DASH);
  const latestPeriod =
    grossMarginRow.periodTag ??
    roeRow.periodTag ??
    revenueYoyRow.periodTag ??
    basicEpsRow.periodTag;
  const reportCurrency = financialReport?.statements?.IS?.indicators?.find((ind) => ind.currency)
    ?.currency;

  return {
    rows,
    hasAnyData,
    basis: maxSampleCount >= 2 ? (annualBasis ? 'annual' : 'periodic') : 'none',
    maxSampleCount,
    latestPeriod,
    reportCurrency,
  };
}

export type ConsensusRatingKey = 'strongBuy' | 'buy' | 'hold' | 'sell' | 'underperform';

export interface RatingConsensusSummary {
  hasRating: boolean;
  consensusKey: ConsensusRatingKey | null;
  targetPriceText: string;
  impliedReturnText: string;
  impliedTone: DeltaTone;
  targetRangeText: string;
  analystCount?: number;
}

export function normalizeConsensusKey(raw: string | undefined): ConsensusRatingKey | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (normalized === 'strong_buy' || normalized === 'outperform' || normalized === 'overweight') {
    return 'strongBuy';
  }
  if (normalized === 'buy' || normalized === 'accumulate') return 'buy';
  if (normalized === 'hold' || normalized === 'neutral' || normalized === 'equal_weight') {
    return 'hold';
  }
  if (normalized === 'underperform' || normalized === 'underweight' || normalized === 'reduce') {
    return 'underperform';
  }
  if (normalized === 'sell' || normalized === 'strong_sell') return 'sell';
  return null;
}

/**
 * Derive display-ready target price & implied return from `InstitutionRating`
 * and the instrument's live quote. Never invents target prices or cross-currency
 * implied returns when currencies differ.
 */
export function computeRatingSummary(
  rating: InstitutionRating | null,
  lastPrice: number | undefined,
  quoteCurrency: string
): RatingConsensusSummary {
  if (!rating) {
    return {
      hasRating: false,
      consensusKey: null,
      targetPriceText: DASH,
      impliedReturnText: DASH,
      impliedTone: 'neutral',
      targetRangeText: DASH,
    };
  }

  const consensusKey = normalizeConsensusKey(rating.recommend);
  const ratingCurrency = (rating.institutional?.currency || quoteCurrency || 'USD').toUpperCase();
  const target =
    rating.target !== undefined && Number.isFinite(rating.target) && rating.target > 0
      ? rating.target
      : undefined;

  const targetPriceText = target !== undefined ? formatMoney(target, ratingCurrency) : DASH;

  let impliedReturnText = DASH;
  let impliedTone: DeltaTone = 'neutral';
  if (
    target !== undefined &&
    lastPrice !== undefined &&
    Number.isFinite(lastPrice) &&
    lastPrice > 0 &&
    ratingCurrency === quoteCurrency.toUpperCase()
  ) {
    const pct = ((target - lastPrice) / lastPrice) * 100;
    impliedReturnText = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
    impliedTone = pct > 0.05 ? 'positive' : pct < -0.05 ? 'negative' : 'neutral';
  }

  const low = rating.analyst?.lowestTarget;
  const high = rating.analyst?.highestTarget;
  const targetRangeText =
    low !== undefined &&
    high !== undefined &&
    Number.isFinite(low) &&
    Number.isFinite(high) &&
    low > 0 &&
    high >= low
      ? `${formatMoney(low, ratingCurrency)} – ${formatMoney(high, ratingCurrency)}`
      : DASH;

  const analystCount =
    rating.analyst?.distribution?.total ?? rating.institutional?.distribution?.total;

  return {
    hasRating: Boolean(consensusKey || target !== undefined || targetRangeText !== DASH),
    consensusKey,
    targetPriceText,
    impliedReturnText,
    impliedTone,
    targetRangeText,
    ...(analystCount !== undefined && analystCount > 0 ? { analystCount } : {}),
  };
}

/**
 * Counts authentic verified sources backing a `ResearchReport`: unique evidence
 * run IDs across sections, or completed capability runs if sections carry fewer
 * inline refs. Returns 0 when no report exists.
 */
export function countVerifiedSources(report: ResearchReport | null): number {
  if (!report) return 0;
  const evidenceRunIds = new Set<string>();
  let totalEvidenceRefs = 0;
  for (const section of report.sections) {
    for (const ref of section.evidence) {
      totalEvidenceRefs += 1;
      if (ref.runId) evidenceRunIds.add(ref.runId);
    }
  }
  const successfulCapabilities = report.capabilityRuns.filter(
    (run) => run.status === 'success'
  ).length;
  return Math.max(evidenceRunIds.size, totalEvidenceRefs, successfulCapabilities);
}

const DELTA_TONE_CLASS: Record<DeltaTone, string> = {
  positive: 'text-positive',
  negative: 'text-negative',
  neutral: 'text-foreground/48',
};

export const KeyMetricsBenchmark: React.FC<{
  calcIndex: CalcIndex | null;
  staticInfo: StaticInfo | null;
  financialReport: FinancialReport | null;
  reportCadence?: 'af' | 'qf';
  loading?: boolean;
}> = ({ calcIndex, staticInfo, financialReport, reportCadence, loading = false }) => {
  const { t } = useTranslation();

  const model = useMemo(
    () =>
      buildValuationBenchmarks({
        calcIndex,
        staticInfo,
        financialReport,
        reportCadence,
      }),
    [calcIndex, staticInfo, financialReport, reportCadence]
  );

  const avgHeader =
    model.basis === 'annual' && model.maxSampleCount >= 2
      ? t('research.workspace.benchmarkAvgYears', { count: model.maxSampleCount })
      : model.basis === 'periodic' && model.maxSampleCount >= 2
        ? t('research.workspace.benchmarkAvgPeriods', { count: model.maxSampleCount })
        : t('research.workspace.benchmarkAvg');

  const basisCaption =
    model.latestPeriod && model.basis === 'annual'
      ? t('research.workspace.benchmarkBasisAnnual', { period: model.latestPeriod })
      : model.latestPeriod
        ? t('research.workspace.benchmarkBasisPeriodic', { period: model.latestPeriod })
        : null;

  return (
    <section
      id="research-valuation"
      className="border-b border-border bg-surface"
      data-testid="research-key-metrics"
    >
      <div className="folio-research-section-heading">
        <div>
          <div className="folio-research-section-kicker">
            <Scale className="h-3.5 w-3.5" />
            {t('research.workspace.benchmarkKicker')}
          </div>
          <h2>{t('research.workspace.benchmarkTitle')}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-foreground/54">
          {basisCaption && (
            <span
              className="rounded border border-border bg-surface-muted px-2 py-0.5 font-mono text-[10.5px] text-foreground/64"
              data-testid="benchmark-basis-pill"
            >
              {basisCaption}
            </span>
          )}
          {model.reportCurrency && (
            <span className="rounded border border-border bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/58">
              {model.reportCurrency.toUpperCase()}
            </span>
          )}
        </div>
      </div>

      {!loading && !model.hasAnyData ? (
        <div
          className="border-t border-border px-4 py-6 text-center text-[12px] text-foreground/52"
          data-testid="research-key-metrics-empty"
        >
          {t('research.workspace.benchmarkUnavailable')}
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-border">
          <table
            className="w-full border-collapse text-[12px]"
            data-testid="research-key-metrics-table"
          >
            <thead>
              <tr className="border-b border-border bg-surface-muted/70">
                <th className="whitespace-nowrap px-4 py-2 text-left text-[11px] font-medium text-foreground/56">
                  {t('research.workspace.benchmarkMetric')}
                </th>
                <th className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] font-medium text-foreground/56">
                  {t('research.workspace.benchmarkCurrent')}
                </th>
                <th
                  className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] font-medium text-foreground/56"
                  data-testid="benchmark-avg-header"
                >
                  {avgHeader}
                </th>
                <th className="whitespace-nowrap px-4 py-2 text-right font-mono text-[11px] font-medium text-foreground/56">
                  {t('research.workspace.benchmarkDelta')}
                </th>
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row) => (
                <tr
                  key={row.id}
                  data-testid={`benchmark-row-${row.id}`}
                  className="border-b border-border/65 transition-colors last:border-b-0 hover:bg-surface-hover/55"
                >
                  <td className="px-4 py-2 text-[12px] text-foreground/82">
                    <span>{t(row.labelKey)}</span>
                    {row.periodTag && (
                      <span className="ml-1.5 inline-block whitespace-nowrap font-mono text-[10px] text-foreground/42">
                        {row.periodTag}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[12.5px] font-semibold tabular-nums text-foreground">
                    {row.current}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[12px] tabular-nums text-foreground/64">
                    {row.historicalAvg}
                  </td>
                  <td
                    className={`whitespace-nowrap px-4 py-2 text-right font-mono text-[12px] font-medium tabular-nums ${DELTA_TONE_CLASS[row.deltaTone]}`}
                  >
                    {row.delta}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
