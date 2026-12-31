const nx = require('@nx/eslint-plugin');
const cypress = require('eslint-plugin-cypress');

module.exports = [
  { ignores: ['**/dist/**', '**/.nx/**', '**/coverage/**', 'tmp/**'] },
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  ...nx.configs['flat/react'],
  {
    files: ['apps/**/*.{ts,tsx,js,jsx,cjs}'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          allow: [],
          depConstraints: [{ sourceTag: '*', onlyDependOnLibsWithTags: ['*'] }],
        },
      ],
    },
  },
  {
    ...cypress.configs.recommended,
    files: ['apps/vscode-windhawk-ui-e2e/**/*.{js,ts}'],
  },
];
