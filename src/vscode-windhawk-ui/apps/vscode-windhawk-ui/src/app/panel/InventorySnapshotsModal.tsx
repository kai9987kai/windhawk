import {
  faClockRotateLeft,
  faCopy,
  faPlus,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Alert, Button, message, Modal } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import styled from 'styled-components';
import {
  InputWithContextMenu,
  SelectModal,
  TextAreaWithContextMenu,
} from '../components/InputWithContextMenu';
import { copyTextToClipboard } from '../utils';
import InventoryComparison from './InventoryComparison';
import {
  makeSnapshot,
  MAX_NAME_LENGTH,
  MAX_SAVED,
  MAX_SNAPSHOT_LENGTH,
  parseSnapshot,
  readLibrary,
  SavedSnapshot,
  Snapshot,
  writeLibrary,
} from './inventorySnapshots';
import type { LocalModDetails } from './localModsInsights';

const Body = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-wrap: anywhere;

  .ant-btn {
    white-space: normal;
    height: auto;
    max-width: 100%;
  }

  .ant-btn > svg {
    margin-inline-end: 6px;
  }
`;

const Row = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;

  .ant-select,
  .ant-input {
    flex: 1 1 200px;
    min-width: 0;
  }
`;

const Help = styled.div`
  color: #bbc5d0;
  font-size: 13px;
`;

const Panel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  background: linear-gradient(
    110deg,
    rgba(53, 139, 233, 0.13),
    rgba(53, 139, 233, 0.04)
  );
  border: 1px solid rgba(98, 175, 255, 0.28);
  border-radius: 10px;
