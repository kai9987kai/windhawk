import { ModConfig, ModMetadata } from '../webviewIPCMessages';

export type LocalModDetails = {
  metadata: ModMetadata | null;
  config: ModConfig | null;
  updateAvailable: boolean;
  userRating?: number;
};

export type LocalModsOverview = {
  totalInstalled: number;
  enabled: number;
  updates: number;
  needsAttention: number;
  localDrafts: number;
  needsCompile: number;
  loggingEnabled: number;
};

function hasLoggingEnabled(config: ModConfig | null) {
  return !!(config?.loggingEnabled || config?.debugLoggingEnabled);
}

export function getLocalModsOverview(
  installedMods: Record<string, LocalModDetails>
): LocalModsOverview {
  const values = Object.entries(installedMods);
  const updates = values.filter(([, mod]) => mod.updateAvailable).length;
  const needsCompile = values.filter(([, mod]) => !mod.config).length;
  const loggingEnabled = values.filter(([, mod]) => hasLoggingEnabled(mod.config)).length;

  return {
    totalInstalled: values.length,
    enabled: values.filter(([, mod]) => mod.config && !mod.config.disabled).length,
    updates,
    needsAttention: values.filter(([, mod]) =>
      mod.updateAvailable || !mod.config || hasLoggingEnabled(mod.config)
    ).length,
    localDrafts: values.filter(([modId]) => modId.startsWith('local@')).length,
    needsCompile,
    loggingEnabled,
  };
}

export function matchesLocalModFilters(
  modId: string,
  mod: LocalModDetails,
  filterOptions: ReadonlySet<string>
): boolean {
  if (filterOptions.has('enabled') && (!mod.config || mod.config.disabled)) {
    return false;
  }

  if (filterOptions.has('disabled') && mod.config && !mod.config.disabled) {
    return false;
  }

  if (filterOptions.has('update-available') && !mod.updateAvailable) {
    return false;
  }

  if (filterOptions.has('local-drafts') && !modId.startsWith('local@')) {
    return false;
  }

  if (filterOptions.has('needs-compile') && !!mod.config) {
    return false;
  }

  if (filterOptions.has('logging-enabled') && !hasLoggingEnabled(mod.config)) {
    return false;
  }

  return true;
}

export function toggleLocalModFilter(
  current: ReadonlySet<string>,
  key: string
): Set<string> {
  const next = new Set(current);
  if (key === 'enabled') {
    next.delete('disabled');
  } else if (key === 'disabled') {
    next.delete('enabled');
  }

  if (!next.delete(key)) {
    next.add(key);
  }
  return next;
}

export function filterAndSortLocalMods<T extends LocalModDetails>(
  installedMods: Record<string, T>,
  query: string,
  filters: ReadonlySet<string>
): [string, T][] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);

  return Object.entries(installedMods)
    .filter(([id, mod]) => {
      if (!matchesLocalModFilters(id, mod, filters)) {
        return false;
      }
      if (!words.length) {
        return true;
      }

      const { name, description, author } = mod.metadata ?? {};
      const fields = [id, name, description, author].map((field) =>
        field?.toLowerCase()
      );
      return words.every((word) => fields.some((field) => field?.includes(word)));
    })
    .sort(([idA, modA], [idB, modB]) => {
      const localA = idA.startsWith('local@');
      const localB = idB.startsWith('local@');
      if (localA !== localB) {
        return localA ? -1 : 1;
      }

      const titleA = (modA.metadata?.name || idA).toLowerCase();
      const titleB = (modB.metadata?.name || idB).toLowerCase();
      if (titleA !== titleB) {
        return titleA < titleB ? -1 : 1;
      }
      return idA < idB ? -1 : idA > idB ? 1 : 0;
    });
}
