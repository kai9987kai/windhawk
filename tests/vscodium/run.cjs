// Executed by the real VSCodium extension host via --extensionTestsPath.
// Windhawk and clangd are the packaged built-ins, not module stubs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function eventually(label, condition, timeout = 30000) {
  const end = Date.now() + timeout;
  let last;
  do {
    try {
      const value = await condition();
      if (value) return value;
    } catch (e) {
      last = e;
    }
    await sleep(250);
  } while (Date.now() < end);
  throw new Error(
    `Timed out waiting for ${label}${last ? ': ' + last.message : ''}`,
  );
}

exports.run = async () => {
  const report = {
    app: vscode.env.appName,
    version: vscode.version,
    architecture: process.arch,
    electron: process.versions.electron,
    abi: process.versions.modules,
    checks: [],
  };
  const save = () =>
    fs.writeFileSync(
      process.env.WH_TEST_REPORT,
      JSON.stringify(report, null, 2),
    );
  const pass = (check) => {
    report.checks.push(check);
    save();
  };
  save();
  try {
    assert.match(report.app, /VSCodium/);
    assert.equal(report.architecture, process.env.WH_TEST_ARCH);
    assert.equal(report.abi, process.env.WH_TEST_ABI);
    assert.equal(report.electron, process.env.WH_TEST_ELECTRON);
    assert.equal(report.version, process.env.WH_TEST_API);
    const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
    assert.equal(
      root.toLowerCase(),
      process.env.WH_TEST_WORKSPACE.toLowerCase(),
    );
    const extension = vscode.extensions.getExtension('m417z.windhawk');
    assert.ok(extension, 'Packaged Windhawk extension not found');
    assert.equal(
      path.normalize(extension.extensionPath).toLowerCase(),
      path.join(vscode.env.appRoot, 'extensions', 'windhawk').toLowerCase(),
    );
    await extension.activate();
    const commands = await vscode.commands.getCommands(true);
    for (const command of ['windhawk.start', 'windhawk.compileMod']) {
      assert.ok(commands.includes(command), `Missing ${command}`);
    }
    pass('Built-in Windhawk activation and commands');

    const bundle = extension.extensionPath;
    const loaded = Object.keys(require.cache).map((file) =>
      path.normalize(file).toLowerCase(),
    );
    for (const file of [
      'dist/fs-ext/build/Release/fs_ext.node',
      `prebuilds/win32-${process.arch}/node.napi.node`,
    ]) {
      assert.ok(
        loaded.includes(path.join(bundle, file).toLowerCase()),
        `Not loaded: ${file}`,
      );
    }
    const lock = require(path.join(bundle, 'dist/fs-ext/fs-ext.js'));
    const fd = fs.openSync(path.join(root, 'file-lock-test.ini'), 'w+');
    try {
      for (const mode of ['ex', 'sh']) {
        lock.flockSync(fd, mode);
        lock.flockSync(fd, 'un');
      }
    } finally {
      fs.closeSync(fd);
    }
    pass('Registry module and exclusive/shared INI locks');

    const tabs = () =>
      vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    const panel = () =>
      tabs().find(
        (tab) =>
          tab.input instanceof vscode.TabInputWebview &&
          tab.input.viewType.endsWith('windhawk'),
      );
    await eventually('initial Windhawk webview', panel);
    await eventually(
      'saved minimal layout',
      () => {
        const settings = vscode.workspace.getConfiguration();
        return (
          settings.inspect('workbench.activityBar.location')?.workspaceValue ===
            'hidden' &&
          settings.inspect('workbench.editor.showTabs')?.workspaceValue ===
            'single' &&
          settings.inspect('workbench.statusBar.visible')?.workspaceValue ===
            false
        );
      },
      10000,
    );
    pass('Saved minimal workbench layout');
    await vscode.commands.executeCommand('windhawk.start', {
      title: 'Windhawk integration',
    });
    await eventually(
      'Windhawk tab refresh',
      () => panel()?.label === 'Windhawk integration',
    );
    assert.equal(
      tabs().filter(
        (tab) =>
          tab.input instanceof vscode.TabInputWebview &&
          tab.input.viewType.endsWith('windhawk'),
      ).length,
      1,
    );
    pass('Automatic Windhawk panel and single-tab refresh');

    const clangd = vscode.extensions.getExtension(
      'llvm-vs-code-extensions.vscode-clangd',
    );
    assert.ok(clangd, 'Bundled clangd extension not found');
    const file = path.join(root, 'completion.cpp');
    const prefix = 'int main() { Sample sample; sample.';
    fs.writeFileSync(
      file,
      'struct Sample { int fieldForEditorTest; };\n' + prefix + ' }\n',
    );
    const doc = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(doc);
    assert.equal(doc.languageId, 'cpp');
    await clangd.activate();
    await eventually(
      'clangd semantic completion',
      async () => {
        const list = await vscode.commands.executeCommand(
          'vscode.executeCompletionItemProvider',
          doc.uri,
          new vscode.Position(1, prefix.length),
          '.',
        );
        return list?.items.some(
          (item) =>
            (typeof item.label === 'string'
              ? item.label
              : item.label.label
            ).trim() === 'fieldForEditorTest' &&
            item.kind === vscode.CompletionItemKind.Field,
        );
      },
      45000,
    );
    pass('clangd C++ member completion');
    const python = await vscode.workspace.openTextDocument(
      path.join(bundle, 'files/mod_template_python.wh.py'),
    );
    assert.equal(python.languageId, 'python');
    assert.ok(python.getText().includes('python-automation'));
    pass('Python starter opens in the editor');

    // Use the editor worker itself, independent of the clangd language server.
    const words = path.join(root, 'completion.txt');
    fs.writeFileSync(words, 'WindhawkWorkerSentinel\nWindhawkWor');
    const text = await vscode.workspace.openTextDocument(words);
    assert.equal(text.languageId, 'plaintext');
    await vscode.window.showTextDocument(text);
    await eventually('editor word completion', async () => {
      const list = await vscode.commands.executeCommand(
        'vscode.executeCompletionItemProvider',
        text.uri,
        text.lineAt(1).range.end,
      );
      return list?.items.some(
        (item) =>
          (typeof item.label === 'string' ? item.label : item.label.label) ===
          'WindhawkWorkerSentinel',
      );
    });
    pass('Editor worker word completion');
    await vscode.commands.executeCommand('windhawk.start', {
      title: 'Windhawk',
    });
    await eventually('return to Windhawk', () => panel()?.isActive);
    pass('Return from editor to Windhawk');
    report.success = true;
  } catch (error) {
    report.error = String(error.stack || error);
    throw error;
  } finally {
    save();
  }
};
