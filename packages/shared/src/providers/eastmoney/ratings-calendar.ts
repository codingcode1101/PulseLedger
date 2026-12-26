import type {
  CalendarEvent,
  CalendarEventData,
  InstitutionRating,
  RatingDistribution,
} from '@finagent/core';
import { isRecord } from '../../guards.ts';
import { parseCnHkSymbol, parseCnHkTimestamp, type ParsedCnHkSymbol } from '../cn-hk-symbol.ts';
import type { EastmoneyHttpJsonFetcher } from './financials.ts';

const DEFAULT_DATACENTER_ORIGIN = 'https://datacenter.eastmoney.com';
const DEFAULT_DATACENTER_WEB_ORIGIN = 'https://datacenter-web.eastmoney.com';
const DEFAULT_EMWEB_ORIGIN = 'https://emweb.securities.eastmoney.com';
const DEFAULT_REPORTAPI_ORIGIN = 'https://reportapi.eastmoney.com';

const DAY_MS = 24 * 60 * 60 * 1000;
const CN_SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;

function finite(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '-' || trimmed === '--') return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

function positiveFinite(value: unknown): number | undefined {
  const n = finite(value);
  return n !== undefined && n > 0 ? n : undefined;
}

function nonNegInt(value: unknown): number {
  const n = finite(value);
  return n !== undefined && n > 0 ? Math.round(n) : 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatShanghaiDate(ms: number): string {
  const shifted = new Date(ms + CN_SHANGHAI_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = `${shifted.getUTCMonth() + 1}`.padStart(2, '0');
  const d = `${shifted.getUTCDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function extractDatePrefix(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  return match ? match[1] : undefined;
}

function extractDataCenterRows(body: Record<string, unknown>): Record<string, unknown>[] {
  const result = isRecord(body.result) ? body.result : null;
  const rows = result && Array.isArray(result.data) ? result.data : [];
  return rows.filter(isRecord);
}

type RatingBucket = 'strongBuy' | 'buy' | 'over' | 'hold' | 'under' | 'sell';

function classifyChineseRating(raw: unknown): RatingBucket | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;
  if (/强烈推荐|强买|强力买入|strong\s*buy/i.test(text)) return 'strongBuy';
  if (/^买入$|^买进$|^buy$/i.test(text)) return 'buy';
  if (/增持|推荐|跑赢|优于大市|谨慎买|谨慎推荐|outperform|overweight|accumulate/i.test(text)) {
    return 'over';
  }
  if (/中性|持有|观望|同步大市|跟随大市|hold|neutral|equal/i.test(text)) return 'hold';
  if (/减持|跑输|弱于大市|谨慎|underperform|underweight|reduce/i.test(text)) return 'under';
  if (/卖出|沽售|强烈卖出|sell/i.test(text)) return 'sell';
  return null;
}

function recommendFromDistribution(
  dist: RatingDistribution,
  rawAvgLabel?: string,
  compreScore?: number
): string {
  // Eastmoney COMPRE_RATING_NUM uses a 1..5 scale (5 = 买入, 4 = 增持, 3 = 中性, 2 = 减持, 1 = 卖出).
  if (compreScore !== undefined && Number.isFinite(compreScore)) {
    if (compreScore >= 4.65 && dist.total >= 3) return 'strong_buy';
    if (compreScore >= 3.6) return 'buy';
    if (compreScore >= 2.6) return 'hold';
    if (compreScore >= 1.6) return 'underperform';
    return 'sell';
  }

  if (dist.total > 0) {
    const buyRatio = dist.buy / dist.total;
    const sellRatio = dist.sell / dist.total;
    if (buyRatio >= 0.78 && dist.total >= 3) return 'strong_buy';
    if (buyRatio >= 0.5) return 'buy';
    if (sellRatio >= 0.5) return 'sell';
    if ((dist.under ?? 0) + dist.sell > dist.buy) return 'underperform';
    return 'hold';
  }

  const fallbackBucket = classifyChineseRating(rawAvgLabel);
  switch (fallbackBucket) {
    case 'strongBuy':
      return 'strong_buy';
    case 'buy':
    case 'over':
      return 'buy';
    case 'hold':
      return 'hold';
    case 'under':
      return 'underperform';
    case 'sell':
      return 'sell';
    default:
      return 'hold';
  }
}

interface DeduplicatedBrokerOpinion {
  orgKey: string;
  publishedAt: number;
  bucket: RatingBucket | null;
  targetPrice?: number;
  industryName?: string;
}

function buildDistributionFromOpinions(opinions: readonly DeduplicatedBrokerOpinion[]): RatingDistribution {
  let strongBuy = 0;
  let pureBuy = 0;
  let over = 0;
  let hold = 0;
  let under = 0;
  let sell = 0;
  let noOpinion = 0;

  for (const op of opinions) {
    switch (op.bucket) {
      case 'strongBuy':
        strongBuy += 1;
        break;
      case 'buy':
        pureBuy += 1;
        break;
      case 'over':
        over += 1;
        break;
      case 'hold':
        hold += 1;
        break;
      case 'under':
        under += 1;
        break;
      case 'sell':
        sell += 1;
        break;
      default:
        noOpinion += 1;
        break;
    }
  }

  const buy = strongBuy + pureBuy + over;
  const total = buy + hold + under + sell + noOpinion;
  return {
    buy,
    hold,
    sell: under + sell,
    ...(strongBuy > 0 ? { strongBuy } : {}),
    ...(over > 0 ? { over } : {}),
    ...(under > 0 ? { under } : {}),
    ...(noOpinion > 0 ? { noOpinion } : {}),
    total,
  };
}

function summarizeTargets(targets: readonly number[]): {
  mean?: number;
  highest?: number;
  lowest?: number;
} {
  if (targets.length === 0) return {};
  const sum = targets.reduce((acc, val) => acc + val, 0);
  return {
    mean: round2(sum / targets.length),
    highest: round2(Math.max(...targets)),
    lowest: round2(Math.min(...targets)),
  };
}

// ── 1. Institution Ratings & Consensus Target Price (`company.ratings`) ────

export async function fetchEastmoneyInstitutionRating(options: {
  parsed: ParsedCnHkSymbol;
  datacenterOrigin?: string;
  emwebOrigin?: string;
  reportApiOrigin?: string;
  fetchJson: EastmoneyHttpJsonFetcher;
  signal?: AbortSignal;
  nowMs?: number;
}): Promise<InstitutionRating | null> {
  const { parsed, fetchJson, signal } = options;
  const nowMs = options.nowMs ?? Date.now();

  if (parsed.market === 'CN') {
    return fetchCnInstitutionRating({
      parsed,
      emwebOrigin: options.emwebOrigin ?? DEFAULT_EMWEB_ORIGIN,
      reportApiOrigin: options.reportApiOrigin ?? DEFAULT_REPORTAPI_ORIGIN,
      fetchJson,
      signal,
      nowMs,
    });
  }

  return fetchHkInstitutionRating({
    parsed,
    datacenterOrigin: options.datacenterOrigin ?? DEFAULT_DATACENTER_ORIGIN,
    fetchJson,
    signal,
    nowMs,
  });
}

async function fetchCnInstitutionRating(options: {
  parsed: ParsedCnHkSymbol;
  emwebOrigin: string;
  reportApiOrigin: string;
  fetchJson: EastmoneyHttpJsonFetcher;
  signal?: AbortSignal;
  nowMs: number;
}): Promise<InstitutionRating | null> {
  const { parsed, emwebOrigin, reportApiOrigin, fetchJson, signal, nowMs } = options;
  const prefix = parsed.exchange === 'SSE' ? 'SH' : 'SZ';
  const emwebCode = `${prefix}${parsed.rawCode}`;
  const beginDate = formatShanghaiDate(nowMs - 365 * DAY_MS);
  const endDate = formatShanghaiDate(nowMs + DAY_MS);

  const pfUrl = `${emwebOrigin}/PC_HSF10/ProfitForecast/PageAjax?code=${encodeURIComponent(emwebCode)}`;
  const repUrl = `${reportApiOrigin}/report/list?industryCode=*&pageSize=50&industry=*&rating=*&ratingChange=*&beginTime=${beginDate}&endTime=${endDate}&pageNo=1&qType=0&code=${encodeURIComponent(parsed.rawCode)}`;

  const [pfBody, repBody] = await Promise.all([
    fetchJson(pfUrl, signal).catch(() => ({} as Record<string, unknown>)),
    fetchJson(repUrl, signal).catch(() => ({} as Record<string, unknown>)),
  ]);

  // 1) Deduplicate per-broker research reports (newest report per institution wins).
  const repRows = Array.isArray(repBody.data) ? repBody.data.filter(isRecord) : [];
  const byOrg = new Map<string, DeduplicatedBrokerOpinion>();
  let latestReportTs: number | undefined;
  let industryName: string | undefined;

  for (const row of repRows) {
    const orgKey =
      (typeof row.orgCode === 'string' && row.orgCode.trim()) ||
      (typeof row.orgSName === 'string' && row.orgSName.trim()) ||
      (typeof row.orgName === 'string' && row.orgName.trim()) ||
      '';
    if (!orgKey) continue;

    const dateStr = extractDatePrefix(row.publishDate);
    const publishedAt = (dateStr ? parseCnHkTimestamp(dateStr) : undefined) ?? 0;
    if (publishedAt > 0 && (!latestReportTs || publishedAt > latestReportTs)) {
      latestReportTs = publishedAt;
    }

    if (!industryName && typeof row.indvInduName === 'string' && row.indvInduName.trim() !== '') {
      industryName = row.indvInduName.trim();
    }

    const aimHigh = positiveFinite(row.indvAimPriceT);
    const aimLow = positiveFinite(row.indvAimPriceL);
    const targetPrice =
      aimHigh !== undefined && aimLow !== undefined
        ? round2((aimHigh + aimLow) / 2)
        : aimHigh ?? aimLow;

    const bucket =
      classifyChineseRating(row.emRatingName) ?? classifyChineseRating(row.sRatingName);

    const existing = byOrg.get(orgKey);
    if (!existing || publishedAt > existing.publishedAt) {
      byOrg.set(orgKey, {
        orgKey,
        publishedAt,
        bucket,
        ...(targetPrice !== undefined ? { targetPrice } : {}),
        ...(industryName ? { industryName } : {}),
      });
    } else if (existing.targetPrice === undefined && targetPrice !== undefined) {
      // Preserve a recent target price from the same institution if its latest flash note omitted target.
      const within180d = existing.publishedAt - publishedAt <= 180 * 86_400;
      if (within180d) {
        byOrg.set(orgKey, { ...existing, targetPrice });
      }
    }
  }

  const dedupedOpinions = [...byOrg.values()];
  const activeTargets = dedupedOpinions
    .map((op) => op.targetPrice)
    .filter((val): val is number => val !== undefined && val > 0);
  const targetStats = summarizeTargets(activeTargets);

  // 2) Extract authoritative multi-window rating distribution from `pjtj` (prefer 6M -> 3M -> 2M -> 1Y -> 1M).
  const pjtjRows = Array.isArray(pfBody.pjtj) ? pfBody.pjtj.filter(isRecord) : [];
  const preferredWindowOrder = [4, 3, 2, 5, 1];
  let chosenPjtj: Record<string, unknown> | undefined;
  for (const code of preferredWindowOrder) {
    const candidate = pjtjRows.find(
      (r) => finite(r.DATE_TYPE_CODE) === code && nonNegInt(r.RATING_ORG_NUM) > 0
    );
    if (candidate) {
      chosenPjtj = candidate;
      break;
    }
  }
  if (!chosenPjtj) {
    chosenPjtj = pjtjRows.find((r) => nonNegInt(r.RATING_ORG_NUM) > 0);
  }

  const jgycRows = Array.isArray(pfBody.jgyc) ? pfBody.jgyc.filter(isRecord) : [];
  const jgycDateStr = extractDatePrefix(jgycRows[0]?.PUBLISH_DATE);
  const jgycTs = jgycDateStr ? parseCnHkTimestamp(jgycDateStr) : undefined;
  const updatedAt = Math.max(latestReportTs ?? 0, jgycTs ?? 0) || undefined;

  let distribution: RatingDistribution;
  let recommend: string;

  if (chosenPjtj) {
    const pureBuy = nonNegInt(chosenPjtj.RATING_BUY_NUM);
    const add = nonNegInt(chosenPjtj.RATING_ADD_NUM);
    const neutral = nonNegInt(chosenPjtj.RATING_NEUTRAL_NUM);
    const reduce = nonNegInt(chosenPjtj.RATING_REDUCE_NUM);
    const sale = nonNegInt(chosenPjtj.RATING_SALE_NUM);
    const buy = pureBuy + add;
    const sell = reduce + sale;
    const reportedTotal = nonNegInt(chosenPjtj.RATING_ORG_NUM);
    const total = Math.max(reportedTotal, buy + neutral + sell);
    distribution = {
      buy,
      hold: neutral,
      sell,
      ...(pureBuy > 0 ? { strongBuy: pureBuy } : {}),
      ...(add > 0 ? { over: add } : {}),
      ...(reduce > 0 ? { under: reduce } : {}),
      total,
    };
    const compreScore = finite(chosenPjtj.COMPRE_RATING_NUM);
    const compreLabel =
      typeof chosenPjtj.COMPRE_RATING === 'string' ? chosenPjtj.COMPRE_RATING : undefined;
    recommend = recommendFromDistribution(distribution, compreLabel, compreScore);
  } else if (dedupedOpinions.length > 0) {
    distribution = buildDistributionFromOpinions(dedupedOpinions);
    recommend = recommendFromDistribution(distribution);
  } else {
    return null;
  }

  if (distribution.total === 0 && targetStats.mean === undefined) {
    return null;
  }

  return {
    symbol: parsed.displaySymbol,
    recommend,
    ...(targetStats.mean !== undefined ? { target: targetStats.mean } : {}),
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    analyst: {
      distribution,
      ...(industryName ? { industryName } : {}),
      ...(targetStats.highest !== undefined ? { highestTarget: targetStats.highest } : {}),
      ...(targetStats.lowest !== undefined ? { lowestTarget: targetStats.lowest } : {}),
    },
    institutional: {
      distribution,
      currency: parsed.currency,
    },
  };
}

async function fetchHkInstitutionRating(options: {
  parsed: ParsedCnHkSymbol;
  datacenterOrigin: string;
  fetchJson: EastmoneyHttpJsonFetcher;
  signal?: AbortSignal;
  nowMs: number;
}): Promise<InstitutionRating | null> {
  const { parsed, datacenterOrigin, fetchJson, signal, nowMs } = options;
  const secucode = `${parsed.rawCode}.HK`;
  const filter = encodeURIComponent(`(SECUCODE="${secucode}")`);
  const url = `${datacenterOrigin}/securities/api/data/v1/get?reportName=RPT_HKF10_INFO_ORGRATING&columns=ALL&quoteColumns=&filter=${filter}&pageNumber=1&pageSize=50&sortTypes=-1&sortColumns=PUBLISH_DATE&source=F10&client=PC`;

  const body = await fetchJson(url, signal);
  const rows = extractDataCenterRows(body);
  if (rows.length === 0) return null;

  const cutoff365Sec = Math.floor((nowMs - 365 * DAY_MS) / 1000);
  const cutoff180Sec = Math.floor((nowMs - 180 * DAY_MS) / 1000);

  const byOrg = new Map<string, DeduplicatedBrokerOpinion>();
  let latestTs: number | undefined;
  let rawAvgLabel: string | undefined;

  for (const row of rows) {
    const orgKey =
      (typeof row.ORG_CODE === 'string' && row.ORG_CODE.trim()) ||
      (typeof row.ORG_NAME === 'string' && row.ORG_NAME.trim()) ||
      '';
    if (!orgKey) continue;

    const dateStr = extractDatePrefix(row.PUBLISH_DATE);
    const publishedAt = (dateStr ? parseCnHkTimestamp(dateStr) : undefined) ?? 0;
    if (publishedAt > 0 && publishedAt < cutoff365Sec && byOrg.size >= 3) {
      continue;
    }
    if (publishedAt > 0 && (!latestTs || publishedAt > latestTs)) {
      latestTs = publishedAt;
    }
    if (!rawAvgLabel && typeof row.RATINGAVG === 'string' && row.RATINGAVG.trim() !== '') {
      rawAvgLabel = row.RATINGAVG.trim();
    }

    const targetPrice = positiveFinite(row.TARGET_PRICE);
    const bucket =
      classifyChineseRating(row.RATING_NAME_NEW) ?? classifyChineseRating(row.RATING_NAME);

    const existing = byOrg.get(orgKey);
    if (!existing || publishedAt > existing.publishedAt) {
      byOrg.set(orgKey, {
        orgKey,
        publishedAt,
        bucket,
        ...(targetPrice !== undefined ? { targetPrice } : {}),
      });
    } else if (existing.targetPrice === undefined && targetPrice !== undefined) {
      if (existing.publishedAt - publishedAt <= 180 * 86_400) {
        byOrg.set(orgKey, { ...existing, targetPrice });
      }
    }
  }

  const allOpinions = [...byOrg.values()];
  if (allOpinions.length === 0) return null;

  // Prefer trailing 180-day consensus when >= 3 institutions published within 180 days.
  const recent180 = allOpinions.filter((op) => op.publishedAt >= cutoff180Sec);
  const activeCohort = recent180.length >= 3 ? recent180 : allOpinions;

  const distribution = buildDistributionFromOpinions(activeCohort);
  const targets180 = recent180
    .map((op) => op.targetPrice)
    .filter((val): val is number => val !== undefined && val > 0);
  const targetsAll = allOpinions
    .map((op) => op.targetPrice)
    .filter((val): val is number => val !== undefined && val > 0);
  const targetStats = summarizeTargets(targets180.length >= 2 ? targets180 : targetsAll);

  if (distribution.total === 0 && targetStats.mean === undefined) {
    return null;
  }

  const recommend = recommendFromDistribution(distribution, rawAvgLabel);

  return {
    symbol: parsed.displaySymbol,
    recommend,
    ...(targetStats.mean !== undefined ? { target: targetStats.mean } : {}),
    ...(latestTs !== undefined ? { updatedAt: latestTs } : {}),
    analyst: {
      distribution,
      ...(targetStats.highest !== undefined ? { highestTarget: targetStats.highest } : {}),
      ...(targetStats.lowest !== undefined ? { lowestTarget: targetStats.lowest } : {}),
    },
    institutional: {
      distribution,
      currency: parsed.currency,
    },
  };
}

// ── 2. Corporate Financial & Dividend Calendar (`research.events`) ─────────

export type SupportedEastmoneyEventType = 'financial' | 'report' | 'dividend';

export function isSupportedEastmoneyEventType(
  raw: unknown
): raw is SupportedEastmoneyEventType {
  return raw === 'financial' || raw === 'report' || raw === 'dividend';
}

function normalizeIsoDateInput(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : undefined;
}

function buildSecucodeInClause(codes: readonly string[]): string {
  const quoted = codes.map((code) => `"${code.replace(/"/g, '')}"`).join(',');
  return `(SECUCODE in (${quoted}))`;
}

