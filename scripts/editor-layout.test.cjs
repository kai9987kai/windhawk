const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = path.resolve(
  __dirname,
  '../src/vscode-windhawk/src/utils/editorWorkspaceUtils.ts',
);
const localRequire = createRequire(source);
const ts = localRequire('typescript');
const code = ts.transpileModule(fs.readFileSync(source, 'utf8'), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2019,
  },
}).outputText;

function workspace(defaults, commands = []) {
  const updates = {};
  const operations = [];
  const configuration = {
    inspect: (name) =>
      Object.hasOwn(defaults, name)
        ? { defaultValue: defaults[name] }
        : undefined,
    update: async (name, value) => {
      assert.ok(Object.hasOwn(defaults, name), 'Unregistered setting ' + name);
      updates[name] = value;
    },
  };
  const vscode = {
    workspace: {
      workspaceFolders: [{ uri: { fsPath: 'test' } }],
      getConfiguration: () => configuration,
    },
    commands: {
      getCommands: async () => commands,
      executeCommand: async (name) => operations.push(name),
    },
  };
  const api = {};
  vm.runInNewContext(code, {
    exports: api,
    require(name) {
      if (name === 'vscode') return vscode;
      if (name === '../config')
        return { default: { debug: { disableMinimalMode: false } } };
      return localRequire(name);
    },
  });
  return { editor: new api.default('extension'), updates, operations };
}

for (const modern of [false, true]) {
  test(`minimal mode and editing in ${modern ? 'modern' : 'legacy'} editors`, async () => {
    const activity = modern
      ? 'workbench.activityBar.location'
      : 'workbench.activityBar.visible';
    const tabs = 'workbench.editor.showTabs';
    const status = 'workbench.statusBar.visible';
    const auxiliary = modern ? ['workbench.action.closeAuxiliaryBar'] : [];
    const { editor, updates, operations } = workspace(
      {
        [activity]: modern ? 'default' : true,
        [tabs]: modern ? 'multiple' : true,
        [status]: true,
      },
      auxiliary,
    );
    await editor.toggleMinimalLayout(true);
    assert.equal(updates[activity], modern ? 'hidden' : false);
    assert.equal(updates[tabs], modern ? 'single' : false);
    assert.equal(updates[status], false);
    assert.deepEqual(operations, [
      ...auxiliary,
      'workbench.action.closeSidebar',
      'workbench.action.closePanel',
    ]);
    operations.length = 0;
    await editor.toggleMinimalLayout(false);
    assert.deepEqual(operations, []);
    assert.equal(updates[tabs], modern ? 'multiple' : true);
    assert.equal(updates[status], true);
  });
}

test('an unregistered activity bar or tab option leaves the other controls functional', async () => {
  const { editor, updates } = workspace({
    'workbench.statusBar.visible': true,
  });
  await editor.toggleMinimalLayout(true);
  assert.deepEqual(updates, { 'workbench.statusBar.visible': false });
});
