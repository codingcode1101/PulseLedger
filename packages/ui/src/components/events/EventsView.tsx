import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  CalendarDays,
  Clock,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useAtomValue, useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import type { ApiResult, CalendarEvent, CalendarEventData } from '@finagent/core';
import {
  activeSymbolAtom,
  fetchPortfolioAtom,
  navSectionAtom,
  portfolioCacheAtom,
  watchlistAtom,
} from '../../atoms';
import {
  manualPortfoliosAtom,
  refreshManualPortfoliosAtom,
} from '../../atoms/portfolioImportAtoms';
import { useFinagentClient } from '../../client';
import { mapUpcomingEvents, type UpcomingEventItem } from '../../atoms/todayAtoms';
import { demoCalendarEvents } from '../../demo/demoData';
import { Button } from '../primitives/Button';
import { DemoBadge } from '../primitives/DemoBadge';
import { SectionState } from '../today/TodaySection';

interface CalendarCapableMarket {
  getCalendarEvents?: (input: {
    eventType?: string;
    symbols?: string[];
    count?: number;
  }) => Promise<ApiResult<CalendarEvent[]>>;
}

type EventCategoryFilter = 'financial' | 'report' | 'dividend';

export type EventImpactTier = 'high' | 'medium';
export type VolatilityOutlookLevel = 'elevated' | 'moderate' | 'calm';

const HIGH_IMPACT_PATTERN =
  /earning|report|quarter|annual|fomc|cpi|pce|nonfarm|payroll|gdp|rate|ipo|财报|业绩|利率|通胀|非农/i;

/**
 * Classifies an event's market impact strictly from its type, activity subtype,
 * and title without inventing external impact scores.
 */
export function classifyEventImpact(event: UpcomingEventItem): EventImpactTier {
  const type = (event.type ?? '').toLowerCase();
  if (type === 'report' || type === 'earnings' || type === 'ipo') return 'high';
  const combined = `${event.type ?? ''} ${event.activityType ?? ''} ${event.name ?? ''}`;
  if (HIGH_IMPACT_PATTERN.test(combined)) return 'high';
  return 'medium';
}

/**
 * Pure, deterministic relative countdown (`In 2d 4h` / `2天 4小时后`).
 */
export function formatEventCountdown(
  eventEpochSec: number,
  nowEpochSec: number,
  isZh: boolean
): string {
  const diff = Math.max(0, Math.floor(eventEpochSec - nowEpochSec));
  if (diff < 60) {
    return isZh ? '即将发布' : 'Imminent';
  }
  const totalMinutes = Math.floor(diff / 60);
  if (totalMinutes < 60) {
    return isZh ? `${totalMinutes} 分钟后` : `In ${totalMinutes}m`;
  }
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return isZh
      ? `${totalHours} 小时 ${remMinutes} 分后`
      : `In ${totalHours}h ${remMinutes}m`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return isZh ? `${days} 天 ${remHours} 小时后` : `In ${days}d ${remHours}h`;
}

/**
 * Derives authentic related instruments or benchmark indices for an event.
 * Never fabricates arbitrary individual stocks for macro events.
 */
export function deriveRelatedAssets(event: UpcomingEventItem): string[] {
  if (event.symbol && event.symbol.trim() !== '') {
    return [event.symbol.trim().toUpperCase()];
  }
  if ((event.type ?? '').toLowerCase() === 'macrodata') {
    const market = (event.market ?? '').toUpperCase();
    if (market === 'HK') return ['HSI.HK'];
    if (market === 'CN') return ['000300.SH'];
    return ['SPX.US', 'NDX.US'];
  }
  return [];
}

/**
 * Summarizes 7-day catalyst density into a volatility outlook indicator.
 */
