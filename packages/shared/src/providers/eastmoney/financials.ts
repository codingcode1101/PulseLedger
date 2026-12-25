import type {
  FinancialReport,
  FinancialReportAccount,
  FinancialReportIndicator,
  FinancialReportValue,
  FinancialStatement,
  NewsItem,
} from '@finagent/core';
import { isRecord } from '../../guards.ts';
import { parseCnHkTimestamp, type ParsedCnHkSymbol } from '../cn-hk-symbol.ts';

export type FinancialStatementKind = 'IS' | 'BS' | 'CF' | 'ALL';

export type EastmoneyHttpJsonFetcher = (
  url: string,
  signal?: AbortSignal
) => Promise<Record<string, unknown>>;

export type EastmoneyHttpTextFetcher = (
  url: string,
  signal?: AbortSignal,
  referer?: string
) => Promise<string>;

const DEFAULT_DATACENTER_ORIGIN = 'https://datacenter.eastmoney.com';
const DEFAULT_ANOTICE_ORIGIN = 'https://np-anotice-stock.eastmoney.com';
const DEFAULT_SEARCH_ORIGIN = 'https://search-api-web.eastmoney.com';

interface AccountSpec {
  field: string;
  name: string;
  column: string;
  fallbackColumn?: string;
  yoyColumn?: string;
  fallbackYoyColumn?: string;
  percent?: boolean;
}

const CN_IS_ACCOUNTS: readonly AccountSpec[] = [
  {
    field: 'OperatingRevenue',
    name: '营业总收入',
    column: 'TOTAL_OPERATE_INCOME',
    fallbackColumn: 'OPERATE_INCOME',
    yoyColumn: 'TOTAL_OPERATE_INCOME_YOY',
    fallbackYoyColumn: 'OPERATE_INCOME_YOY',
  },
  {
    field: 'OperatingCost',
    name: '营业成本',
    column: 'OPERATE_COST',
    yoyColumn: 'OPERATE_COST_YOY',
  },
  { field: 'SalesExpense', name: '销售费用', column: 'SALE_EXPENSE' },
  { field: 'AdminExpense', name: '管理费用', column: 'MANAGE_EXPENSE' },
  { field: 'ResearchExpense', name: '研发费用', column: 'RESEARCH_EXPENSE' },
  { field: 'FinanceExpense', name: '财务费用', column: 'FINANCE_EXPENSE' },
  {
    field: 'OperatingProfit',
    name: '营业利润',
    column: 'OPERATE_PROFIT',
    yoyColumn: 'OPERATE_PROFIT_YOY',
  },
  { field: 'PretaxProfit', name: '利润总额', column: 'TOTAL_PROFIT' },
  {
    field: 'NetIncome',
    name: '归母净利润',
    column: 'PARENT_NETPROFIT',
    fallbackColumn: 'NETPROFIT',
    yoyColumn: 'PARENT_NETPROFIT_YOY',
    fallbackYoyColumn: 'NETPROFIT_YOY',
  },
  {
    field: 'BasicEPS',
    name: '基本每股收益',
    column: 'BASIC_EPS',
    yoyColumn: 'BASIC_EPS_YOY',
  },
];

const CN_RATIO_ACCOUNTS: readonly AccountSpec[] = [
  { field: 'GrossMgn', name: '销售毛利率(%)', column: 'XSMLL', percent: true },
  { field: 'NetProfitMargin', name: '销售净利率(%)', column: 'XSJLL', percent: true },
  { field: 'ROE', name: '净资产收益率ROE(%)', column: 'ROEJQ', fallbackColumn: 'ROEKCJQ', percent: true },
];

