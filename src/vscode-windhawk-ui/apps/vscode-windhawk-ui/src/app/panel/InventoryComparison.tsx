import { faCheckCircle, faSearch } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Button, Pagination } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import { InputWithContextMenu } from '../components/InputWithContextMenu';
import {
  compareSnapshots,
  InventoryChange,
  InventoryEntry,
  Snapshot,
} from './inventorySnapshots';

const Summary = styled.div`
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;

  @media (max-width: 540px) {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
`;

const tones = {
  added: '#65d6a2',
  removed: '#ff9698',
  changed: '#f5c476',
  unchanged: '#b0bfd0',
};

const Count = styled.button<{ $kind: InventoryChange['kind'] }>`
  color: inherit;
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid var(--app-surface-border, #454545);
  border-radius: 8px;
  text-align: start;
  cursor: pointer;
  padding: 9px 14px;
  overflow-wrap: anywhere;

  strong {
    display: block;
    font-size: 23px;
    line-height: 1.25;
    color: ${({ $kind }) => tones[$kind]};
  }

  &:hover,
  &[aria-pressed='true'] {
    background: rgba(67, 150, 236, 0.1);
    border-color: ${({ $kind }) => tones[$kind]};
  }

  &:focus-visible {
    outline: 2px solid var(--vscode-focusBorder, #68b9fc);
  }
`;

const Toolbar = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;

  .ant-input-affix-wrapper {
    flex: 1 1 175px;
    min-width: 0;
  }