export function computeVolatilityOutlook(
  events: readonly UpcomingEventItem[],
  nowEpochSec: number
): { level: VolatilityOutlookLevel; highCount7d: number } {
  const horizon = nowEpochSec + 7 * 86_400;
  const nearHorizon = nowEpochSec + 2 * 86_400;
  let highCount7d = 0;
  let highNear = 0;
  let total7d = 0;

  for (const event of events) {
    if (event.date <= horizon) {
      total7d += 1;
      if (classifyEventImpact(event) === 'high') {
        highCount7d += 1;
        if (event.date <= nearHorizon) highNear += 1;
      }
    }
  }

  if (highCount7d >= 2 || highNear >= 1) {
    return { level: 'elevated', highCount7d };
  }
  if (highCount7d === 1 || total7d >= 2) {
    return { level: 'moderate', highCount7d };
  }
  return { level: 'calm', highCount7d };
}

function formatEventTime(event: UpcomingEventItem): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(event.date * 1000);
}

function dayGroupKey(event: UpcomingEventItem): string {
  if (event.localDate && event.localDate.trim() !== '') return event.localDate.trim();
  const d = new Date(event.date * 1000);
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function formatDayGroupHeading(groupKey: string, sampleEpochSec: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(groupKey)) return groupKey;
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(sampleEpochSec * 1000);
}

function humanizeDataKey(
  rawType: string,
  t: (key: string, opts?: Record<string, unknown>) => string
): string {
  const normalized = rawType.trim().toLowerCase();
  const map: Record<string, string> = {
    estimate_eps: 'events.dataFields.estimateEps',
    actual_eps: 'events.dataFields.actualEps',
    estimate_revenue: 'events.dataFields.estimateRevenue',
    actual_revenue: 'events.dataFields.actualRevenue',
    consensus: 'events.dataFields.consensus',
    previous: 'events.dataFields.previous',
    rate_consensus: 'events.dataFields.rateConsensus',
    report_period: 'events.dataFields.reportPeriod',
    dividend_plan: 'events.dataFields.dividendPlan',
    dividend_yield: 'events.dataFields.dividendYield',
    record_date: 'events.dataFields.recordDate',
    payment_date: 'events.dataFields.paymentDate',
  };
  const key = map[normalized];
  return key ? t(key) : rawType.replace(/_/g, ' ');
}

function humanizeEventType(
  rawType: string,
  t: (key: string, opts?: Record<string, unknown>) => string
): string {
  const normalized = (rawType ?? '').trim().toLowerCase();
  const map: Record<string, string> = {
    report: 'events.types.report',
    earnings: 'events.types.earnings',
    dividend: 'events.types.dividend',
    macrodata: 'events.types.macrodata',
    ipo: 'events.types.ipo',
    financial: 'events.types.financial',
  };
  const key = map[normalized];
  return key ? t(key) : rawType || t('events.event');
}

interface DayEventGroup {
  key: string;
  heading: string;
  items: UpcomingEventItem[];
}

function groupEventsByDay(events: readonly UpcomingEventItem[]): DayEventGroup[] {
  const groups: DayEventGroup[] = [];
  const byKey = new Map<string, DayEventGroup>();
  for (const event of events) {
    const key = dayGroupKey(event);
    let group = byKey.get(key);
    if (!group) {
      group = {
        key,
        heading: formatDayGroupHeading(key, event.date),
        items: [],
      };
      byKey.set(key, group);
      groups.push(group);
    }
    group.items.push(event);
  }
  return groups;
}

const VOLATILITY_STYLE: Record<VolatilityOutlookLevel, string> = {
  elevated: 'border-warning/35 bg-warning/10 text-warning',
  moderate: 'border-accent/30 bg-accent/10 text-accent',
  calm: 'border-border bg-surface-muted text-foreground/66',
};