const CN_BS_ACCOUNTS: readonly AccountSpec[] = [
  { field: 'TotalAssets', name: '总资产', column: 'TOTAL_ASSETS', yoyColumn: 'TOTAL_ASSETS_YOY' },
  { field: 'TotalCurrentAssets', name: '流动资产合计', column: 'TOTAL_CURRENT_ASSETS' },
  { field: 'CashAndEquivalents', name: '货币资金', column: 'MONETARYFUNDS' },
  { field: 'AccountsReceivable', name: '应收账款', column: 'ACCOUNTS_RECE' },
  { field: 'Inventory', name: '存货', column: 'INVENTORY' },
  { field: 'FixedAssets', name: '固定资产', column: 'FIXED_ASSET' },
  { field: 'IntangibleAssets', name: '无形资产', column: 'INTANGIBLE_ASSET' },
  { field: 'TotalNonCurrentAssets', name: '非流动资产合计', column: 'TOTAL_NONCURRENT_ASSETS' },
  {
    field: 'TotalLiabilities',
    name: '总负债',
    column: 'TOTAL_LIABILITIES',
    yoyColumn: 'TOTAL_LIABILITIES_YOY',
  },
  { field: 'TotalCurrentLiabilities', name: '流动负债合计', column: 'TOTAL_CURRENT_LIAB' },
  { field: 'TotalNonCurrentLiabilities', name: '非流动负债合计', column: 'TOTAL_NONCURRENT_LIAB' },
  { field: 'TotalEquity', name: '股东权益合计', column: 'TOTAL_EQUITY' },
  {
    field: 'ParentEquity',
    name: '归属母公司股东权益',
    column: 'TOTAL_PARENT_EQUITY',
    yoyColumn: 'TOTAL_PARENT_EQUITY_YOY',
  },
];

const CN_CF_ACCOUNTS: readonly AccountSpec[] = [
  { field: 'OperatingCashInflow', name: '经营活动现金流入小计', column: 'TOTAL_OPERATE_INFLOW' },
  { field: 'OperatingCashOutflow', name: '经营活动现金流出小计', column: 'TOTAL_OPERATE_OUTFLOW' },
  {
    field: 'OperatingCashFlow',
    name: '经营活动产生的现金流量净额',
    column: 'NETCASH_OPERATE',
    yoyColumn: 'NETCASH_OPERATE_YOY',
  },
  { field: 'InvestingCashFlow', name: '投资活动产生的现金流量净额', column: 'NETCASH_INVEST' },
  { field: 'FinancingCashFlow', name: '筹资活动产生的现金流量净额', column: 'NETCASH_FINANCE' },
  { field: 'NetCashChange', name: '现金及现金等价物净增加额', column: 'CCE_ADD' },
  { field: 'EndingCash', name: '期末现金及现金等价物余额', column: 'END_CCE' },
];

const HK_IS_ACCOUNTS: readonly AccountSpec[] = [
  {
    field: 'OperatingRevenue',
    name: '营运收入',
    column: 'OPERATE_INCOME',
    yoyColumn: 'OPERATE_INCOME_YOY',
  },
  {
    field: 'GrossProfit',
    name: '毛利',
    column: 'GROSS_PROFIT',
    yoyColumn: 'GROSS_PROFIT_YOY',
  },
  { field: 'OperatingProfit', name: '经营溢利', column: 'OPERATE_PROFIT' },
  { field: 'PretaxProfit', name: '除税前溢利', column: 'PRETAX_PROFIT' },
  {
    field: 'NetIncome',
    name: '股东应占溢利',
    column: 'HOLDER_PROFIT',
    yoyColumn: 'HOLDER_PROFIT_YOY',
  },
  { field: 'BasicEPS', name: '每股基本盈利', column: 'BASIC_EPS' },
  { field: 'DilutedEPS', name: '每股摊薄盈利', column: 'DILUTED_EPS' },
];

const HK_RATIO_ACCOUNTS: readonly AccountSpec[] = [
  { field: 'GrossMgn', name: '毛利率(%)', column: 'GROSS_PROFIT_RATIO', percent: true },
  { field: 'NetProfitMargin', name: '净利率(%)', column: 'NET_PROFIT_RATIO', percent: true },
  { field: 'ROE', name: '净资产收益率ROE(%)', column: 'ROE_AVG', fallbackColumn: 'ROE_YEARLY', percent: true },
  { field: 'ROA', name: '总资产收益率ROA(%)', column: 'ROA', percent: true },
];

const HK_BS_ACCOUNTS: readonly AccountSpec[] = [
  { field: 'TotalAssets', name: '总资产', column: 'TOTAL_ASSETS' },
  { field: 'CashAndEquivalents', name: '期末现金及等价物', column: 'END_CASH' },
  { field: 'TotalLiabilities', name: '总负债', column: 'TOTAL_LIABILITIES' },
  { field: 'ParentEquity', name: '股东权益', column: 'TOTAL_PARENT_EQUITY' },
  { field: 'DebtToAssetRatio', name: '资产负债率(%)', column: 'DEBT_ASSET_RATIO', percent: true },
  { field: 'CurrentRatio', name: '流动比率', column: 'CURRENT_RATIO' },
];