`;

const Results = styled.table`
  width: 100%;
  table-layout: fixed;
  font-size: 13px;
  user-select: text;
  overflow-wrap: anywhere;

  th,
  td {
    padding: 10px 8px;
    vertical-align: top;
    text-align: start;
    border-bottom: 1px solid var(--app-surface-border, #444);
  }

  thead th {
    background: rgba(255, 255, 255, 0.055);
    font-weight: 500;
  }

  tbody th {
    font-weight: 400;
  }

  tbody span {
    display: block;
  }

  @media (max-width: 480px) {
    th,
    td {
      padding: 8px 4px;
    }
  }
`;

const Notice = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 18px 8px;
  color: #c7d4e2;
  text-align: center;
`;

const PAGE_SIZE = 10;
type Kind = InventoryChange['kind'];
const fields = ['version', 'state', 'logging'] as const;
type Field = (typeof fields)[number];
type Filter = Kind | Field | 'differences' | 'all';

function changedField(row: InventoryChange, field: Field) {
  return row.kind === 'changed' && row.before?.[field] !== row.after?.[field];
}

function matches(row: InventoryChange, filter: Filter) {
  switch (filter) {
    case 'all':
      return true;
    case 'differences':
      return row.kind !== 'unchanged';
    case 'version':
    case 'state':
    case 'logging':
      return changedField(row, filter);
    default:
      return row.kind === filter;
  }
}

export default function InventoryComparison({
  baseline,
  current,
  baselineName,
  targetName,
}: {
  baseline: Snapshot;
  current: Snapshot;
  baselineName?: string;
  targetName?: string;
}) {
  const { t } = useTranslation(undefined, { keyPrefix: 'home.snapshots' });
  const [filter, setFilter] = useState<Filter>('differences');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const rows = useMemo(
    () => compareSnapshots(baseline, current),
    [baseline, current],
  );
  const { counts, fieldCounts } = useMemo(() => {
    const counts = { added: 0, removed: 0, changed: 0, unchanged: 0 };
    const fieldCounts = { version: 0, state: 0, logging: 0 };
    for (const row of rows) {
      counts[row.kind]++;
      for (const field of fields) {
        if (changedField(row, field)) fieldCounts[field]++;
      }
    }
    return { counts, fieldCounts };
  }, [rows]);
  const differenceCount = rows.length - counts.unchanged;
  const term = query.trim().toLowerCase();
  const visible = rows.filter(
    (row) => matches(row, filter) && row.id.toLowerCase().includes(term),
  );
  const activePage = Math.min(
    page,
    Math.max(1, Math.ceil(visible.length / PAGE_SIZE)),
  );
  const start = (activePage - 1) * PAGE_SIZE;
  const kinds = {
    added: t('added', 'Added'),
    removed: t('removed', 'Removed'),
    changed: t('changed', 'Changed'),
    unchanged: t('unchanged', 'Unchanged'),
  };
  const fieldLabels = {
    version: t('versions', 'Versions'),
    state: t('states', 'Status'),
    logging: t('logging', 'Logging'),
  };
  const states = {
    enabled: t('enabled', 'Enabled'),
    disabled: t('disabled', 'Disabled'),
    uncompiled: t('uncompiled', 'Uncompiled'),
  };
  const modes = {
    off: t('off', 'Logging off'),
    standard: t('standard', 'Standard logging'),
    debug: t('debug', 'Debug logging'),
    both: t('both', 'Standard and debug logging'),
  };

  function show(next: Filter) {
    setFilter(next);
    setPage(1);
  }

  function details(entry?: InventoryEntry, other?: InventoryEntry) {
    if (!entry) return t('absent', 'Absent');
    return (
      <>
        {entry.version !== other?.version && (
          <span>
            {entry.version === null
              ? t('unknown', 'No version')
              : t('version', {
                  defaultValue: 'Version {{value}}',
                  value: entry.version,
                })}
          </span>
        )}
        {entry.state !== other?.state && <span>{states[entry.state]}</span>}
        {entry.logging !== other?.logging && (
          <span>{modes[entry.logging]}</span>
        )}
      </>
    );
  }

  const search = t('search', 'Find a mod ID');
  return (
    <>
      <Summary role="group" aria-label={t('filter', 'Filter by change')}>
        {(Object.keys(kinds) as Kind[]).map((kind) => (
          <Count
            key={kind}
            type="button"
            $kind={kind}
            aria-pressed={filter === kind}
            onClick={() => show(filter === kind ? 'differences' : kind)}
          >
            <strong>{counts[kind]}</strong> {kinds[kind]}
          </Count>
        ))}
      </Summary>
      {(counts.changed > 0 || fields.some((field) => field === filter)) && (
        <Toolbar role="group" aria-label={t('fields', 'Changed fields')}>
          <span>{t('fields', 'Changed fields')}</span>
          {fields.map((field) => (
            <Button
              key={field}
              size="small"
              aria-pressed={filter === field}
              disabled={!fieldCounts[field] && filter !== field}
              type={filter === field ? 'primary' : 'default'}
              onClick={() => show(filter === field ? 'differences' : field)}
            >
              {fieldLabels[field]} ({fieldCounts[field]})
            </Button>
          ))}
        </Toolbar>
      )}
      <Toolbar>
        <Button
          aria-pressed={filter === 'differences'}
          type={filter === 'differences' ? 'primary' : 'default'}
          onClick={() => show('differences')}
        >
          {t('differences', 'Changes')} ({differenceCount})
        </Button>
        <Button
          aria-pressed={filter === 'all'}
          type={filter === 'all' ? 'primary' : 'default'}
          onClick={() => show('all')}
        >
          {t('all', 'All')} ({rows.length})
        </Button>
        <InputWithContextMenu
          aria-label={search}
          placeholder={search}
          allowClear
          prefix={<FontAwesomeIcon icon={faSearch} />}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
        />
      </Toolbar>
      {visible.length === 0 ? (
        <Notice role="status">
          {!term && filter === 'differences' && !differenceCount ? (
            <>
              <FontAwesomeIcon icon={faCheckCircle} color={tones.added} />
              {t('match', 'All tracked fields match the snapshot.')}
            </>
          ) : (
            t('noResults', 'No mods match this view.')
          )}
        </Notice>
      ) : (
        <Results aria-label={t('comparison', 'Installed mod comparison')}>
          <thead>
            <tr>
              <th scope="col">{t('id', 'Mod ID')}</th>
              <th scope="col">
                <bdi>{baselineName ?? t('before', 'Snapshot')}</bdi>
              </th>
              <th scope="col">
                <bdi>{targetName ?? t('after', 'Current')}</bdi>
              </th>
            </tr>
          </thead>
          <tbody>
            {visible
              .slice(start, start + PAGE_SIZE)
              .map(({ id, kind, before, after }) => (
                <tr key={id}>
                  <th scope="row">
                    <bdi>{id}</bdi>
                    <span style={{ color: tones[kind] }}>{kinds[kind]}</span>
                  </th>
                  <td>
                    {details(before, kind === 'changed' ? after : undefined)}
                  </td>
                  <td>
                    {details(after, kind === 'changed' ? before : undefined)}
                  </td>
                </tr>
              ))}
          </tbody>
        </Results>
      )}
      <Pagination
        size="small"
        hideOnSinglePage
        showSizeChanger={false}
        showLessItems
        pageSize={PAGE_SIZE}
        total={visible.length}
        current={activePage}
        onChange={setPage}
      />
    </>
  );
}
