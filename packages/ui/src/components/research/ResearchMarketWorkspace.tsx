import React, { useEffect, useMemo, useState } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  ChevronDown,
  CircleHelp,
  Ellipsis,
  Maximize2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  CalcIndex,
  FinancialReport,
  InstitutionRating,
  Kline,
  ResearchReport,
  ResearchRunStatus,
  StaticInfo,
} from '@finagent/core';
import { formatDateTime } from '@finagent/i18n';
import { addToWatchlistAtom, quoteCacheAtomFamily, fetchQuoteAtom, removeFromWatchlistAtom, watchlistAtom } from '../../atoms';
import { currencyForSymbol, formatMoney } from '../../lib/money';
import { useFinagentClient } from '../../client';
import { FinancialKLineChart } from '../chart/FinancialKLineChart';
import { normalizeKlines, type FinancialBar } from '../chart/klineAdapter';
import { semanticCapabilityLabelKey } from '../../lib/agentPresentation';
import { AgentAmbientField, type AgentMotionState } from '../motion/AgentAmbientField';
import {
  computeRatingSummary,
  countVerifiedSources,
  KeyMetricsBenchmark,
  type DeltaTone,
} from './KeyMetricsBenchmark';

const PERIODS = ['1d', '1w', '1h', '15m'] as const;
type Period = (typeof PERIODS)[number];

interface ResearchMarketWorkspaceProps {
  symbol: string;
  report: ResearchReport | null;
  activeRun: ResearchRunStatus | null;
  loading: boolean;
  onStart: () => void;
}

const formatSigned = (value: number | undefined): string => {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
};

const formatPercent = (value: number | undefined): string => {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
};

const formatCompact = (value: number | undefined): string => {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
};

const STANCE_TONE = {
  bullish: 'folio-research-decision--positive',
  bearish: 'folio-research-decision--negative',
  neutral: 'folio-research-decision--neutral',
} as const;

/**
 * Coinbase-inspired research surface: chart-first context, an evidence
 * preview, and an actionable decision rail. All market values come from the
 * existing market client; the empty state stays honest when a provider is not
 * available.
 */
