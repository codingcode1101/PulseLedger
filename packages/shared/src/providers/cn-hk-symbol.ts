import type { Market } from '@finagent/core';
import { isRecord } from '../guards.ts';
import { bindProviderInput, type BoundProviderInput } from './instrument.ts';

export const CN_MARKET: Market = { id: 'CN', name: 'China A-shares' };
export const HK_MARKET: Market = { id: 'HK', name: 'Hong Kong' };
export const CN_HK_MARKETS: readonly Market[] = [CN_MARKET, HK_MARKET];

export interface ParsedCnHkSymbol {
  /** Normalized Folio display symbol, e.g. `600519.SH`, `300750.SZ`, `0700.HK`. */
  displaySymbol: string;
  /** Bare exchange code without suffix, e.g. `600519`, `00700`. */
  rawCode: string;
  /** Product market id (`CN` or `HK`). */
  market: 'CN' | 'HK';
  /** Human-readable exchange code (`SSE`, `SZSE`, `HKEX`). */
  exchange: 'SSE' | 'SZSE' | 'HKEX';
  /** ISO 4217 native trading currency (`CNY` or `HKD`). */
  currency: 'CNY' | 'HKD';
  /** Eastmoney `secid`, e.g. `1.600519`, `0.300750`, `116.00700`. */
  eastmoneySecid: string;
  /** Tencent symbol code, e.g. `sh600519`, `sz300750`, `hk00700`. */
  tencentCode: string;
  /** Multiplier from vendor volume units to shares (`100` for A-share lots, `1` for HK shares). */
  volumeLotMultiplier: number;
}

/**
 * Bind canonical instrument input for a CN/HK provider, falling back to the
 * `longbridge` alias (`600519.SH`, `0700.HK`) when an older persisted catalog
 * snapshot does not yet carry an explicit alias for `providerId`.
 */
export function bindCnHkInput(input: unknown, providerId: string): BoundProviderInput {
  const direct = bindProviderInput(input, providerId);
  if (direct.ok && direct.symbol) return direct;
  const fallbackIds = ['eastmoney', 'tencent', 'longbridge'].filter((id) => id !== providerId);
  for (const fallbackId of fallbackIds) {
    const bound = bindProviderInput(input, fallbackId);
    if (bound.ok && bound.symbol) return bound;
  }
  if (isRecord(input) && typeof input.symbol === 'string' && input.symbol.trim() !== '') {
    const instrumentId =
      typeof input.instrumentId === 'string' && input.instrumentId.trim() !== ''
        ? input.instrumentId.trim()
        : undefined;
    return {
      ok: true,
      symbol: input.symbol.trim(),
      ...(instrumentId ? { instrumentId } : {}),
      input: { ...input },
    };
  }
  return direct;
}

export function readInputSymbol(input: unknown): string | undefined {
  if (!isRecord(input)) return undefined;
  const symbol = input.symbol;
  return typeof symbol === 'string' && symbol.trim() !== '' ? symbol.trim() : undefined;
}

function buildShSymbol(code6: string, originalDisplay?: string): ParsedCnHkSymbol {
  return {
    displaySymbol: originalDisplay ?? `${code6}.SH`,
    rawCode: code6,
    market: 'CN',
    exchange: 'SSE',
    currency: 'CNY',
    eastmoneySecid: `1.${code6}`,
    tencentCode: `sh${code6}`,
    volumeLotMultiplier: 100,
  };
}

function buildSzSymbol(code6: string, originalDisplay?: string): ParsedCnHkSymbol {
  return {
    displaySymbol: originalDisplay ?? `${code6}.SZ`,
    rawCode: code6,
    market: 'CN',
    exchange: 'SZSE',
    currency: 'CNY',
    eastmoneySecid: `0.${code6}`,
    tencentCode: `sz${code6}`,
    volumeLotMultiplier: 100,
  };
}

function buildHkSymbol(digits: string, originalDisplay?: string): ParsedCnHkSymbol {
  const numeric = digits.replace(/^0+/, '') || '0';
  const padded5 = numeric.padStart(5, '0');
  const padded4 = numeric.length <= 4 ? numeric.padStart(4, '0') : padded5;
  return {
    displaySymbol: originalDisplay ?? `${padded4}.HK`,
    rawCode: padded5,
    market: 'HK',
    exchange: 'HKEX',
    currency: 'HKD',
    eastmoneySecid: `116.${padded5}`,
    tencentCode: `hk${padded5}`,
    volumeLotMultiplier: 1,
  };
}

/**
 * Parse Folio (`600519.SH`, `300750.SZ`, `0700.HK`, `09988.HK`), Yahoo
 * (`600519.SS`), Eastmoney (`1.600519`, `0.300750`, `116.00700`), or Tencent
 * (`sh600519`, `sz300750`, `hk00700`) symbol strings into a unified CN/HK descriptor.
 */
