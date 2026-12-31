/** @jest-environment jsdom */

import {
  compareSnapshots,
  makeSnapshot,
  MAX_NAME_LENGTH,
  MAX_SAVED,
  MAX_SNAPSHOT_LENGTH,
  parseSnapshot,
  readLibrary,
  writeLibrary,
} from './inventorySnapshots';

const now = new Date('2026-04-12T10:30:00.000Z');
const config = {
  version: '1.0',
  disabled: false,
  loggingEnabled: false,
  debugLoggingEnabled: false,
  include: [],
  exclude: [],
  includeCustom: ['private.exe'],
  excludeCustom: [],
  includeExcludeCustomOnly: false,
  patternsMatchCriticalSystemProcesses: false,
  architecture: [],
};
const installed = { metadata: null, config, updateAvailable: false };
const draft = { ...installed, config: null };
const updated = {
  metadata: { version: '2.0', author: 'Private author' },
  config: {
    ...config,
    disabled: true,
    loggingEnabled: true,
    debugLoggingEnabled: true,
  },
  updateAvailable: true,
  userRating: 5,
};

describe('inventory snapshots', () => {
  it('keeps only inventory fields and sorts by raw ID regardless of input order', () => {
    const snapshot = makeSnapshot(
      { z: installed, 'local@draft': draft, A: updated },
      now
    );
    expect(snapshot).toStrictEqual({
      format: 'windhawk-inventory/v1',
      capturedAt: now.toISOString(),
      mods: [
        { id: 'A', version: '2.0', state: 'disabled', logging: 'both' },
        {
          id: 'local@draft',
          version: null,
          state: 'uncompiled',
          logging: 'off',
        },
        { id: 'z', version: '1.0', state: 'enabled', logging: 'off' },
      ],
    });
    expect(
      makeSnapshot({ A: updated, z: installed, 'local@draft': draft }, now)
    ).toEqual(snapshot);
    expect(parseSnapshot(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it('distinguishes all four comparison kinds and consolidates simultaneous changes', () => {
    const before = makeSnapshot({ b: draft, c: installed, d: installed }, now);
    const after = makeSnapshot(
      {
        a: draft,
        c: updated,
        d: { ...installed, updateAvailable: true, userRating: 4 },
      },
      new Date(0)
    );
    expect(compareSnapshots(before, after)).toEqual([
      { id: 'a', kind: 'added', after: after.mods[0] },
      { id: 'b', kind: 'removed', before: before.mods[0] },
      {
        id: 'c',
        kind: 'changed',
        before: before.mods[1],
        after: after.mods[1],
      },
      {
        id: 'd',
        kind: 'unchanged',
        before: before.mods[2],
        after: after.mods[2],
      },
    ]);
  });

  it('detects each field independently, including the two single logging modes', () => {
    const mod = (patch: Partial<typeof config>) => ({
      ...installed,
      config: { ...config, ...patch },
    });
    const before = makeSnapshot(
      { a: installed, b: installed, c: mod({ loggingEnabled: true }) },
      now
    );
    const after = makeSnapshot(
      {
        a: mod({ version: '1.1' }),
        b: mod({ disabled: true }),
        c: mod({ debugLoggingEnabled: true }),
      },
      now
    );
    expect(before.mods[2].logging).toBe('standard');
    expect(after.mods[2].logging).toBe('debug');
    expect(compareSnapshots(before, after).map((row) => row.kind)).toEqual([
      'changed',
      'changed',
      'changed',
    ]);
  });

  it('handles empty inventories and treats prototype names as ordinary IDs', () => {
    const empty = makeSnapshot({}, now);
    const snapshot = makeSnapshot({ ['__proto__']: draft }, now);
    expect(parseSnapshot(JSON.stringify(empty))).toEqual(empty);
    expect(compareSnapshots(empty, empty)).toEqual([]);
    expect(parseSnapshot(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(compareSnapshots(empty, snapshot)).toEqual([
      { id: '__proto__', kind: 'added', after: snapshot.mods[0] },
    ]);
  });
});

describe('snapshot import', () => {
  const valid = makeSnapshot({ a: installed }, now);
  const [entry] = valid.mods;

  it.each([
    null,
    [],
    { ...valid, format: 'windhawk-inventory/v2' },
    { ...valid, capturedAt: 'invalid date' },
    { ...valid, unknown: true },
    { ...valid, mods: {} },
    { ...valid, mods: [null] },
    { ...valid, mods: [entry, { ...entry, version: '3.0' }] },
    { ...valid, mods: [{ ...entry, config }] },
    { ...valid, mods: [{ ...entry, id: 5 }] },
    { ...valid, mods: [{ ...entry, version: 1 }] },
    { ...valid, mods: [{ ...entry, state: 'unknown' }] },
    { ...valid, mods: [{ ...entry, logging: true }] },
  ])('rejects invalid snapshot %#', (input) => {
    expect(parseSnapshot(JSON.stringify(input))).toBeNull();
  });

  it('rejects broken JSON and oversized input even when the excess is whitespace', () => {
    expect(parseSnapshot('{')).toBeNull();
    const oversized = JSON.stringify(valid) + ' '.repeat(MAX_SNAPSHOT_LENGTH);
    expect(parseSnapshot(oversized)).toBeNull();
  });
});

describe('local snapshot library', () => {
  const item = {
    name: 'Baseline',
    snapshot: makeSnapshot({ a: installed }, now),
  };
  const empty = { items: [], raw: null };

  afterEach(() => {
    jest.restoreAllMocks();
    localStorage.clear();
  });

  it('round-trips saved items and removes only the library on last deletion', () => {
    localStorage.setItem('theme', 'dark');
    expect(readLibrary()).toEqual(empty);
    const saved = writeLibrary(readLibrary(), [item]);
    expect(readLibrary()).toEqual(saved);
    expect(readLibrary().items).toEqual([item]);
    expect(writeLibrary(readLibrary(), [])).toEqual(empty);
    expect(readLibrary()).toEqual(empty);
    expect(localStorage.getItem('theme')).toBe('dark');
  });

  it('refuses stale writes and deletions after another view saves changes', () => {
    const initial = readLibrary();
    writeLibrary(initial, [item]);
    expect(writeLibrary(initial, [{ ...item, name: 'Other' }])).toBe('stale');
    expect(writeLibrary(initial, [])).toBe('stale');
    expect(readLibrary().items).toEqual([item]);
  });

  it('preserves corrupt data until explicitly cleared', () => {
    const key = 'windhawk.inventorySnapshots.v1';
    localStorage.setItem(key, '{');
    const corrupt = readLibrary();
    expect(corrupt.error).toBe('corrupt');
    expect(writeLibrary(corrupt, [item])).toBe('failed');
    expect(localStorage.getItem(key)).toBe('{');
    expect(writeLibrary(corrupt, [])).toEqual(empty);
    expect(readLibrary()).toEqual(empty);
  });

  it('rejects invalid labels and excess items without evicting saved data', () => {
    const full = Array.from({ length: MAX_SAVED }, (_, i) => ({
      ...item,
      name: String(i),
    }));
    writeLibrary(readLibrary(), full);
    const saved = readLibrary();
    expect(saved.items).toEqual(full);
    expect(writeLibrary(saved, [...full, item])).toBe('invalid');
    for (const name of [' ', 'BASELINE', 'x'.repeat(MAX_NAME_LENGTH + 1)]) {
      expect(writeLibrary(saved, [item, { ...item, name }])).toBe('invalid');
    }
    expect(readLibrary()).toEqual(saved);
  });

  it('recovers after blocked reads and failed writes', () => {
    const fail = () => {
      throw new Error('Storage unavailable');
    };
    jest.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(fail);
    const unavailable = readLibrary();
    expect(unavailable.error).toBe('unavailable');
    expect(writeLibrary(unavailable, [item])).toBe('failed');
    jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(fail);
    expect(writeLibrary(readLibrary(), [item])).toBe('failed');
    expect(readLibrary()).toEqual(empty);
    writeLibrary(readLibrary(), [item]);
    expect(readLibrary().items).toEqual([item]);
  });
});