export const ResearchMarketWorkspace: React.FC<ResearchMarketWorkspaceProps> = ({
  symbol,
  report,
  activeRun,
  loading,
  onStart,
}) => {
  const { t } = useTranslation();
  const client = useFinagentClient();
  const quoteCache = useAtomValue(quoteCacheAtomFamily(symbol));
  const fetchQuote = useSetAtom(fetchQuoteAtom);
  const watchlist = useAtomValue(watchlistAtom);
  const addToWatchlist = useSetAtom(addToWatchlistAtom);
  const removeFromWatchlist = useSetAtom(removeFromWatchlistAtom);
  const [info, setInfo] = useState<StaticInfo | null>(null);
  const [calcIndex, setCalcIndex] = useState<CalcIndex | null>(null);
  const [financialReport, setFinancialReport] = useState<FinancialReport | null>(null);
  const [reportCadence, setReportCadence] = useState<'af' | 'qf'>('af');
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [rating, setRating] = useState<InstitutionRating | null>(null);
  const [period, setPeriod] = useState<Period>('1d');
  const [bars, setBars] = useState<FinancialBar[]>([]);
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);

  const watched = watchlist.includes(symbol);
  const quote = quoteCache.data;
  const currency = info?.currency ?? currencyForSymbol(symbol);
  const companyName = info?.name ?? symbol;

  useEffect(() => {
    void fetchQuote({ client, symbol });
    let alive = true;
    setInfo(null);
    setCalcIndex(null);
    setFinancialReport(null);
    setReportCadence('af');
    setRating(null);
    setMetricsLoading(true);

    void client.market
      .getStaticInfo(symbol)
      .then((result) => {
        if (alive && result.ok) setInfo(result.data);
      })
      .catch(() => undefined);

    void client.market
      .getCalcIndex(symbol)
      .then((result) => {
        if (alive && result.ok) setCalcIndex(result.data);
      })
      .catch(() => undefined);

    if (typeof client.market.getInstitutionRating === 'function') {
      void client.market
        .getInstitutionRating(symbol)
        .then((result) => {
          if (alive && result.ok) setRating(result.data);
        })
        .catch(() => undefined);
    }

    const fetchFinancials = client.market.getFinancialReport;
    if (typeof fetchFinancials === 'function') {
      void (async () => {
        try {
          const annual = await fetchFinancials({ symbol, kind: 'IS', report: 'af' });
          const annualPeriods =
            annual.ok && annual.data?.statements?.IS?.indicators?.[0]?.accounts?.[0]?.values.length
              ? annual.data.statements.IS.indicators[0].accounts[0].values.length
              : 0;
          if (!alive) return;
          if (annual.ok && annual.data && annualPeriods >= 2) {
            setFinancialReport(annual.data);
            setReportCadence('af');
            return;
          }
          const periodic = await fetchFinancials({ symbol, kind: 'IS', report: 'qf' });
          if (!alive) return;
          if (periodic.ok && periodic.data) {
            setFinancialReport(periodic.data);
            setReportCadence('qf');
          } else if (annual.ok && annual.data) {
            setFinancialReport(annual.data);
            setReportCadence('af');
          }
        } catch {
          // Degrade silently to valuation-only / empty benchmark state.
        } finally {
          if (alive) setMetricsLoading(false);
        }
      })();
    } else {
      setMetricsLoading(false);
    }

    return () => {
      alive = false;
    };
  }, [client, fetchQuote, symbol]);

  useEffect(() => {
    let alive = true;
    setChartLoading(true);
    setChartError(null);
    setBars([]);
    void client.market
      .getKline({ symbol, period, limit: 180 })
      .then((result) => {
        if (!alive) return;
        if (!result.ok) {
          setChartError(result.error.message);
          setChartLoading(false);
          return;
        }
        setBars(normalizeKlines(result.data as Kline[]));
        setChartLoading(false);
      })
      .catch((error: unknown) => {
        if (!alive) return;
        setChartError(error instanceof Error ? error.message : String(error));
        setChartLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [client, period, symbol]);

  const evidenceRows = useMemo(
    () =>
      report?.sections
        .flatMap((section) =>
          section.evidence.map((ref) => ({
            ...ref,
            sectionTitle: section.title,
          }))
        )
        .slice(0, 5) ?? [],
    [report]
  );

  const verifiedSourceCount = useMemo(() => countVerifiedSources(report), [report]);
  const ratingSummary = useMemo(
    () => computeRatingSummary(rating, quote?.lastPrice, currency),
    [rating, quote?.lastPrice, currency]
  );

  const confidence = report ? Math.round(report.confidence * 100) : 0;
  const stance = report?.stance ?? 'neutral';
  const stanceTone = report ? STANCE_TONE[stance] : 'folio-research-decision--empty';
  const stanceLabel = report
    ? t(`research.stance.${stance}`)
    : t('research.workspace.awaitingDecision');
  const ambientState: AgentMotionState = activeRun === 'synthesizing'
    ? 'synthesizing'
    : activeRun
      ? 'tool'
      : 'idle';

  return (
    <section className="folio-research-workspace" data-testid="research-market-workspace">
      <div className="folio-research-market-main">
        <div className="folio-research-asset-header">
          <div className="folio-research-asset-copy min-w-0">
            <div className="folio-research-asset-overline">
              <span className="folio-research-market-dot" aria-hidden="true" />
              <span>{currency} · {quote ? t('research.workspace.live') : t('research.workspace.marketStatus')}</span>
            </div>
            <div className="folio-research-asset-identity">
              <h1 className="folio-research-symbol">{symbol}</h1>
              <span className="folio-research-asset-company">{companyName}</span>
            </div>
            <div className="folio-research-price-line">
              <strong className="tnum">{formatMoney(quote?.lastPrice, currency)}</strong>
              <span className={`folio-research-price-change tnum ${quote && quote.change >= 0 ? 'text-positive' : 'text-negative'}`}>
                {formatSigned(quote?.change)} ({formatPercent(quote?.changePercent)})
              </span>
            </div>
            <p className="folio-research-market-meta">
              {quote?.timestamp
                ? `${t('research.workspace.lastUpdated')} ${formatDateTime(quote.timestamp * 1000)}`
                : t('research.workspace.marketDataUnavailable')}
            </p>
          </div>
          <div className="folio-research-asset-actions">
            <button
              type="button"
              onClick={() => (watched ? removeFromWatchlist(symbol) : addToWatchlist(symbol))}
              className={`folio-research-outline-button ${watched ? 'folio-research-outline-button--active' : ''}`}
              aria-pressed={watched}
              data-testid="research-watchlist-toggle"
            >
              <Star className="h-3.5 w-3.5" fill={watched ? 'currentColor' : 'none'} />
              {watched ? t('research.workspace.inWatchlist') : t('research.workspace.addToWatchlist')}
            </button>
            <button type="button" className="folio-research-icon-button" aria-label={t('research.workspace.moreActions')}>
              <Ellipsis className="h-4 w-4" />
            </button>
          </div>
        </div>

        <nav className="folio-research-tabs" aria-label={t('research.workspace.tabsAria')}>
          <a className="folio-research-tab folio-research-tab--active" href="#research-overview">{t('research.workspace.overview')}</a>
          <a className="folio-research-tab" href="#research-valuation">{t('research.workspace.valuationTab')}</a>
          <a className="folio-research-tab" href="#research-signals">{t('research.workspace.signals')}</a>
          <a className="folio-research-tab" href="#research-evidence">{t('research.workspace.evidence')}</a>
          <a className="folio-research-tab" href="#research-thesis">{t('research.workspace.thesis')}</a>
        </nav>

        <div id="research-overview" className="folio-research-chart-panel">
          <div className="folio-research-chart-toolbar">
            <div className="folio-research-chart-toolbar-left">
              <span className="folio-research-chart-mode"><Activity className="h-3.5 w-3.5" />{t('research.workspace.chartMode')}</span>
              <div className="folio-research-periods">
              {PERIODS.map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPeriod(value)}
                  aria-pressed={period === value}
                  className={`folio-research-period ${period === value ? 'folio-research-period--active' : ''}`}
                >
                  {value.toUpperCase()}
                </button>
              ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="folio-research-toolbar-control"><SlidersHorizontal className="h-3.5 w-3.5" />{t('research.workspace.indicators')}<ChevronDown className="h-3 w-3" /></button>
              <button type="button" className="folio-research-icon-button" aria-label={t('research.workspace.expandChart')}><Maximize2 className="h-3.5 w-3.5" /></button>
            </div>
          </div>
          <div className="folio-research-chart-canvas">
            {chartLoading ? (
              <div className="folio-research-chart-empty" data-testid="research-chart-loading">
                <div className="folio-research-chart-skeleton" />
                <span>{t('research.workspace.loadingChart')}</span>
              </div>
            ) : bars.length > 0 ? (
              <FinancialKLineChart bars={bars} symbol={symbol} period={period} showMA showEMA />
            ) : (
              <div className="folio-research-chart-empty" data-testid="research-chart-empty">
                <BarChart3 className="h-5 w-5" />
                <span>{chartError ?? t('research.workspace.noChartData')}</span>
              </div>
            )}
          </div>
          <div className="folio-research-stat-strip">
            <ResearchStat label={t('research.workspace.open')} value={formatMoney(quote?.open, currency)} />
            <ResearchStat label={t('research.workspace.high')} value={formatMoney(quote?.high, currency)} />
            <ResearchStat label={t('research.workspace.low')} value={formatMoney(quote?.low, currency)} />
            <ResearchStat label={t('research.workspace.prevClose')} value={formatMoney(quote?.prevClose, currency)} />
            <ResearchStat label={t('research.workspace.volume')} value={formatCompact(quote?.volume)} />
            <ResearchStat label={t('research.workspace.marketStatus')} value={quote ? t('research.workspace.live') : '—'} />
          </div>
        </div>

        <KeyMetricsBenchmark
          calcIndex={calcIndex}
          staticInfo={info}
          financialReport={financialReport}
          reportCadence={reportCadence}
          loading={metricsLoading}
        />

        <EvidencePreview report={report} rows={evidenceRows} />
      </div>

      <aside className={`folio-research-decision-rail ${stanceTone}`} aria-label={t('research.workspace.decision')}>
        <div className="folio-research-rail-heading">
          <div>
            <span className="folio-research-rail-kicker">{t('research.workspace.signals')}</span>
            <h2>{t('research.workspace.decision')}</h2>
          </div>
          <CircleHelp className="h-3.5 w-3.5" />
        </div>
        <div className="folio-research-decision-status">
          {activeRun && <AgentAmbientField state={ambientState} />}
          <div className="folio-research-decision-card">
            {report ? <ArrowUpRight className="folio-research-decision-icon h-7 w-7" /> : <Sparkles className="folio-research-decision-icon h-6 w-6" />}
            <div>
              <strong>{stanceLabel}</strong>
              <p>{report ? t('research.workspace.decisionSummary') : t('research.workspace.decisionEmptyHint')}</p>
            </div>
          </div>
        </div>
        <div className="folio-research-confidence-row">
          <div>
            <span>{t('research.confidence')}</span>
            {report && verifiedSourceCount > 0 && (
              <div
                className="mt-0.5 text-[10.5px] text-foreground/48"
                data-testid="workspace-based-on-sources"
              >
                {t(
                  verifiedSourceCount === 1
                    ? 'research.basedOnSourcesOne'
                    : 'research.basedOnSources',
                  { count: verifiedSourceCount }
                )}
              </div>
            )}
          </div>
          <div className="folio-research-confidence-ring" style={{ '--confidence': `${confidence * 3.6}deg` } as React.CSSProperties}>
            <span>{report ? `${confidence}%` : '—'}</span>
          </div>
        </div>
        <DecisionRow
          label={t('research.workspace.consensus')}
          value={
            ratingSummary.consensusKey
              ? t(`research.rating.${ratingSummary.consensusKey}`)
              : '—'
          }
        />
        <DecisionRow
          label={t('research.workspace.priceTarget')}
          value={ratingSummary.targetPriceText}
          testId="decision-price-target"
        />
        <DecisionRow
          label={t('research.workspace.potentialReturn')}
          value={ratingSummary.impliedReturnText}
          tone={ratingSummary.impliedTone}
          testId="decision-potential-return"
        />
        {ratingSummary.targetRangeText !== '—' && (
          <DecisionRow
            label={t('research.workspace.targetRange')}
            value={ratingSummary.targetRangeText}
          />
        )}
        <DecisionRow label={t('research.workspace.keyRisk')} value={report?.risks[0] ?? '—'} multiline />
        <div id="research-thesis" className="folio-research-next-action-block">
          <div className="folio-research-next-action-label">{t('research.workspace.nextAction')}</div>
          <button type="button" onClick={onStart} disabled={loading || Boolean(activeRun) || Boolean(report)} className="folio-research-next-action-button">
            <Activity className="h-4 w-4" />
            <span>
              <strong>{report ? t('research.workspace.reportReady') : activeRun ? t('research.synthesizing') : t('research.deepResearch')}</strong>
              <small>{report ? t('research.workspace.reportReadyHint') : t('research.workspace.startResearchHint')}</small>
            </span>
          </button>
        </div>
        <div className="folio-research-source-count">
          <span>{t('research.workspace.sources')}</span>
          <strong>{(report ? verifiedSourceCount : evidenceRows.length) || '—'}</strong>
        </div>
      </aside>
    </section>
  );
};

const ResearchStat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="folio-research-stat">
    <span>{label}</span>
    <strong>{value}</strong>
  </div>
);

const DECISION_TONE_CLASS: Record<DeltaTone, string> = {
  positive: '!text-positive',
  negative: '!text-negative',
  neutral: '',
};

const DecisionRow: React.FC<{
  label: string;
  value: string;
  multiline?: boolean;
  tone?: DeltaTone;
  testId?: string;
}> = ({ label, value, multiline = false, tone = 'neutral', testId }) => (
  <div
    className={`folio-research-decision-row ${multiline ? 'folio-research-decision-row--multiline' : ''}`}
    data-testid={testId}
  >
    <span className="shrink-0">{label}</span>
    <strong className={`${multiline ? '' : '!max-w-none whitespace-nowrap'} ${DECISION_TONE_CLASS[tone]}`}>
      {value}
    </strong>
  </div>
);

const EvidencePreview: React.FC<{
  report: ResearchReport | null;
  rows: Array<ResearchReport['sections'][number]['evidence'][number] & { sectionTitle: string }>;
}> = ({ report, rows }) => {
  const { t } = useTranslation();
  return (
    <section id="research-evidence" className="folio-research-evidence-panel" data-testid="research-evidence-preview">
      <div className="folio-research-section-heading">
        <div>
          <div className="folio-research-section-kicker"><Search className="h-3.5 w-3.5" />{t('research.workspace.evidence')}</div>
          <h2>{t('research.workspace.evidenceTitle')} <span>{rows.length || '—'}</span></h2>
        </div>
        <div className="flex items-center gap-1.5">
          <button type="button" className="folio-research-toolbar-control"><SlidersHorizontal className="h-3.5 w-3.5" />{t('research.workspace.filters')}</button>
          <button type="button" className="folio-research-toolbar-control"><BarChart3 className="h-3.5 w-3.5" />{t('research.workspace.columns')}</button>
          <button type="button" className="folio-research-icon-button" aria-label={t('research.workspace.moreActions')}><Ellipsis className="h-4 w-4" /></button>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="folio-research-evidence-empty">
          <Sparkles className="h-4 w-4" />
          <span>{report ? t('research.workspace.noEvidence') : t('research.workspace.evidenceEmptyHint')}</span>
        </div>
      ) : (
        <div className="folio-research-evidence-table">
          <div className="folio-research-evidence-head"><span>{t('research.workspace.source')}</span><span>{t('research.workspace.claim')}</span><span>{t('research.workspace.freshness')}</span><span>{t('research.confidence')}</span></div>
          {rows.map((row) => (
            <div key={row.runId} className="folio-research-evidence-table-row">
              <span className="folio-research-evidence-source"><span className="folio-research-source-mark">{row.sectionTitle.slice(0, 1)}</span>{t(semanticCapabilityLabelKey(row.capabilityId))}</span>
              <span className="folio-research-evidence-claim">{row.claim}</span>
              <span className="folio-research-evidence-freshness">{new Date(row.fetchedAt).toLocaleDateString()}</span>
              <span className="folio-research-evidence-confidence"><i /><i /><i /><i /><i /></span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