function eventTimestampAtShanghaiClock(localDate: string, clockHHmm: string): number | undefined {
  return parseCnHkTimestamp(`${localDate} ${clockHHmm}:00`);
}

export async function fetchEastmoneyCalendarEvents(options: {
  eventType: SupportedEastmoneyEventType;
  symbols?: readonly string[];
  start?: unknown;
  end?: unknown;
  count?: unknown;
  datacenterOrigin?: string;
  datacenterWebOrigin?: string;
  fetchJson: EastmoneyHttpJsonFetcher;
  signal?: AbortSignal;
  nowMs?: number;
}): Promise<CalendarEvent[]> {
  const { eventType, fetchJson, signal } = options;
  const nowMs = options.nowMs ?? Date.now();
  const startDate = normalizeIsoDateInput(options.start) ?? formatShanghaiDate(nowMs);
  const endDate = normalizeIsoDateInput(options.end);
  const rawCount = finite(options.count);
  const maxCount =
    rawCount !== undefined && rawCount >= 1 ? Math.min(200, Math.floor(rawCount)) : 50;

  const datacenterOrigin = options.datacenterOrigin ?? DEFAULT_DATACENTER_ORIGIN;
  const datacenterWebOrigin = options.datacenterWebOrigin ?? DEFAULT_DATACENTER_WEB_ORIGIN;

  const hasSymbolFilter = Array.isArray(options.symbols) && options.symbols.length > 0;
  const cnSecucodes: string[] = [];
  const hkSecucodes: string[] = [];

  if (hasSymbolFilter) {
    const seen = new Set<string>();
    for (const rawSym of options.symbols!) {
      if (typeof rawSym !== 'string') continue;
      const parsed = parseCnHkSymbol(rawSym);
      if (!parsed) continue;
      if (parsed.market === 'CN') {
        const suffix = parsed.exchange === 'SSE' ? 'SH' : 'SZ';
        const code = `${parsed.rawCode}.${suffix}`;
        if (!seen.has(code)) {
          seen.add(code);
          cnSecucodes.push(code);
        }
      } else {
        const code = `${parsed.rawCode}.HK`;
        if (!seen.has(code)) {
          seen.add(code);
          hkSecucodes.push(code);
        }
      }
    }
    // Caller filtered strictly by non-CN/HK symbols (e.g. US-only portfolio).
    if (cnSecucodes.length === 0 && hkSecucodes.length === 0) {
      return [];
    }
  }

  const pageSize = Math.min(100, Math.max(25, maxCount));
  const tasks: Promise<CalendarEvent[]>[] = [];

  const includeReports = eventType === 'financial' || eventType === 'report';
  const includeDividends = eventType === 'financial' || eventType === 'dividend';

  // 1) A-share scheduled financial report disclosures (`RPT_PUBLIC_BS_APPOIN`)
  if (includeReports && (!hasSymbolFilter || cnSecucodes.length > 0)) {
    let filter = `(APPOINT_PUBLISH_DATE>='${startDate}')(IS_PUBLISH='0')`;
    if (endDate) filter += `(APPOINT_PUBLISH_DATE<='${endDate}')`;
    if (hasSymbolFilter) filter = `${buildSecucodeInClause(cnSecucodes)}${filter}`;
    const url = `${datacenterWebOrigin}/api/data/v1/get?reportName=RPT_PUBLIC_BS_APPOIN&columns=SECUCODE,SECURITY_CODE,SECURITY_NAME_ABBR,REPORT_TYPE_NAME,APPOINT_PUBLISH_DATE,FIRST_APPOINT_DATE,IS_PUBLISH,TRADE_MARKET&filter=${encodeURIComponent(filter)}&pageNumber=1&pageSize=${pageSize}&sortTypes=1&sortColumns=APPOINT_PUBLISH_DATE`;

    tasks.push(
      fetchJson(url, signal)
        .then((body) => mapCnDisclosureRows(extractDataCenterRows(body)))
        .catch(() => [])
    );
  }

  // 2) A-share upcoming ex-dividend & cash payout calendar (`RPT_SHAREBONUS_DET`)
  if (includeDividends && (!hasSymbolFilter || cnSecucodes.length > 0)) {
    let filter = `(EX_DIVIDEND_DATE>='${startDate}')`;
    if (endDate) filter += `(EX_DIVIDEND_DATE<='${endDate}')`;
    if (hasSymbolFilter) filter = `${buildSecucodeInClause(cnSecucodes)}${filter}`;
    const url = `${datacenterWebOrigin}/api/data/v1/get?reportName=RPT_SHAREBONUS_DET&columns=SECUCODE,SECURITY_CODE,SECURITY_NAME_ABBR,IMPL_PLAN_PROFILE,PRETAX_BONUS_RMB,EQUITY_RECORD_DATE,EX_DIVIDEND_DATE,DIVIDENT_RATIO,ASSIGN_PROGRESS,REPORT_DATE&filter=${encodeURIComponent(filter)}&pageNumber=1&pageSize=${pageSize}&sortTypes=1&sortColumns=EX_DIVIDEND_DATE`;

    tasks.push(
      fetchJson(url, signal)
        .then((body) => mapCnDividendRows(extractDataCenterRows(body)))
        .catch(() => [])
    );
  }

  // 3) Hong Kong stock upcoming ex-dividend & payout calendar (`RPT_HKF10_INFO_DIVIDEND`)
  if (includeDividends && (!hasSymbolFilter || hkSecucodes.length > 0)) {
    let filter = `(EX_DIVIDEND_DATE>='${startDate}')`;
    if (endDate) filter += `(EX_DIVIDEND_DATE<='${endDate}')`;
    if (hasSymbolFilter) filter = `${buildSecucodeInClause(hkSecucodes)}${filter}`;
    const url = `${datacenterOrigin}/securities/api/data/v1/get?reportName=RPT_HKF10_INFO_DIVIDEND&columns=ALL&filter=${encodeURIComponent(filter)}&pageNumber=1&pageSize=${pageSize}&sortTypes=1&sortColumns=EX_DIVIDEND_DATE&source=F10&client=PC`;

    tasks.push(
      fetchJson(url, signal)
        .then((body) => mapHkDividendRows(extractDataCenterRows(body)))
        .catch(() => [])
    );
  }

  const batches = await Promise.all(tasks);
  const byId = new Map<string, CalendarEvent>();
  for (const batch of batches) {
    for (const ev of batch) {
      if (!byId.has(ev.id)) byId.set(ev.id, ev);
    }
  }

  return [...byId.values()].sort((a, b) => a.date - b.date).slice(0, maxCount);
}

