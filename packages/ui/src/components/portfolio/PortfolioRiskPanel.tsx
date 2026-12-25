import React from 'react';
import { useTranslation } from 'react-i18next';
import type { AllocationItem, PortfolioRiskReport, RiskSignal } from '@finagent/core';
import { severityVisual } from '../../atoms/portfolioRiskAtoms';
import { formatCurrency, formatPercentRatio } from '@finagent/i18n';

interface PortfolioRiskPanelProps {
  report: PortfolioRiskReport;
}

export type HerfindahlTier = 'diversified' | 'moderate' | 'concentrated';

/**
 * Institutional HHI classification over fractional weights (0..1):
 * - `< 0.15`  (< 1,500 pts): Diversified (> 6.7 effective equal-weight holdings)
 * - `<= 0.25` (1,500–2,500 pts): Moderate (4.0–6.7 effective holdings)
 * - `> 0.25`  (> 2,500 pts): Concentrated (< 4.0 effective holdings)
 */
export function classifyHerfindahl(herfindahl: number): {
  tier: HerfindahlTier;
  effectiveHoldings: number;
} | null {
  if (!Number.isFinite(herfindahl) || herfindahl <= 0) return null;
  const tier: HerfindahlTier =
    herfindahl < 0.15 ? 'diversified' : herfindahl <= 0.25 ? 'moderate' : 'concentrated';
  return {
    tier,
    effectiveHoldings: 1 / herfindahl,
  };
}

const HHI_TIER_STYLE: Record<HerfindahlTier, string> = {
  diversified: 'border-positive/30 bg-positive/10 text-positive',
  moderate: 'border-info/30 bg-info/10 text-info',
  concentrated: 'border-warning/35 bg-warning/12 text-warning',
};

