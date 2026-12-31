import {
  filterAndSortLocalMods,
  getLocalModsOverview,
  matchesLocalModFilters,
  toggleLocalModFilter,
} from './localModsInsights';

describe('localModsInsights', () => {
  const installedMods = {
    'local@taskbar-draft': {
      metadata: { name: 'Taskbar Draft' },
      config: null,
      updateAvailable: false,
    },
    'explorer-fix': {
      metadata: { name: 'Explorer Fix' },
      config: {
        disabled: false,
        loggingEnabled: true,
        debugLoggingEnabled: false,
        include: [],
        exclude: [],
        includeCustom: [],
        excludeCustom: [],
        includeExcludeCustomOnly: false,
        patternsMatchCriticalSystemProcesses: false,
        architecture: [],
        version: '1.0.0',
      },
      updateAvailable: true,
    },
  };

  it('summarizes local drafts and logging-enabled mods', () => {
    expect(getLocalModsOverview(installedMods)).toMatchObject({
      totalInstalled: 2,
      updates: 1,
      needsCompile: 1,
      needsAttention: 2,
      localDrafts: 1,
      loggingEnabled: 1,
    });
  });

  it('matches extended local mod filters', () => {
    expect(
      matchesLocalModFilters(
        'local@taskbar-draft',
        installedMods['local@taskbar-draft'],
        new Set(['local-drafts', 'needs-compile'])
      )
    ).toBe(true);

    expect(
      matchesLocalModFilters(
        'explorer-fix',
        installedMods['explorer-fix'],
        new Set(['logging-enabled'])
      )
    ).toBe(true);
  });

  it('matches every word across ID, name, description and author', () => {
    const mod = {
      ...installedMods['explorer-fix'],
      metadata: {
        name: 'Better spacing',
        description: 'Adjusts folder icons',
        author: 'Terry Smith',
      },
    };
    const mods = { ...installedMods, 'shell-layout': mod };
    const results = filterAndSortLocalMods(
      mods,
      '  SMITH\tbetTER   layout\nicon ',
      new Set(['enabled', 'update-available'])
    );
    expect(results).toEqual([['shell-layout', mod]]);
    expect(filterAndSortLocalMods(mods, 'smith draft', new Set())).toEqual([]);
    expect(
      filterAndSortLocalMods(mods, 'smith', new Set(['disabled']))
    ).toEqual([]);
  });

  it('keeps uncompiled drafts searchable by ID when metadata is missing', () => {
    const draft = { ...installedMods['local@taskbar-draft'], metadata: null };
    const mods = { 'local@draft': draft };
    expect(
      filterAndSortLocalMods(
        mods,
        'DRAFT',
        new Set(['local-drafts', 'disabled', 'needs-compile'])
      )
    ).toEqual([['local@draft', draft]]);
    expect(filterAndSortLocalMods(mods, '', new Set(['enabled']))).toEqual([]);
    expect(filterAndSortLocalMods({}, '', new Set())).toEqual([]);
  });

  it('requires all selected categories and counts debug logging as logging', () => {
    const original = installedMods['explorer-fix'];
    const debug = {
      ...original,
      config: {
        ...original.config,
        disabled: true,
        loggingEnabled: false,
        debugLoggingEnabled: true,
      },
    };
    const mods = {
      ...installedMods,
      debug,
      current: { ...debug, updateAvailable: false },
    };
    const filters = new Set(['logging-enabled', 'disabled', 'update-available']);
    expect(filterAndSortLocalMods(mods, '', filters)).toEqual([
      ['debug', debug],
    ]);
  });

  it('puts local mods first and breaks case-insensitive title ties by ID', () => {
    const draft = installedMods['local@taskbar-draft'];
    const mods = {
      z: { ...draft, metadata: { name: 'Example' } },
      beta: { ...draft, metadata: null },
      a: { ...draft, metadata: { name: 'example' } },
      'local@z': { ...draft, metadata: { name: 'Zulu' } },
      'local@a': draft,
    };
    const order = Object.keys(mods);
    const results = filterAndSortLocalMods(mods, ' \t ', new Set());
    expect(results.map(([id]) => id)).toEqual([
      'local@a',
      'local@z',
      'beta',
      'a',
      'z',
    ]);
    expect(Object.keys(mods)).toEqual(order);
  });

  it('switches between enabled and disabled without discarding other categories', () => {
    const initial = new Set(['enabled', 'logging-enabled']);
    const disabled = toggleLocalModFilter(initial, 'disabled');
    expect(disabled).toEqual(new Set(['disabled', 'logging-enabled']));
    expect(initial).toEqual(new Set(['enabled', 'logging-enabled']));
    expect(toggleLocalModFilter(disabled, 'enabled')).toEqual(initial);
    expect(toggleLocalModFilter(disabled, 'disabled')).toEqual(
      new Set(['logging-enabled'])
    );
  });
});