const HK_CF_ACCOUNTS: readonly AccountSpec[] = [
  { field: 'OperatingCashFlow', name: '经营业务现金净额', column: 'NETCASH_OPERATE' },
  { field: 'InvestingCashFlow', name: '投资业务现金净额', column: 'NETCASH_INVEST' },
  { field: 'FinancingCashFlow', name: '融资业务现金净额', column: 'NETCASH_FINANCE' },
  { field: 'EndingCash', name: '期末现金', column: 'END_CASH' },
];

function finite(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '-') return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function formatYoy(raw: unknown): string | undefined {
  const num = finite(raw);
  if (num === undefined) return undefined;
  return num.toFixed(2);
}

interface ParsedFiscalPeriod {
  fpEnd: number;
  period: string;
  year: number;
  monthDay: string;
  filedAt?: number;
}

function parseFiscalPeriod(row: Record<string, unknown>): ParsedFiscalPeriod | null {
  const rawDate =
    typeof row.REPORT_DATE === 'string'
      ? row.REPORT_DATE
      : typeof row.STD_REPORT_DATE === 'string'
        ? row.STD_REPORT_DATE
        : '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const monthDay = `${match[2]}-${match[3]}`;
  const fpEnd = parseCnHkTimestamp(`${match[1]}-${monthDay}`);
  if (!fpEnd || !Number.isFinite(year)) return null;

  let quarterLabel = `${year} (${monthDay})`;
  if (monthDay === '03-31') quarterLabel = `Q1 ${year}`;
  else if (monthDay === '06-30') quarterLabel = `Q2 ${year}`;
  else if (monthDay === '09-30') quarterLabel = `Q3 ${year}`;
  else if (monthDay === '12-31') quarterLabel = `FY ${year}`;

  const noticeRaw = typeof row.NOTICE_DATE === 'string' ? row.NOTICE_DATE.trim() : '';
  const noticeMatch = /^(\d{4}-\d{2}-\d{2})/.exec(noticeRaw);
  const filedAt = noticeMatch ? parseCnHkTimestamp(noticeMatch[1]) : undefined;

  return {
    fpEnd,
    period: quarterLabel,
    year,
    monthDay,
    ...(filedAt !== undefined ? { filedAt } : {}),
  };
}

function matchesReportFilter(monthDay: string, reportCode: string): boolean {
  switch (reportCode) {
    case 'af':
      return monthDay === '12-31';
    case 'saf':
      return monthDay === '06-30';
    case 'q1':
      return monthDay === '03-31';
    case '3q':
      return monthDay === '09-30';
    default:
      return true;
  }
}

function buildIndicatorFromRows(
  title: string,
  currency: string,
  rows: Record<string, unknown>[],
  specs: readonly AccountSpec[],
  reportCode: string,
  maxPeriods = 8
): FinancialReportIndicator | null {
  const filteredRows: Array<{ row: Record<string, unknown>; fp: ParsedFiscalPeriod }> = [];
  const seenDates = new Set<number>();

  for (const row of rows) {
    const fp = parseFiscalPeriod(row);
    if (!fp || seenDates.has(fp.fpEnd)) continue;
    if (!matchesReportFilter(fp.monthDay, reportCode)) continue;
    seenDates.add(fp.fpEnd);
    filteredRows.push({ row, fp });
  }

  // Newest-first invariant required by `compare` and `screening` extractors.
  filteredRows.sort((a, b) => b.fp.fpEnd - a.fp.fpEnd);
  const selected = filteredRows.slice(0, maxPeriods);
  if (selected.length === 0) return null;

  const periods = selected.map((entry) => entry.fp.period);
  const hasYoy = specs.some((s) => Boolean(s.yoyColumn));

  const accounts: FinancialReportAccount[] = specs.map((spec) => {
    const values: FinancialReportValue[] = selected.map(({ row, fp }) => {
      const primary = finite(row[spec.column]);
      const val =
        primary !== undefined
          ? primary
          : spec.fallbackColumn
            ? finite(row[spec.fallbackColumn])
            : undefined;
      const yoyPrimary = spec.yoyColumn ? formatYoy(row[spec.yoyColumn]) : undefined;
      const yoy =
        yoyPrimary !== undefined
          ? yoyPrimary
          : spec.fallbackYoyColumn
            ? formatYoy(row[spec.fallbackYoyColumn])
            : undefined;

      // Preserve captured missing periods distinct from explicit 0 (issue contract).
      return {
        fpEnd: fp.fpEnd,
        period: fp.period,
        year: fp.year,
        ...(val !== undefined ? { value: val } : {}),
        ...(fp.filedAt !== undefined ? { filedAt: fp.filedAt } : {}),
        ...(yoy !== undefined ? { yoy } : {}),
      };
    });

    return {
      field: spec.field,
      name: `${spec.name}(${currency})`,
      ...(spec.percent ? { percent: true } : {}),
      values,
    };
  });

  return {
    title,
    currency,
    hasYoy,
    periods,
    accounts,
  };
}