function mapCnDisclosureRows(rows: readonly Record<string, unknown>[]): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const rawSecucode = typeof row.SECUCODE === 'string' ? row.SECUCODE.trim() : '';
    const parsed = parseCnHkSymbol(rawSecucode);
    if (!parsed) continue;

    const localDate =
      extractDatePrefix(row.APPOINT_PUBLISH_DATE) ?? extractDatePrefix(row.FIRST_APPOINT_DATE);
    if (!localDate) continue;

    // Scheduled disclosures release post-close (~18:00 CST) so same-day items stay visible all trading day.
    const date = eventTimestampAtShanghaiClock(localDate, '18:00');
    if (!date) continue;

    const stockName =
      typeof row.SECURITY_NAME_ABBR === 'string' && row.SECURITY_NAME_ABBR.trim() !== ''
        ? row.SECURITY_NAME_ABBR.trim()
        : parsed.displaySymbol;
    const reportType =
      typeof row.REPORT_TYPE_NAME === 'string' && row.REPORT_TYPE_NAME.trim() !== ''
        ? row.REPORT_TYPE_NAME.trim().replace(/\s+/g, '')
        : '定期报告';
    const tradeMarket =
      typeof row.TRADE_MARKET === 'string' && row.TRADE_MARKET.trim() !== ''
        ? row.TRADE_MARKET.trim()
        : parsed.exchange;

    const data: CalendarEventData[] = [{ type: 'report_period', value: reportType }];

    events.push({
      id: `em-cn-rpt-${parsed.displaySymbol}-${localDate}-${reportType}`,
      date,
      type: 'report',
      activityType: 'scheduled-disclosure',
      symbol: parsed.displaySymbol,
      name: `${stockName} · ${reportType}预约披露`,
      market: 'CN',
      currency: 'CNY',
      content: `${tradeMarket}预约披露${reportType}（预计 ${localDate} 盘后发布）。`,
      localDate,
      data,
    });
  }
  return events;
}

