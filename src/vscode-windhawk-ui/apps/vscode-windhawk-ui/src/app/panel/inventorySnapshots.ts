import type { LocalModDetails } from './localModsInsights';

export type InventoryEntry = {
  id: string;
  version: string | null;
  state: 'enabled' | 'disabled' | 'uncompiled';
  logging: 'off' | 'standard' | 'debug' | 'both';
};

export type Snapshot = {
  format: 'windhawk-inventory/v1';
  capturedAt: string;
  mods: InventoryEntry[];
};

export type InventoryChange = {
  id: string;
  kind: 'added' | 'removed' | 'changed' | 'unchanged';
  before?: InventoryEntry;
  after?: InventoryEntry;
};

export function makeSnapshot(
  installed: Record<string, LocalModDetails>,
  now = new Date()
): Snapshot {
  return {
    format: 'windhawk-inventory/v1',
    capturedAt: now.toISOString(),
    mods: Object.keys(installed)
      .sort()
      .map((id) => {
        const { metadata, config } = installed[id];
        return {
          id,
          version: metadata?.version || config?.version || null,
          state: !config
            ? 'uncompiled'
            : config.disabled
              ? 'disabled'
              : 'enabled',
          logging: config?.debugLoggingEnabled
            ? config.loggingEnabled
              ? 'both'
              : 'debug'
            : config?.loggingEnabled
              ? 'standard'
              : 'off',
        };
      }),
  };
}

export function compareSnapshots(
  before: Snapshot,
  after: Snapshot
): InventoryChange[] {
  const previous = new Map(before.mods.map((mod) => [mod.id, mod]));
  const current = new Map(after.mods.map((mod) => [mod.id, mod]));
  const ids = new Set([...previous.keys(), ...current.keys()]);

  return [...ids].sort().map((id) => {
    const a = previous.get(id);
    const b = current.get(id);
    if (!a) return { id, kind: 'added', after: b };
    if (!b) return { id, kind: 'removed', before: a };
    const same =
      a.version === b.version && a.state === b.state && a.logging === b.logging;
    return { id, kind: same ? 'unchanged' : 'changed', before: a, after: b };
  });
}

export const MAX_SNAPSHOT_LENGTH = 1024 * 1024;
export const MAX_SAVED = 5;
export const MAX_NAME_LENGTH = 48;
const storageKey = 'windhawk.inventorySnapshots.v1';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.length <= limit &&
    !!value.trim() &&
    !/[\r\n\t]/.test(value)
  );
}

function isSnapshot(value: unknown): value is Snapshot {
  if (!isRecord(value) || Object.keys(value).length !== 3) return false;
  const { format, capturedAt, mods } = value;
  if (
    format !== 'windhawk-inventory/v1' ||
    typeof capturedAt !== 'string' ||
    !Number.isFinite(Date.parse(capturedAt)) ||
    new Date(capturedAt).toISOString() !== capturedAt ||
    !Array.isArray(mods) ||
    mods.length > 5000
  )
    return false;

  const ids = new Set<string>();
  return mods.every((mod: unknown) => {
    if (!isRecord(mod) || Object.keys(mod).length !== 4) return false;
    const { id, version, state, logging } = mod;
    if (!isText(id, 256) || ids.has(id)) return false;
    ids.add(id);
    return (
      (version === null || isText(version, 256)) &&
      (state === 'enabled' || state === 'disabled' || state === 'uncompiled') &&
      (logging === 'off' ||
        logging === 'standard' ||
        logging === 'debug' ||
        logging === 'both') &&
      (state !== 'uncompiled' || logging === 'off')
    );
  });
}

export function parseSnapshot(text: string): Snapshot | null {
  if (text.length > MAX_SNAPSHOT_LENGTH) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isSnapshot(value) ? value : null;
  } catch {
    return null;
  }
}

// Labels stay local, even when a snapshot is copied for comparison elsewhere.
export type SavedSnapshot = { name: string; snapshot: Snapshot };
export type SnapshotLibrary = {
  items: SavedSnapshot[];
  raw: string | null;
  error?: 'unavailable' | 'corrupt';
};

function validItems(value: unknown): value is SavedSnapshot[] {
  if (!Array.isArray(value) || value.length > MAX_SAVED) return false;
  const names = new Set<string>();
  return value.every((entry: unknown) => {
    if (!isRecord(entry) || Object.keys(entry).length !== 2) return false;
    const { name, snapshot } = entry;
    if (!isText(name, MAX_NAME_LENGTH) || names.has(name.toLowerCase()))
      return false;
    names.add(name.toLowerCase());
    return (
      isSnapshot(snapshot) &&
      JSON.stringify(snapshot).length <= MAX_SNAPSHOT_LENGTH
    );
  });
}

export function readLibrary(): SnapshotLibrary {
  let raw: string | null;
  try {
    raw = localStorage.getItem(storageKey);
  } catch {
    return { items: [], raw: null, error: 'unavailable' };
  }
  if (raw === null) return { items: [], raw };
  try {
    const items: unknown = JSON.parse(raw);
    if (validItems(items)) return { items, raw };
  } catch {
    // Keep damaged data intact until the user explicitly clears it.
  }
  return { items: [], raw, error: 'corrupt' };
}

export function writeLibrary(
  library: SnapshotLibrary,
  items: SavedSnapshot[]
): SnapshotLibrary | 'stale' | 'failed' | 'invalid' {
  if (library.error === 'unavailable' || (library.error && items.length))
    return 'failed';
  if (!validItems(items)) return 'invalid';
  try {
    // Avoid clobbering edits made in another webview since this dialog opened.
    if (localStorage.getItem(storageKey) !== library.raw) return 'stale';
    const raw = items.length ? JSON.stringify(items) : null;
    if (raw === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, raw);
    return { items, raw };
  } catch {
    return 'failed';
  }
}