export function parseCnHkSymbol(raw: string, preferredDisplay?: string): ParsedCnHkSymbol | null {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;

  const preserve =
    preferredDisplay && /^[A-Z0-9]{1,6}\.(SH|SZ|HK)$/i.test(preferredDisplay.trim())
      ? preferredDisplay.trim().toUpperCase()
      : undefined;

  // Folio / Longbridge / Yahoo suffix forms: 600519.SH, 600519.SS, 300750.SZ, 0700.HK
  const dotMatch = /^(\d{1,6})\.(SH|SS|SZ|HK)$/.exec(trimmed);
  if (dotMatch) {
    const [, code, suffix] = dotMatch;
    if ((suffix === 'SH' || suffix === 'SS') && code.length === 6) {
      return buildShSymbol(code, preserve ?? `${code}.SH`);
    }
    if (suffix === 'SZ' && code.length === 6) {
      return buildSzSymbol(code, preserve ?? `${code}.SZ`);
    }
    if (suffix === 'HK' && code.length >= 1 && code.length <= 5) {
      return buildHkSymbol(code, preserve ?? `${code}.HK`);
    }
    return null;
  }

  // Tencent prefix forms: sh600519, sz300750, hk00700
  const txCn = /^(SH|SZ)(\d{6})$/.exec(trimmed);
  if (txCn) {
    return txCn[1] === 'SH'
      ? buildShSymbol(txCn[2], preserve)
      : buildSzSymbol(txCn[2], preserve);
  }
  const txHk = /^HK(\d{4,5})$/.exec(trimmed);
  if (txHk) {
    return buildHkSymbol(txHk[1], preserve);
  }

  // Eastmoney secid forms: 1.600519, 0.300750, 116.00700
  const emCn = /^([01])\.(\d{6})$/.exec(trimmed);
  if (emCn) {
    return emCn[1] === '1'
      ? buildShSymbol(emCn[2], preserve)
      : buildSzSymbol(emCn[2], preserve);
  }
  const emHk = /^116\.(\d{4,5})$/.exec(trimmed);
  if (emHk) {
    return buildHkSymbol(emHk[1], preserve);
  }

  return null;
}

/**
 * Deterministically parse China/HK exchange local timestamps (`UTC+08:00`, no DST)
 * into Unix epoch SECONDS independent of the host OS timezone.
 *
 * Accepts:
 *   - `YYYY-MM-DD`
 *   - `YYYY-MM-DD HH:mm` / `YYYY-MM-DD HH:mm:ss`
 *   - `YYYY/MM/DD HH:mm:ss`
 *   - `YYYYMMDDHHmmss` (14 digits)
 *   - `YYYYMMDDHHmm` (12 digits)
 *   - `YYYYMMDD` (8 digits)
 */
export function parseCnHkTimestamp(raw: string): number | undefined {
  const value = raw.trim();
  if (!value) return undefined;

  let iso: string | undefined;

  const dashDateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dashDateOnly) {
    iso = `${dashDateOnly[1]}-${dashDateOnly[2]}-${dashDateOnly[3]}T00:00:00+08:00`;
  }

  if (!iso) {
    const dateTime = /^(\d{4})[-/](\d{2})[-/](\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
    if (dateTime) {
      const sec = dateTime[6] ?? '00';
      iso = `${dateTime[1]}-${dateTime[2]}-${dateTime[3]}T${dateTime[4]}:${dateTime[5]}:${sec}+08:00`;
    }
  }

  if (!iso) {
    const digits14 = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
    if (digits14) {
      iso = `${digits14[1]}-${digits14[2]}-${digits14[3]}T${digits14[4]}:${digits14[5]}:${digits14[6]}+08:00`;
    }
  }

  if (!iso) {
    const digits12 = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
    if (digits12) {
      iso = `${digits12[1]}-${digits12[2]}-${digits12[3]}T${digits12[4]}:${digits12[5]}:00+08:00`;
    }
  }

  if (!iso) {
    const digits8 = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
    if (digits8) {
      iso = `${digits8[1]}-${digits8[2]}-${digits8[3]}T00:00:00+08:00`;
    }
  }

  if (!iso) return undefined;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : undefined;
}

export interface ParsedKlineRequest {
  count: number;
  period: '1m' | '5m' | '15m' | '30m' | '1h' | '1d' | '1w' | '1M';
}

const VALID_KLINE_PERIODS = new Set(['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M']);

export function readCnHkKlineOptions(input: unknown): ParsedKlineRequest | undefined {
  let count = 100;
  let period = '1d';
  if (isRecord(input)) {
    const explicit = typeof input.count === 'number' ? input.count : input.limit;
    if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
      count = Math.min(Math.floor(explicit), 1000);
    }
    if (typeof input.period === 'string' && input.period.trim() !== '') {
      period = input.period.trim();
    }
  }
  if (!VALID_KLINE_PERIODS.has(period)) return undefined;
  return { count, period: period as ParsedKlineRequest['period'] };
}