function mapCnDividendRows(rows: readonly Record<string, unknown>[]): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const rawSecucode = typeof row.SECUCODE === 'string' ? row.SECUCODE.trim() : '';
    const parsed = parseCnHkSymbol(rawSecucode);
    if (!parsed) continue;

    const localDate = extractDatePrefix(row.EX_DIVIDEND_DATE);
    if (!localDate) continue;

    // Ex-dividend takes effect at exchange open (09:30 CST).
    const date = eventTimestampAtShanghaiClock(localDate, '09:30');
    if (!date) continue;

    const stockName =
      typeof row.SECURITY_NAME_ABBR === 'string' && row.SECURITY_NAME_ABBR.trim() !== ''
        ? row.SECURITY_NAME_ABBR.trim()
        : parsed.displaySymbol;
    const plan =
      typeof row.IMPL_PLAN_PROFILE === 'string' && row.IMPL_PLAN_PROFILE.trim() !== ''
        ? row.IMPL_PLAN_PROFILE.trim()
        : '分红派息除权除息';
    const recordDate = extractDatePrefix(row.EQUITY_RECORD_DATE);
    const divRatio = positiveFinite(row.DIVIDENT_RATIO);

    const compactPlan = plan.replace(/\s*\([^)]*含税[^)]*\)/g, '').trim() || plan;
    const data: CalendarEventData[] = [{ type: 'dividend_plan', value: compactPlan }];
    if (divRatio !== undefined) {
      data.push({ type: 'dividend_yield', value: `${(divRatio * 100).toFixed(2)}%` });
    }
    if (recordDate) {
      data.push({ type: 'record_date', value: recordDate });
    }

    events.push({
      id: `em-cn-div-${parsed.displaySymbol}-${localDate}`,
      date,
      type: 'dividend',
      activityType: 'ex-dividend',
      symbol: parsed.displaySymbol,
      name: `${stockName} · 除权除息`,
      market: 'CN',
      currency: 'CNY',
      content: `${plan}${recordDate ? `（股权登记日 ${recordDate}）` : ''}`,
      localDate,
      data,
    });
  }
  return events;
}