`;

const Footer = styled(Row)`
  border-top: 1px solid var(--app-surface-border, #444);
  padding-top: 12px;
  margin-top: 2px;

  > :last-child {
    margin-inline-start: auto;
  }
`;

type Action = 'save' | 'paste' | 'remove' | 'reset';

type Props = {
  installedMods: Record<string, LocalModDetails>;
  onClose: () => void;
};

export default function InventorySnapshotsModal({
  installedMods,
  onClose,
}: Props) {
  const { t } = useTranslation(undefined, { keyPrefix: 'home.snapshots' });
  const [library, setLibrary] = useState(readLibrary);
  const [selected, setSelected] = useState(0);
  // A negative index always means the live inventory. Indexes only outlive a
  // render while the library is unchanged, and never go into local storage.
  const [target, setTarget] = useState(-1);
  const [temporary, setTemporary] = useState<Snapshot | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const current = useMemo(() => makeSnapshot(installedMods), [installedMods]);
  const saved = library.items[selected];
  const baseline = temporary || saved?.snapshot;
  const comparison = library.items[target];
  const targetOptions = library.items
    .map(({ name }, index) => ({ value: index, label: name }))
    .filter(({ value }) => temporary || value !== selected);
  const liveLabel = t('live', 'Current inventory');
  const targetLabel = t('target', 'Compare with');
  const full = library.items.length >= MAX_SAVED;
  const saveLabel = t('save', 'Save snapshot');
  const pasteLabel = t('paste', 'Compare JSON');
  const removeLabel = t('delete', 'Delete snapshot');
  const resetLabel = t('reset', 'Clear unreadable snapshots');

  function begin(next: Action | null) {
    setInput('');
    setError('');
    setAction(next);
  }

  function persist(items: SavedSnapshot[]) {
    const result = writeLibrary(library, items);
    if (result === 'stale') {
      setError(
        t(
          'stale',
          'Saved snapshots changed in another window. Close and reopen this dialog to refresh.',
        ),
      );
    } else if (result === 'failed') {
      setError(
        t(
          'failed',
          'Could not update local storage. Your saved snapshots have been left intact.',
        ),
      );
    } else if (result === 'invalid') {
      setError(
        t(
          'invalid',
          'Check the snapshot name and inventory size. This inventory may exceed the snapshot limits.',
        ),
      );
    } else {
      setLibrary(result);
      setSelected(0);
      setTarget(-1);
      setTemporary(null);
      begin(null);
    }
  }

  function save() {
    const name = input.trim();
    if (!name) return;
    if (
      library.items.some(
        (item) => item.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      setError(
        t(
          'duplicate',
          'Choose a different name. This snapshot already exists.',
        ),
      );
      return;
    }
    persist([
      { name, snapshot: makeSnapshot(installedMods) },
      ...library.items,
    ]);
  }

  function compare() {
    const snapshot = parseSnapshot(input);
    if (!snapshot) {
      setError(
        t(
          'badJson',
          'Paste a complete Windhawk inventory v1 snapshot with up to 5,000 mods and 1,048,576 characters.',
        ),
      );
      return;
    }
    setTarget(-1);
    setTemporary(snapshot);
    begin(null);
  }

  async function copyInventory(snapshot: Snapshot) {
    const text = JSON.stringify(snapshot);
    if (!parseSnapshot(text)) {
      message.error(
        t(
          'exportLimit',
          'This inventory is outside the supported snapshot limits.',
        ),
      );
      return;
    }
    try {
      await copyTextToClipboard(text);
      message.success(t('copied', 'Inventory copied as JSON.'));
    } catch {
      message.error(
        t('copyError', 'Could not copy the inventory to the clipboard.'),
      );
    }
  }

  return (
    <Modal
      open
      centered
      title={
        <>
          <FontAwesomeIcon icon={faClockRotateLeft} />{' '}
          {t('title', 'Inventory snapshots')}
        </>
      }
      width={760}
      footer={null}
      onCancel={onClose}
      bodyStyle={{ maxHeight: 'calc(100vh - 108px)', overflowY: 'auto' }}
    >
      <Body>
        <Help>
          {t('scope', {
            defaultValue:
              'Includes all {{total}} installed mods, even those hidden by filters. Snapshots record the date, IDs, versions, status and logging modes. Comparing leaves your mods untouched.',
            total: current.mods.length,
          })}
        </Help>
        {library.error === 'unavailable' && (
          <Alert
            showIcon
            type="warning"
            message={t(
              'unavailable',
              'Local storage is unavailable. You can still copy and compare JSON.',
            )}
          />
        )}
        {library.error === 'corrupt' && action !== 'reset' && (
          <Alert
            showIcon
            type="warning"
            message={t('corrupt', 'Saved snapshots could not be read.')}
            action={
              <Button size="small" danger onClick={() => begin('reset')}>
                {resetLabel}
              </Button>
            }
          />
        )}
        {action ? (
          <Panel>
            {action === 'save' && (
              <>
                <strong>
                  {t('saveTitle', 'Save the current inventory on this device')}
                </strong>
                <Row>
                  <InputWithContextMenu
                    autoFocus
                    maxLength={MAX_NAME_LENGTH}
                    aria-label={t('name', 'Snapshot name')}
                    placeholder={t('example', 'Before updating my taskbar')}
                    value={input}
                    onChange={(event) => {
                      setInput(event.target.value);
                      setError('');
                    }}
                    onPressEnter={save}
                  />
                  <Button
                    type="primary"
                    disabled={!input.trim()}
                    onClick={save}
                  >
                    {saveLabel}
                  </Button>
                </Row>
              </>
            )}
            {action === 'paste' && (
              <>
                <strong>
                  {t('temporary', 'Compare a snapshot without saving it')}
                </strong>
                <TextAreaWithContextMenu
                  autoFocus
                  rows={4}
                  spellCheck={false}
                  aria-label={t('json', 'Snapshot JSON')}
                  placeholder={t(
                    'pasteHint',
                    'Paste a Windhawk inventory snapshot',
                  )}
                  value={input}
                  onChange={(event) => {
                    if (event.target.value.length > MAX_SNAPSHOT_LENGTH) {
                      setInput('');
                      setError(
                        t(
                          'tooLong',
                          'This snapshot exceeds 1,048,576 characters.',
                        ),
                      );
                      return;
                    }
                    setInput(event.target.value);
                    setError('');
                  }}
                />
              </>
            )}
            {action === 'remove' && (
              <strong>
                {t('confirmDelete', {
                  defaultValue: 'Delete “{{name}}” from this device?',
                  name: saved.name,
                })}
              </strong>
            )}
            {action === 'reset' && (
              <strong>
                {t(
                  'confirmReset',
                  'Permanently clear all unreadable inventory snapshots from this device?',
                )}
              </strong>
            )}
            {error && <Alert type="error" showIcon message={error} />}
            <Row>
              {action === 'paste' && (
                <Button
                  type="primary"
                  disabled={!input.trim()}
                  onClick={compare}
                >
                  {t('compare', 'Compare')}
                </Button>
              )}
              {action === 'remove' && (
                <Button
                  danger
                  type="primary"
                  onClick={() =>
                    persist(
                      library.items.filter((_, index) => index !== selected),
                    )
                  }
                >
                  {removeLabel}
                </Button>
              )}
              {action === 'reset' && (
                <Button danger type="primary" onClick={() => persist([])}>
                  {resetLabel}
                </Button>
              )}
              <Button onClick={() => begin(null)}>
                {t('cancel', 'Cancel')}
              </Button>
            </Row>
          </Panel>
        ) : (
          <>
            {!baseline && !library.error && (
              <Panel>
                <strong>{t('start', 'Remember a working setup')}</strong>
                <Help>
                  {t('intro', {
                    defaultValue:
                      'Save up to {{limit}} named snapshots here. Come back after making changes to see what was added, removed or changed.',
                    limit: MAX_SAVED,
                  })}
                </Help>
                <Row>
                  <Button type="primary" onClick={() => begin('save')}>
                    <FontAwesomeIcon icon={faPlus} />
                    {saveLabel}
                  </Button>
                </Row>
              </Panel>
            )}
            {baseline && (
              <>
                <Row>
                  {temporary ? (
                    <>
                      <strong>
                        {t('pasted', 'Pasted snapshot · Temporary')}
                      </strong>
                      <Button
                        onClick={() => {
                          setTemporary(null);
                          setTarget(-1);
                        }}
                      >
                        {t('dismiss', 'End comparison')}
                      </Button>
                    </>
                  ) : (
                    <>
                      <SelectModal
                        value={selected}
                        aria-label={t('selected', 'Saved snapshot')}
                        onChange={(index) => {
                          setSelected(Number(index));
                          if (Number(index) === target) setTarget(-1);
                        }}
                        options={library.items.map(({ name }, index) => ({
                          value: index,
                          label: name,
                        }))}
                      />
                      {!full && (
                        <Button onClick={() => begin('save')}>
                          <FontAwesomeIcon icon={faPlus} />
                          {saveLabel}
                        </Button>
                      )}
                      <Button
                        danger
                        type="text"
                        onClick={() => begin('remove')}
                      >
                        {removeLabel}
                      </Button>
                    </>
                  )}
                </Row>
                <Help>
                  {t('date', {
                    defaultValue: 'Captured {{when}} · {{total}} mods',
                    when: new Date(baseline.capturedAt).toLocaleString(),
                    total: baseline.mods.length,
                  })}
                  {!temporary &&
                    full &&
                    ' · ' +
                      t('full', 'Delete a snapshot to make room for another.')}
                </Help>
                {targetOptions.length > 0 && (
                  <Row>
                    <span>{targetLabel}</span>
                    <SelectModal
                      aria-label={targetLabel}
                      value={target}
                      onChange={(index) => setTarget(Number(index))}
                      options={[
                        { value: -1, label: liveLabel },
                        ...targetOptions,
                      ]}
                    />
                    {comparison && !temporary && (
                      <Button
                        onClick={() => {
                          setSelected(target);
                          setTarget(selected);
                        }}
                      >
                        {t('swap', 'Swap snapshots')}
                      </Button>
                    )}
                    {comparison && (
                      <Button onClick={() => setTarget(-1)}>
                        {t('returnLive', 'Use current inventory')}
                      </Button>
                    )}
                  </Row>
                )}
                {comparison && (
                  <Help role="status">
                    <bdi>{comparison.name}</bdi> ·{' '}
                    {t('date', {
                      defaultValue: 'Captured {{when}} · {{total}} mods',
                      when: new Date(
                        comparison.snapshot.capturedAt,
                      ).toLocaleString(),
                      total: comparison.snapshot.mods.length,
                    })}
                  </Help>
                )}
                <InventoryComparison
                  key={`${temporary ? 'pasted' : selected}:${target}`}
                  baseline={baseline}
                  current={comparison?.snapshot ?? current}
                  baselineName={temporary ? undefined : saved?.name}
                  targetName={comparison?.name}
                />
              </>
            )}
          </>
        )}
        <Footer>
          <Button onClick={() => copyInventory(makeSnapshot(installedMods))}>
            <FontAwesomeIcon icon={faCopy} />
            {t('copy', 'Copy current JSON')}
          </Button>
          {saved && !temporary && !action && (
            <Button onClick={() => copyInventory(saved.snapshot)}>
              {t('copySaved', 'Copy saved JSON')}
            </Button>
          )}
          {!action && (
            <Button onClick={() => begin('paste')}>{pasteLabel}</Button>
          )}
          <Button onClick={onClose}>{t('close', 'Close')}</Button>
        </Footer>
      </Body>
    </Modal>
  );
}
