// Review against ramensoftware/windhawk v1.7.3 before changing this fingerprint.
// See SECURITY.md for the exact baseline, exceptions and verification procedure.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const nativeRoots = [
  'src/windhawk',
  'shared',
  'src/vscode-windhawk/files/DbgViewMini.exe',
];
const expected =
  '3615ff9bcc9d43ac87d809d883427103362bf85b06c40c810732460bb8c7884c';
const index = git('ls-files', '--stage', '-z', '--', ...nativeRoots);
const fingerprint = createHash('sha256').update(index).digest('hex');
if (fingerprint !== expected) {
  throw new Error(
    'Native inputs changed. Review the upstream diff and third-party files before updating the fingerprint.',
  );
}
git('diff', '--quiet', '--', ...nativeRoots);
// The index alone cannot see a local header or an MSBuild override. Include
// ignored files in this check while allowing the normal compiler outputs.
const extra = git('ls-files', '--others', '-z', '--', 'src/windhawk', 'shared')
  .split('\0')
  .find((name) =>
    /\.(c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl|asm|rc|def|props|targets|vcxproj|vcxproj\.user)$/i.test(
      name,
    ),
  );
if (extra) throw new Error(`Unexpected native build input: ${extra}`);

const tracked = git('ls-files', '-z').split('\0').filter(Boolean);
for (const file of tracked) {
  if (file === nativeRoots[2] || file.startsWith('src/windhawk/')) continue;
  if (
    /\.(exe|dll|sys|obj|lib|exp|pch|pdb|node|pyc|msi|nupkg|zip)$/i.test(file)
  ) {
    throw new Error(`Unexpected tracked build output: ${file}`);
  }
  if (
    file.startsWith('src/vscode-windhawk/files/') &&
    /\.wh\.(cpp|py)$/i.test(file) &&
    !/\/mod_template(?:_[a-z_]+)?\.wh\.(cpp|py)$/.test(file)
  ) {
    throw new Error(`Unexpected bundled mod: ${file}`);
  }
}
console.log(
  `Verified ${index.split('\0').length - 1} reviewed native inputs and the tracked artifact policy.`,
);