/** Renders the PortfolioRiskReport: summary, concentration, allocation, and signals. */
export const PortfolioRiskPanel: React.FC<PortfolioRiskPanelProps> = ({ report }) => {
  const { t } = useTranslation();
  const { summary, allocation, allocationCoverage, concentration, signals } = report;
  const omitted = allocationCoverage?.excludedSymbols ?? [];
  const subsetOnly = omitted.length > 0 && allocationCoverage?.basis === 'available-positions';
  const concentrationUnavailable = subsetOnly || (omitted.length > 0 && allocation.length === 0);
  const earnings = signals.filter((s) => s.kind === 'upcoming_earnings');
  const otherSignals = signals.filter((s) => s.kind !== 'upcoming_earnings');
  const drawdownSignals = signals.filter((s) => s.kind === 'drawdown');
  const highSignals = signals.filter((s) => s.severity === 'high');

  const hhiProfile = concentrationUnavailable
    ? null
    : classifyHerfindahl(concentration.herfindahl);

  return (
    <div className="space-y-3" data-testid="portfolio-risk-panel">
      <div className="mac-stock-tile rounded-[14px] p-4">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-foreground/48">
          {t('portfolio.riskSummary')}
        </h3>
        <p className="text-[13px] leading-relaxed text-foreground/78">{summary}</p>
      </div>

      {omitted.length > 0 && (
        <p
          className="rounded-[12px] border border-amber-400/30 bg-amber-400/8 px-4 py-3 text-[12px] leading-relaxed text-foreground/75"
          role="status"
        >
          {t(subsetOnly ? 'portfolio.riskPartialSubset' : 'portfolio.riskPartialPortfolio', {
            count: omitted.length,
            symbols: omitted.join(', '),
          })}
        </p>
      )}

      <div className="mac-stock-tile rounded-[14px] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-foreground/48">
            {t('portfolio.concentration')}
          </h3>
          {hhiProfile && (
            <span
              className={`rounded border px-2 py-0.5 font-mono text-[10.5px] font-semibold ${HHI_TIER_STYLE[hhiProfile.tier]}`}
              data-testid="portfolio-hhi-tier"
            >
              {t(`portfolio.hhiTier.${hhiProfile.tier}`)}
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-3">
          <ConcentrationMetric
            label={t('portfolio.topPosition')}
            value={concentrationUnavailable ? '—' : formatPercentRatio(concentration.top1Weight)}
          />
          <ConcentrationMetric
            label={t('portfolio.topFive')}
            value={concentrationUnavailable ? '—' : formatPercentRatio(concentration.top5Weight)}
          />
          <ConcentrationMetric
            label={t('portfolio.herfindahl')}
            value={concentrationUnavailable ? '—' : concentration.herfindahl.toFixed(2)}
          />
        </div>

        <dl
          className="mt-3 grid grid-cols-2 gap-3 border-t border-border/70 pt-3 sm:grid-cols-4"
          data-testid="portfolio-risk-extended-metrics"
        >
          <div>
            <dt className="text-[11px] text-foreground/48">
              {t('portfolio.effectiveHoldings')}
            </dt>
            <dd className="mt-0.5 font-mono text-[13.5px] font-semibold tabular-nums text-foreground">
              {hhiProfile ? hhiProfile.effectiveHoldings.toFixed(1) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-foreground/48">
              {t('portfolio.comparablePositions')}
            </dt>
            <dd className="mt-0.5 font-mono text-[13.5px] font-semibold tabular-nums text-foreground">
              {allocation.length}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-foreground/48">
              {t('portfolio.drawdownAlerts')}
            </dt>
            <dd
              className={`mt-0.5 font-mono text-[13.5px] font-semibold tabular-nums ${
                drawdownSignals.length > 0 ? 'text-negative' : 'text-foreground/72'
              }`}
            >
              {drawdownSignals.length > 0
                ? String(drawdownSignals.length)
                : t('portfolio.noneDetected')}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-foreground/48">
              {t('portfolio.activeSignals')}
            </dt>
            <dd className="mt-0.5 font-mono text-[13.5px] font-semibold tabular-nums text-foreground">
              {signals.length === 0
                ? t('portfolio.noneDetected')
                : highSignals.length > 0
                  ? t('portfolio.signalsWithHigh', {
                      total: signals.length,
                      high: highSignals.length,
                    })
                  : String(signals.length)}
            </dd>
          </div>
        </dl>
      </div>

      <div className="mac-stock-tile rounded-[14px] p-4">
        <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-foreground/48">
          {t('portfolio.allocation')} ({allocation.length})
        </h3>
        {allocation.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-foreground/44">
            {t(omitted.length > 0 ? 'portfolio.noComparablePositions' : 'portfolio.noPositions')}
          </div>
        ) : (
          <div className="space-y-2">
            {allocation.map((item) => (
              <AllocationBar key={item.symbol} item={item} />
            ))}
          </div>
        )}
      </div>

      {earnings.length > 0 && (
        <div className="mac-stock-tile rounded-[14px] p-4">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-foreground/48">
            {t('portfolio.upcomingEarnings')}
          </h3>
          <ul className="space-y-1">
            {earnings.map((signal) => (
              <li key={signal.title} className="text-[13px] text-foreground/72">
                {signal.detail}
              </li>
            ))}
          </ul>
        </div>
      )}

      {otherSignals.length > 0 && (
        <div className="space-y-2">
          {otherSignals.map((signal) => (
            <SignalCard key={signalKey(signal)} signal={signal} />
          ))}
        </div>
      )}
    </div>
  );
};

const ConcentrationMetric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <div className="text-[11px] text-foreground/48">{label}</div>
    <div className="font-mono text-[15px] font-semibold tabular-nums text-foreground">{value}</div>
  </div>
);

const AllocationBar: React.FC<{ item: AllocationItem }> = ({ item }) => (
  <div>
    <div className="mb-1 flex items-center justify-between text-[12px]">
      <span className="font-medium text-foreground/82">{item.symbol}</span>
      <span className="font-mono tabular-nums text-foreground/54">
        {formatCurrency(item.marketValue)} · {formatPercentRatio(item.weight)}
      </span>
    </div>
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/8">
      <div
        className="h-full rounded-full bg-[var(--mac-blue)] transition-all"
        style={{ width: `${Math.min(100, item.weight * 100).toFixed(1)}%` }}
      />
    </div>
  </div>
);

const SignalCard: React.FC<{ signal: RiskSignal }> = ({ signal }) => {
  const { t } = useTranslation();
  const visual = severityVisual(signal.severity);
  return (
    <div className="mac-stock-tile rounded-[12px] p-3">
      <div className="flex items-center gap-2">
        <span
          className="inline-block h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: visual.color }}
        />
        <span className="text-[13px] font-semibold text-foreground/88">{signal.title}</span>
        <span className="ml-auto text-[11px] uppercase tracking-wide" style={{ color: visual.color }}>
          {t(visual.labelKey)}
        </span>
      </div>
      <div className="mt-1 text-[12px] leading-relaxed text-foreground/60">{signal.detail}</div>
    </div>
  );
};

function signalKey(signal: RiskSignal): string {
  return signal.symbol ? `${signal.kind}:${signal.symbol}` : signal.kind;
}