function normalizeStatementKind(raw: unknown): FinancialStatementKind {
  if (raw === 'IS' || raw === 'BS' || raw === 'CF' || raw === 'ALL') return raw;
  return 'ALL';
}

function normalizeReportCode(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return 'qf';
  const code = raw.trim().toLowerCase();
  if (code === 'af' || code === 'saf' || code === 'q1' || code === '3q' || code === 'qf') {
    return code;
  }
  return 'qf';
}

function extractDataCenterRows(body: Record<string, unknown>): Record<string, unknown>[] {
  const result = isRecord(body.result) ? body.result : null;
  const rows = result && Array.isArray(result.data) ? result.data : [];
  return rows.filter(isRecord);
}

function buildDataCenterUrl(
  origin: string,
  reportName: string,
  secucode: string,
  source: 'HSF10' | 'F10',
  pageSize = 16
): string {
  const filter = encodeURIComponent(`(SECUCODE="${secucode}")`);
  return `${origin}/securities/api/data/v1/get?reportName=${encodeURIComponent(reportName)}&columns=ALL&quoteColumns=&filter=${filter}&pageNumber=1&pageSize=${pageSize}&sortTypes=-1&sortColumns=REPORT_DATE&source=${source}&client=PC`;
}

export async function fetchEastmoneyFinancialReport(options: {
  parsed: ParsedCnHkSymbol;
  kind?: unknown;
  report?: unknown;
  datacenterOrigin?: string;
  fetchJson: EastmoneyHttpJsonFetcher;
  signal?: AbortSignal;
}): Promise<FinancialReport | null> {
  const { parsed, fetchJson, signal } = options;
  const kind = normalizeStatementKind(options.kind);
  const reportCode = normalizeReportCode(options.report);
  const origin = options.datacenterOrigin ?? DEFAULT_DATACENTER_ORIGIN;

  const statements: FinancialReport['statements'] = {};

  if (parsed.market === 'CN') {
    const suffix = parsed.exchange === 'SSE' ? 'SH' : 'SZ';
    const secucode = `${parsed.rawCode}.${suffix}`;
    const tasks: Promise<void>[] = [];

    if (kind === 'IS' || kind === 'ALL') {
      tasks.push(
        Promise.all([
          fetchJson(buildDataCenterUrl(origin, 'RPT_F10_FINANCE_GINCOME', secucode, 'HSF10'), signal),
          fetchJson(
            buildDataCenterUrl(origin, 'RPT_F10_FINANCE_MAINFINADATA', secucode, 'HSF10'),
            signal
          ).catch(() => ({})),
        ]).then(([incomeBody, ratioBody]) => {
          const incomeRows = extractDataCenterRows(incomeBody);
          const ratioRows = extractDataCenterRows(ratioBody);
          const indicators: FinancialReportIndicator[] = [];
          const mainInd = buildIndicatorFromRows(
            '利润表',
            parsed.currency,
            incomeRows,
            CN_IS_ACCOUNTS,
            reportCode
          );
          if (mainInd) indicators.push(mainInd);
          const ratioInd = buildIndicatorFromRows(
            '盈利能力比率',
            parsed.currency,
            ratioRows,
            CN_RATIO_ACCOUNTS,
            reportCode
          );
          if (ratioInd) indicators.push(ratioInd);
          if (indicators.length > 0) statements.IS = { indicators } satisfies FinancialStatement;
        })
      );
    }

    if (kind === 'BS' || kind === 'ALL') {
      tasks.push(
        fetchJson(
          buildDataCenterUrl(origin, 'RPT_F10_FINANCE_GBALANCE', secucode, 'HSF10'),
          signal
        ).then((body) => {
          const rows = extractDataCenterRows(body);
          const ind = buildIndicatorFromRows(
            '资产负债表',
            parsed.currency,
            rows,
            CN_BS_ACCOUNTS,
            reportCode
          );
          if (ind) statements.BS = { indicators: [ind] };
        })
      );
    }

    if (kind === 'CF' || kind === 'ALL') {
      tasks.push(
        fetchJson(
          buildDataCenterUrl(origin, 'RPT_F10_FINANCE_GCASHFLOW', secucode, 'HSF10'),
          signal
        ).then((body) => {
          const rows = extractDataCenterRows(body);
          const ind = buildIndicatorFromRows(
            '现金流量表',
            parsed.currency,
            rows,
            CN_CF_ACCOUNTS,
            reportCode
          );
          if (ind) statements.CF = { indicators: [ind] };
        })
      );
    }

    await Promise.all(tasks);
  } else {
    // HK equities: `RPT_HKF10_FN_MAININDICATOR` provides clean horizontal IS/BS/CF + ratios in 1 call!
    const secucode = `${parsed.rawCode}.HK`;
    const body = await fetchJson(
      buildDataCenterUrl(origin, 'RPT_HKF10_FN_MAININDICATOR', secucode, 'F10'),
      signal
    );
    const rows = extractDataCenterRows(body);
    const reportCurrency =
      typeof rows[0]?.CURRENCY === 'string' && rows[0].CURRENCY.trim() !== ''
        ? rows[0].CURRENCY.trim().toUpperCase()
        : parsed.currency;

    if (kind === 'IS' || kind === 'ALL') {
      const indicators: FinancialReportIndicator[] = [];
      const isInd = buildIndicatorFromRows(
        '损益表',
        reportCurrency,
        rows,
        HK_IS_ACCOUNTS,
        reportCode
      );
      if (isInd) indicators.push(isInd);
      const ratioInd = buildIndicatorFromRows(
        '盈利能力比率',
        reportCurrency,
        rows,
        HK_RATIO_ACCOUNTS,
        reportCode
      );
      if (ratioInd) indicators.push(ratioInd);
      if (indicators.length > 0) statements.IS = { indicators };
    }

    if (kind === 'BS' || kind === 'ALL') {
      const bsInd = buildIndicatorFromRows(
        '资产负债表',
        reportCurrency,
        rows,
        HK_BS_ACCOUNTS,
        reportCode
      );
      if (bsInd) statements.BS = { indicators: [bsInd] };
    }

    if (kind === 'CF' || kind === 'ALL') {
      const cfInd = buildIndicatorFromRows(
        '现金流量表',
        reportCurrency,
        rows,
        HK_CF_ACCOUNTS,
        reportCode
      );
      if (cfInd) statements.CF = { indicators: [cfInd] };
    }
  }

  if (!statements.IS && !statements.BS && !statements.CF) {
    return null;
  }

  return {
    symbol: parsed.displaySymbol,
    report: reportCode,
    statements,
  };
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]*>/g, '').replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseEmNoticeTime(item: Record<string, unknown>): number | undefined {
  for (const key of ['display_time', 'eiTime', 'notice_date', 'sort_date']) {
    const raw = item[key];
    if (typeof raw !== 'string') continue;
    // Notice timestamps sometimes include `:SSS` milliseconds (`2026-12-11 17:05:02:229`).
    const cleaned = raw.trim().replace(/^(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}):\d+$/, '$1');
    const ts = parseCnHkTimestamp(cleaned);
    if (ts !== undefined) return ts;
  }
  return undefined;
}