function canonicalHkSymbol(parsed: ParsedCnHkSymbol): string {
  const stripped = parsed.rawCode.replace(/^0+/, '') || '0';
  const code = stripped.length <= 4 ? stripped.padStart(4, '0') : parsed.rawCode;
  return `${code}.HK`;
}

function mapHkDividendRows(rows: readonly Record<string, unknown>[]): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const rawSecucode = typeof row.SECUCODE === 'string' ? row.SECUCODE.trim() : '';
    const parsed = parseCnHkSymbol(rawSecucode);
    if (!parsed) continue;
    const symbol = canonicalHkSymbol(parsed);

    const localDate = extractDatePrefix(row.EX_DIVIDEND_DATE);
    if (!localDate) continue;

    const date = eventTimestampAtShanghaiClock(localDate, '09:30');
    if (!date) continue;

    const stockName =
      typeof row.SECURITY_NAME_ABBR === 'string' && row.SECURITY_NAME_ABBR.trim() !== ''
        ? row.SECURITY_NAME_ABBR.trim()
        : symbol;
    const period =
      typeof row.ASSIGN_PERIOD === 'string' && row.ASSIGN_PERIOD.trim() !== ''
        ? row.ASSIGN_PERIOD.trim()
        : '派息';
    const plan =
      typeof row.PLAN_EXPLAIN === 'string' && row.PLAN_EXPLAIN.trim() !== ''
        ? row.PLAN_EXPLAIN.trim()
        : '港股除净派息';
    const paymentDate = extractDatePrefix(row.DIVIDEND_DATE);

    const data: CalendarEventData[] = [{ type: 'dividend_plan', value: plan }];
    if (paymentDate) {
      data.push({ type: 'payment_date', value: paymentDate });
    }

    events.push({
      id: `em-hk-div-${symbol}-${localDate}-${period}`,
      date,
      type: 'dividend',
      activityType: 'ex-dividend',
      symbol,
      name: `${stockName} · ${period}除净`,
      market: 'HK',
      currency: 'HKD',
      content: `${plan}${paymentDate ? `（派息日 ${paymentDate}）` : ''}`,
      localDate,
      data,
    });
  }
  return events;
}
