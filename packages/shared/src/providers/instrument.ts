import {
  DEFAULT_INSTRUMENT_CATALOG,
  getProviderSymbol,
  InstrumentResolver,
  isCanonicalInstrument,
  type CanonicalInstrument,
  type InstrumentCatalogSnapshot,
  type InstrumentResolution,
  type InstrumentResolutionOptions,
  type ProviderError,
  type ProviderResult,
} from '@finagent/core';
import { isRecord } from '../guards.ts';
import { JsonFileStore } from '../storage/json-file-store.ts';

export const INSTRUMENT_CATALOG_FILE = 'instruments.json';

export type BoundProviderInput =
  | {
      ok: true;
      symbol: string;
      instrument?: CanonicalInstrument;
      instrumentId?: string;
      input: Record<string, unknown>;
    }
  | { ok: false; error: ProviderError };

/**
 * Adapter-side bind: a canonical instrument is converted to that provider's
 * symbol. Bare ticker strings stay as-is so unknown listings still work.
 */
export function bindProviderInput(input: unknown, providerId: string): BoundProviderInput {
  const record = isRecord(input) ? { ...input } : {};
  const instrument = isCanonicalInstrument(record.instrument) ? record.instrument : undefined;

  if (instrument) {
    const symbol = getProviderSymbol(instrument, providerId);
    if (!symbol) {
      return {
        ok: false,
        error: {
          code: 'UNSUPPORTED_CAPABILITY',
          message: `No ${providerId} symbol is mapped for ${instrument.instrumentId}.`,
        },
      };
    }
    record.symbol = symbol;
    return {
      ok: true,
      symbol,
      instrument,
      instrumentId: instrument.instrumentId,
      input: record,
    };
  }

  const symbol = typeof record.symbol === 'string' ? record.symbol.trim() : '';
  const instrumentId =
    typeof record.instrumentId === 'string' && record.instrumentId.trim() !== ''
      ? record.instrumentId.trim()
      : undefined;
  return { ok: true, symbol, instrumentId, input: record };
}

export function stampInstrumentId<T>(data: T, instrumentId?: string): T {
  if (!instrumentId) return data;
  if (Array.isArray(data)) {
    return data.map((item) => stampInstrumentId(item, instrumentId)) as T;
  }
  if (typeof data === 'object' && data !== null) {
    return { ...data, instrumentId };
  }
  return data;
}

export function stampProviderResult<T>(
  result: ProviderResult<T>,
  instrumentId?: string
): ProviderResult<T> {
  if (!instrumentId || !result.ok) return result;
  return {
    ok: true,
    data: stampInstrumentId(result.data, instrumentId),
    provenance: { ...result.provenance, instrumentId },
  };
}

export function attachResolvedInstrument(
  input: Record<string, unknown>,
  resolution: InstrumentResolution
): Record<string, unknown> {
  if (resolution.status !== 'resolved') return input;
  return {
    ...input,
    instrument: resolution.instrument,
    instrumentId: resolution.instrument.instrumentId,
  };
}

/** Persist and reload the versioned provider-alias catalog. */
export class InstrumentCatalogStore {
  constructor(
    private readonly store: JsonFileStore,
    private readonly now: () => number = Date.now
  ) {}

  async load(): Promise<InstrumentResolver> {
    const snapshot = await this.store.read<InstrumentCatalogSnapshot | null>(
      INSTRUMENT_CATALOG_FILE,
      null
    );
    if (!snapshot) {
      const resolver = new InstrumentResolver(DEFAULT_INSTRUMENT_CATALOG);
      await this.save(resolver);
      return resolver;
    }
    const merged = mergeDefaultSeedInstruments(snapshot.instruments, DEFAULT_INSTRUMENT_CATALOG);
    const resolver = InstrumentResolver.fromSnapshot({
      ...snapshot,
      instruments: merged.instruments,
    });
    if (merged.changed) {
      await this.save(resolver);
    }
    return resolver;
  }

  async save(resolver: InstrumentResolver): Promise<void> {
    await this.store.write(INSTRUMENT_CATALOG_FILE, resolver.snapshot(this.now()));
  }
}

export type InstrumentQueryResolver = (
  query: string,
  options?: InstrumentResolutionOptions
) => InstrumentResolution;

/**
 * Backfill newly-added default seed listings and missing provider aliases into
 * a persisted catalog snapshot without overwriting existing user instruments.
 */
function mergeDefaultSeedInstruments(
  persisted: readonly CanonicalInstrument[],
  seeds: readonly CanonicalInstrument[]
): { instruments: CanonicalInstrument[]; changed: boolean } {
  let changed = false;
  const byId = new Map<string, CanonicalInstrument>();
  const usedProviderKeys = new Set<string>();

  for (const inst of persisted) {
    const copy: CanonicalInstrument = {
      ...inst,
      nameAliases: inst.nameAliases ? [...inst.nameAliases] : undefined,
      providerAliases: inst.providerAliases.map((a) => ({ ...a })),
      externalIds: inst.externalIds?.map((e) => ({ ...e })),
    };
    byId.set(copy.instrumentId.trim().toUpperCase(), copy);
    for (const alias of copy.providerAliases) {
      usedProviderKeys.add(
        `${alias.providerId.trim().toLowerCase()}:${alias.symbol.trim().toUpperCase()}`
      );
    }
  }

  for (const seed of seeds) {
    const idKey = seed.instrumentId.trim().toUpperCase();
    const existing = byId.get(idKey);
    if (!existing) {
      const conflict = seed.providerAliases.some((alias) =>
        usedProviderKeys.has(
          `${alias.providerId.trim().toLowerCase()}:${alias.symbol.trim().toUpperCase()}`
        )
      );
      if (!conflict) {
        const added: CanonicalInstrument = {
          ...seed,
          nameAliases: seed.nameAliases ? [...seed.nameAliases] : undefined,
          providerAliases: seed.providerAliases.map((a) => ({ ...a })),
          externalIds: seed.externalIds?.map((e) => ({ ...e })),
        };
        byId.set(idKey, added);
        for (const alias of added.providerAliases) {
          usedProviderKeys.add(
            `${alias.providerId.trim().toLowerCase()}:${alias.symbol.trim().toUpperCase()}`
          );
        }
        changed = true;
      }
      continue;
    }

    for (const alias of seed.providerAliases) {
      const providerId = alias.providerId.trim().toLowerCase();
      const aliasKey = `${providerId}:${alias.symbol.trim().toUpperCase()}`;
      const hasProvider = existing.providerAliases.some(
        (a) => a.providerId.trim().toLowerCase() === providerId
      );
      if (!hasProvider && !usedProviderKeys.has(aliasKey)) {
        existing.providerAliases.push({ ...alias });
        usedProviderKeys.add(aliasKey);
        changed = true;
      }
    }

    if (seed.nameAliases && seed.nameAliases.length > 0) {
      const currentNames = new Set(
        [existing.name, ...(existing.nameAliases ?? [])].map((n) => n.trim().toLowerCase())
      );
      for (const nameAlias of seed.nameAliases) {
        if (!currentNames.has(nameAlias.trim().toLowerCase())) {
          existing.nameAliases = [...(existing.nameAliases ?? []), nameAlias];
          currentNames.add(nameAlias.trim().toLowerCase());
          changed = true;
        }
      }
    }
  }

  return { instruments: [...byId.values()], changed };
}