export async function fetchEastmoneyNews(options: {
  parsed: ParsedCnHkSymbol;
  stockName?: string;
  anoticeOrigin?: string;
  searchOrigin?: string;
  fetchJson: EastmoneyHttpJsonFetcher;
  fetchText: EastmoneyHttpTextFetcher;
  signal?: AbortSignal;
}): Promise<NewsItem[]> {
  const { parsed, stockName, fetchJson, fetchText, signal } = options;
  const anoticeOrigin = options.anoticeOrigin ?? DEFAULT_ANOTICE_ORIGIN;
  const searchOrigin = options.searchOrigin ?? DEFAULT_SEARCH_ORIGIN;

  const collected: NewsItem[] = [];
  const seenUrls = new Set<string>();

  const pushUnique = (item: NewsItem): void => {
    if (!item.title || !item.url || seenUrls.has(item.url)) return;
    seenUrls.add(item.url);
    collected.push(item);
  };

  const keyword =
    stockName && stockName !== parsed.displaySymbol
      ? `${stockName} ${parsed.rawCode}`
      : parsed.rawCode;

  const searchPayload = JSON.stringify({
    uid: '',
    keyword,
    type: ['cmsArticleWebOld'],
    client: 'web',
    clientType: 'web',
    clientVersion: 'curr',
    param: {
      cmsArticleWebOld: {
        searchScope: 'default',
        sort: 'default',
        pageIndex: 1,
        pageSize: 12,
        preTag: '',
        postTag: '',
      },
    },
  });
  const searchUrl = `${searchOrigin}/search/jsonp?cb=cb&param=${encodeURIComponent(searchPayload)}`;

  const channelErrors: unknown[] = [];
  let succeededChannels = 0;

  const tasks: Promise<void>[] = [
    fetchText(searchUrl, signal, 'https://so.eastmoney.com/')
      .then((rawText) => {
        const start = rawText.indexOf('{');
        const end = rawText.lastIndexOf('}');
        if (start < 0 || end <= start) {
          throw new Error('Malformed Eastmoney news JSONP response');
        }
        const parsedJson = JSON.parse(rawText.slice(start, end + 1)) as unknown;
        if (!isRecord(parsedJson) || !isRecord(parsedJson.result)) {
          throw new Error('Unexpected Eastmoney news payload');
        }
        succeededChannels += 1;
        const articles = Array.isArray(parsedJson.result.cmsArticleWebOld)
          ? parsedJson.result.cmsArticleWebOld
          : [];
        for (const entry of articles) {
          if (!isRecord(entry)) continue;
          const code = typeof entry.code === 'string' ? entry.code.trim() : '';
          const title = typeof entry.title === 'string' ? stripHtmlTags(entry.title) : '';
          const content = typeof entry.content === 'string' ? stripHtmlTags(entry.content) : '';
          const media = typeof entry.mediaName === 'string' ? entry.mediaName.trim() : '';
          const url =
            typeof entry.url === 'string' && entry.url.trim().startsWith('http')
              ? entry.url.trim()
              : code
                ? `https://finance.eastmoney.com/a/${code}.html`
                : '';
          const dateStr = typeof entry.date === 'string' ? entry.date : '';
          const timestamp = parseCnHkTimestamp(dateStr);
          if (!title || !url || timestamp === undefined) continue;
          pushUnique({
            id: code ? `em-art-${code}` : `em-art-${timestamp}-${collected.length}`,
            title,
            summary: media && content ? `[${media}] ${content}` : content || media,
            url,
            timestamp,
            symbols: [parsed.displaySymbol],
          });
        }
      })
      .catch((err: unknown) => {
        channelErrors.push(err);
      }),
  ];

  if (parsed.market === 'CN') {
    const annUrl = `${anoticeOrigin}/api/security/ann?sr=-1&page_size=10&page_index=1&ann_type=A&client_source=web&stock_list=${encodeURIComponent(parsed.rawCode)}`;
    tasks.push(
      fetchJson(annUrl, signal)
        .then((body) => {
          succeededChannels += 1;
          const data = isRecord(body.data) ? body.data : null;
          const list = data && Array.isArray(data.list) ? data.list : [];
          for (const entry of list) {
            if (!isRecord(entry)) continue;
            const artCode = typeof entry.art_code === 'string' ? entry.art_code.trim() : '';
            const rawTitle =
              typeof entry.title_ch === 'string' && entry.title_ch.trim() !== ''
                ? entry.title_ch
                : typeof entry.title === 'string'
                  ? entry.title
                  : '';
            const title = stripHtmlTags(rawTitle);
            const timestamp = parseEmNoticeTime(entry);
            if (!artCode || !title || timestamp === undefined) continue;
            const cols = Array.isArray(entry.columns) ? entry.columns : [];
            const colName =
              isRecord(cols[0]) && typeof cols[0].column_name === 'string'
                ? cols[0].column_name.trim()
                : '交易所公告';
            pushUnique({
              id: `em-ann-${artCode}`,
              title,
              summary: colName,
              url: `https://data.eastmoney.com/notices/detail/${parsed.rawCode}/${artCode}.html`,
              timestamp,
              symbols: [parsed.displaySymbol],
            });
          }
        })
        .catch((err: unknown) => {
          channelErrors.push(err);
        })
    );
  }

  await Promise.all(tasks);
  if (signal?.aborted) return [];
  if (succeededChannels === 0 && channelErrors.length > 0) {
    throw channelErrors[0];
  }

  collected.sort((a, b) => b.timestamp - a.timestamp);
  return collected.slice(0, 15);
}