/** Stitch Events & Catalysts surface, backed by the calendar channel with badged sample fallback. */
export const EventsView: React.FC = () => {
  const { t, i18n } = useTranslation();
  const isZh = (i18n.language ?? '').toLowerCase().startsWith('zh');
  const client = useFinagentClient();
  const setActiveSymbol = useSetAtom(activeSymbolAtom);
  const setNavSection = useSetAtom(navSectionAtom);
  const watchlist = useAtomValue(watchlistAtom);
  const portfolioCache = useAtomValue(portfolioCacheAtom);
  const fetchPortfolio = useSetAtom(fetchPortfolioAtom);
  const manualState = useAtomValue(manualPortfoliosAtom);
  const refreshManualPortfolios = useSetAtom(refreshManualPortfoliosAtom);

  const [category, setCategory] = useState<EventCategoryFilter>('financial');
  const [events, setEvents] = useState<UpcomingEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isDemo, setIsDemo] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (!portfolioCache.data && !portfolioCache.loading && !portfolioCache.failure) {
      void fetchPortfolio(client).catch(() => undefined);
    }
    void refreshManualPortfolios().catch(() => undefined);
  }, [
    client,
    fetchPortfolio,
    portfolioCache.data,
    portfolioCache.failure,
    portfolioCache.loading,
    refreshManualPortfolios,
  ]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const heldSymbols = useMemo(() => {
    const set = new Set<string>();
    // Include broker holdings when real (or when EventsView itself is rendering sample data).
    if (!portfolioCache.isDemo || isDemo) {
      for (const holding of portfolioCache.data?.holdings ?? []) {
        if (holding.symbol) set.add(holding.symbol.toUpperCase());
      }
    }
    for (const portfolio of manualState.portfolios) {
      for (const holding of portfolio.holdings) {
        if (holding.symbol) set.add(holding.symbol.toUpperCase());
      }
    }
    return set;
  }, [isDemo, manualState.portfolios, portfolioCache.data, portfolioCache.isDemo]);

  const watchedSymbols = useMemo(
    () => new Set(watchlist.map((sym) => sym.toUpperCase())),
    [watchlist]
  );

  const trackedSymbolList = useMemo(() => {
    const combined = new Set<string>([...heldSymbols, ...watchedSymbols]);
    return [...combined];
  }, [heldSymbols, watchedSymbols]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    const currentNowSec = Math.floor(Date.now() / 1000);
    setNowSec(currentNowSec);
    const calendar = client.market as unknown as CalendarCapableMarket;
    if (typeof calendar.getCalendarEvents !== 'function') {
      setIsDemo(true);
      setEvents(mapUpcomingEvents(demoCalendarEvents(t), currentNowSec, 20));
      setLoading(false);
      return;
    }
    try {
      const [broadResult, trackedResult] = await Promise.all([
        calendar.getCalendarEvents({ eventType: category, count: 16 }),
        trackedSymbolList.length > 0
          ? calendar
              .getCalendarEvents({
                eventType: category,
                symbols: trackedSymbolList.slice(0, 20),
                count: 16,
              })
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      const mergedById = new Map<string, CalendarEvent>();
      if (trackedResult?.ok) {
        for (const item of trackedResult.data) {
          if (item?.id) mergedById.set(item.id, item);
        }
      }
      if (broadResult.ok) {
        for (const item of broadResult.data) {
          if (item?.id && !mergedById.has(item.id)) mergedById.set(item.id, item);
        }
      }

      const merged = [...mergedById.values()];
      if ((!broadResult.ok && !trackedResult?.ok) || merged.length === 0) {
        setIsDemo(true);
        setEvents(mapUpcomingEvents(demoCalendarEvents(t), currentNowSec, 20));
      } else {
        setIsDemo(false);
        setEvents(mapUpcomingEvents(merged, currentNowSec, 24));
      }
    } catch {
      setIsDemo(true);
      setEvents(mapUpcomingEvents(demoCalendarEvents(t), currentNowSec, 20));
    } finally {
      setLoading(false);
    }
  }, [category, client, t, trackedSymbolList]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openResearch = (symbol: string) => {
    if (!symbol) return;
    setActiveSymbol(symbol);
    setNavSection('research');
  };

  const dayGroups = useMemo(() => groupEventsByDay(events), [events]);
  const outlook = useMemo(() => computeVolatilityOutlook(events, nowSec), [events, nowSec]);

  const exposedEvents = useMemo(() => {
    return events
      .filter((ev) => {
        const sym = ev.symbol?.toUpperCase();
        return Boolean(sym && (heldSymbols.has(sym) || watchedSymbols.has(sym)));
      })
      .map((ev) => {
        const sym = ev.symbol.toUpperCase();
        return {
          event: ev,
          isHeld: heldSymbols.has(sym),
          isWatched: watchedSymbols.has(sym),
        };
      });
  }, [events, heldSymbols, watchedSymbols]);

  const state = loading ? 'loading' : error ? 'error' : events.length === 0 ? 'empty' : null;

  return (
    <main
      className="folio-page folio-events-view flex h-full min-h-0 flex-col overflow-y-auto bg-background"
      data-testid="events-view"
    >
      <header className="folio-page-header flex shrink-0 flex-wrap items-start justify-between gap-4 border-b border-border bg-surface px-6 py-5">
        <div>
          <div className="folio-eyebrow">
            <CalendarDays className="h-3.5 w-3.5" />
            {t('events.eyebrow')}
          </div>
          <h1 className="folio-page-title">{t('events.title')}</h1>
          <p className="folio-page-subtitle">{t('events.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {events.length > 0 && (
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px] font-semibold ${VOLATILITY_STYLE[outlook.level]}`}
              data-testid="events-volatility-badge"
            >
              <Activity className="h-3.5 w-3.5" />
              {t(`events.volatility.${outlook.level}`)}
            </span>
          )}
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            {t('common.refresh')}
          </Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 p-5 xl:grid-cols-[minmax(0,1fr)_16.25rem]">
        <section className="folio-page-section min-w-0">
          <div className="folio-section-heading">
            <div>
              <div className="folio-eyebrow">{t('events.upcomingEyebrow')}</div>
              <h2>{t('events.upcomingTitle')}</h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex rounded-[6px] border border-border bg-surface-muted/60 p-0.5"
                role="tablist"
                data-testid="events-category-tabs"
              >
                {(
                  [
                    { id: 'financial', label: t('events.filters.all') },
                    { id: 'report', label: t('events.filters.report') },
                    { id: 'dividend', label: t('events.filters.dividend') },
                  ] as const
                ).map((tab) => {
                  const active = category === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      data-testid={`events-filter-${tab.id}`}
                      onClick={() => setCategory(tab.id)}
                      className={`rounded-[4px] px-2.5 py-1 !text-[11px] font-medium leading-none transition-colors ${
                        active
                          ? 'bg-surface text-foreground shadow-xs'
                          : 'text-foreground/54 hover:text-foreground'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              {isDemo && <DemoBadge />}
              <span className="folio-count-badge">{events.length || '—'}</span>
            </div>
          </div>

          {state === 'loading' && <SectionState kind="loading" message={t('events.loading')} />}
          {state === 'error' && (
            <SectionState kind="error" message={error ?? t('events.loadError')} />
          )}
          {state === 'empty' && <SectionState kind="empty" message={t('events.empty')} />}

          {events.length > 0 && (
            <div className="space-y-4" data-testid="events-list">
              {dayGroups.map((group) => (
                <div key={group.key} data-testid={`events-day-group-${group.key}`}>
                  <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-foreground/56">
                    <span>{group.heading}</span>
                    <span className="font-mono text-[10.5px] text-foreground/44">
                      {t('events.dayEventCount', { count: group.items.length })}
                    </span>
                  </div>
                  <div className="folio-events-list">
                    {group.items.map((event) => {
                      const impact = classifyEventImpact(event);
                      const countdown = formatEventCountdown(event.date, nowSec, isZh);
                      const relatedAssets = deriveRelatedAssets(event);
                      const dataItems: CalendarEventData[] = event.data ?? [];
                      return (
                        <article
                          key={event.id}
                          className="folio-event-row !grid-cols-[5.4rem_minmax(0,1fr)_auto] !items-start !gap-3"
                          data-testid={`event-row-${event.id}`}
                        >
                          <div className="folio-event-date tnum pt-0.5">
                            <div
                              className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] font-semibold text-foreground"
                              data-testid={`event-countdown-${event.id}`}
                            >
                              <Clock className="h-3 w-3 shrink-0 text-foreground/45" />
                              {countdown}
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] text-foreground/46">
                              {formatEventTime(event)}
                            </div>
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  impact === 'high'
                                    ? 'bg-warning/14 text-warning'
                                    : 'bg-surface-muted text-foreground/62'
                                }`}
                                data-testid={`event-impact-${event.id}`}
                              >
                                {t(`events.impact.${impact}`)}
                              </span>
                              <span className="folio-event-type">
                                {humanizeEventType(event.type, t)}
                              </span>
                              {event.symbol && (
                                <span className="folio-event-symbol">{event.symbol}</span>
                              )}
                            </div>

                            <h3>{event.name || event.symbol || t('events.marketEvent')}</h3>
                            <p className="!whitespace-normal line-clamp-2">
                              {event.content || t('events.noDescription')}
                            </p>

                            {(dataItems.length > 0 || relatedAssets.length > 0) && (
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                {dataItems.map((item, idx) => (
                                  <span
                                    key={`${item.type}-${idx}`}
                                    className="inline-flex items-center gap-1 rounded border border-border bg-surface-muted/70 px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/74"
                                  >
                                    <span className="shrink-0 whitespace-nowrap font-sans text-foreground/48">
                                      {humanizeDataKey(item.type, t)}:
                                    </span>
                                    <span className="truncate max-w-[14rem]">{item.value}</span>
                                  </span>
                                ))}

                                {relatedAssets.length > 0 && (
                                  <span className="inline-flex flex-wrap items-center gap-1 text-[10.5px] text-foreground/48">
                                    <span className="ml-0.5">{t('events.relatedAssets')}:</span>
                                    {relatedAssets.map((asset) => {
                                      const clickable = Boolean(event.symbol && asset === event.symbol);
                                      return clickable ? (
                                        <button
                                          key={asset}
                                          type="button"
                                          onClick={() => openResearch(asset)}
                                          data-testid={`event-related-${event.id}-${asset}`}
                                          className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-accent transition-colors hover:border-accent/45 hover:bg-accent/8"
                                        >
                                          {asset}
                                        </button>
                                      ) : (
                                        <span
                                          key={asset}
                                          data-testid={`event-related-${event.id}-${asset}`}
                                          className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-foreground/66"
                                        >
                                          {asset}
                                        </span>
                                      );
                                    })}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            {event.symbol && (
                              <button
                                type="button"
                                className="folio-icon-action"
                                aria-label={t('events.openResearch', { symbol: event.symbol })}
                                onClick={() => openResearch(event.symbol)}
                              >
                                <ArrowUpRight className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <aside className="folio-events-rail folio-page-section h-fit space-y-4">
          <div>
            <div className="folio-eyebrow">
              <Sparkles className="h-3.5 w-3.5" />
              {t('events.catalystEyebrow')}
            </div>
            <h2 className="mt-2">{t('events.exposureTitle')}</h2>
            <p className="mt-1.5 text-[12px] leading-relaxed text-foreground/60">
              {t('events.volatilitySummary', { count: outlook.highCount7d })}
            </p>
          </div>

          <div
            className="border-t border-border pt-3.5"
            data-testid="events-exposure-panel"
          >
            <div className="flex items-center justify-between text-[11.5px] font-semibold text-foreground/82">
              <span className="inline-flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-warning" />
                {t('events.exposureHeading')}
              </span>
              <span className="font-mono text-[11px] text-foreground/52">
                {exposedEvents.length}
              </span>
            </div>

            {exposedEvents.length === 0 ? (
              <p className="mt-2 text-[12px] leading-relaxed text-foreground/56">
                {t('events.exposureNone')}
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2">
                {exposedEvents.map(({ event, isHeld }) => (
                  <li
                    key={event.id}
                    className="flex items-center justify-between gap-2 rounded border border-border bg-surface px-2.5 py-2 text-[12px]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openResearch(event.symbol)}
                          className="font-mono text-[12px] font-semibold text-foreground hover:text-accent"
                        >
                          {event.symbol}
                        </button>
                        <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground/62">
                          {isHeld ? t('events.heldBadge') : t('events.watchedBadge')}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-foreground/58">
                        {event.name || event.type}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-foreground/56">
                      {formatEventCountdown(event.date, nowSec, isZh)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-border pt-3.5 text-[11px] leading-relaxed text-foreground/44">
            {t('events.catalystHint')}
          </div>
        </aside>
      </div>
    </main>
  );
};
