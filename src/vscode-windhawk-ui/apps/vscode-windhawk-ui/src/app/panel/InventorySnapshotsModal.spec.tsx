/** @jest-environment jsdom */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { message } from 'antd';
import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { copyTextToClipboard } from '../utils';
import InventorySnapshotsModal from './InventorySnapshotsModal';
import { makeSnapshot, parseSnapshot, readLibrary } from './inventorySnapshots';

jest.mock('../utils', () => ({ copyTextToClipboard: jest.fn() }));

const draft = {
  metadata: { version: '1.0' },
  config: null,
  updateAvailable: false,
};
const mods = { 'local@sample': draft, unchanged: draft };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const type = (name: string, value: string) =>
  fireEvent.change(screen.getByRole('textbox', { name }), {
    target: { value },
  });

beforeAll(async () => {
  await i18next
    .use(initReactI18next)
    .init({ lng: 'en', resources: { en: { translation: {} } } });
  // jsdom lacks the media queries and scrollbar measurements Ant Design uses.
  window.matchMedia = jest.fn().mockReturnValue({
    matches: false,
    addListener: jest.fn(),
    removeListener: jest.fn(),
  });
  const getStyle = window.getComputedStyle;
  jest
    .spyOn(window, 'getComputedStyle')
    .mockImplementation((element) => getStyle(element));
});

afterEach(() => {
  localStorage.clear();
  jest.clearAllMocks();
});

afterAll(() => {
  jest.restoreAllMocks();
});

it('keeps a named baseline across visits, updates live and confirms removal', () => {
  const view = render(
    <InventorySnapshotsModal installedMods={mods} onClose={jest.fn()} />
  );
  click('Save snapshot');
  type('Snapshot name', '  Stable  ');
  click('Save snapshot');
  expect(readLibrary().items[0].name).toBe('Stable');
  expect(screen.getByText(/All tracked fields match/)).toBeTruthy();
  view.rerender(
    <InventorySnapshotsModal installedMods={{}} onClose={jest.fn()} />
  );
  expect(button(/2 Removed/)).toBeTruthy();
  view.unmount();
  render(<InventorySnapshotsModal installedMods={mods} onClose={jest.fn()} />);
  click('Save snapshot');
  type('Snapshot name', 'stable');
  click('Save snapshot');
  expect(screen.getByText(/different name/)).toBeTruthy();
  click('Cancel');
  click('Delete snapshot');
  click('Cancel');
  expect(readLibrary().items).toHaveLength(1);
  click('Delete snapshot');
  click('Delete snapshot');
  expect(readLibrary().items).toHaveLength(0);
});

it('compares pasted data temporarily, filters changes and leaves storage untouched', () => {
  render(<InventorySnapshotsModal installedMods={mods} onClose={jest.fn()} />);
  click('Compare JSON');
  type('Snapshot JSON', '{');
  click('Compare');
  expect(screen.getByText(/complete Windhawk/)).toBeTruthy();
  const previous = makeSnapshot({
    'local@sample': { ...draft, metadata: { version: '0.9' } },
    unchanged: draft,
    removed: draft,
  });
  type('Snapshot JSON', JSON.stringify(previous));
  click('Compare');
  const table = within(screen.getByRole('table'));
  const changed = within(table.getByRole('row', { name: /local@sample/ }));
  expect(changed.getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
    'Version 0.9',
    'Version 1.0',
  ]);
  expect(table.queryByText('unchanged')).toBeNull();
  click(/1 Removed/);
  expect(table.queryByText('local@sample')).toBeNull();
  click(/All \(3\)/);
  type('Find a mod ID', 'UNCHANGED');
  expect(table.getByText('unchanged')).toBeTruthy();
  expect(table.queryByText('removed')).toBeNull();
  click('End comparison');
  expect(readLibrary().items).toHaveLength(0);
  expect(screen.queryByRole('table')).toBeNull();
});

it('copies the full current inventory even while viewing a pasted snapshot', () => {
  jest.spyOn(message, 'success').mockImplementation(jest.fn());
  render(<InventorySnapshotsModal installedMods={mods} onClose={jest.fn()} />);
  click('Compare JSON');
  type('Snapshot JSON', JSON.stringify(makeSnapshot({})));
  click('Compare');
  type('Find a mod ID', 'sample');
  click('Copy current JSON');
  const [json] = jest.mocked(copyTextToClipboard).mock.calls[0];
  expect(parseSnapshot(json)?.mods).toEqual(makeSnapshot(mods).mods);
  expect(readLibrary().items).toHaveLength(0);
});

it('exports the saved capture without its private name or subsequent changes', () => {
  jest.spyOn(message, 'success').mockImplementation(jest.fn());
  const view = render(
    <InventorySnapshotsModal installedMods={mods} onClose={jest.fn()} />
  );
  click('Save snapshot');
  type('Snapshot name', 'Private project name');
  click('Save snapshot');
  const original = readLibrary().items[0].snapshot;
  view.rerender(
    <InventorySnapshotsModal installedMods={{}} onClose={jest.fn()} />
  );
  click('Copy saved JSON');
  const [json] = jest.mocked(copyTextToClipboard).mock.calls[0];
  expect(JSON.parse(json)).toEqual(original);
});

it('paginates comparisons and searches beyond the current page', () => {
  const many = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => ['draft-' + (100 + i), draft])
  );
  render(<InventorySnapshotsModal installedMods={many} onClose={jest.fn()} />);
  click('Compare JSON');
  type('Snapshot JSON', JSON.stringify(makeSnapshot({})));
  click('Compare');
  const table = within(screen.getByRole('table'));
  expect(table.getAllByRole('rowheader')).toHaveLength(10);
  expect(table.queryByText('draft-111')).toBeNull();
  type('Find a mod ID', 'draft-111');
  expect(table.getAllByRole('rowheader')).toHaveLength(1);
  expect(table.getByText('draft-111')).toBeTruthy();
});
