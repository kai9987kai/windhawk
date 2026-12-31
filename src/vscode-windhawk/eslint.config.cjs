const { defineConfig } = require('eslint/config');
const js = require('@eslint/js');
const typescript = require('@typescript-eslint/eslint-plugin');

module.exports = defineConfig([
  { ignores: ['dist/**', 'out/**', 'webview/**', 'prebuilds/**'] },
  {
    files: ['**/*.ts', '**/*.tsx'],
    extends: [js.configs.recommended, ...typescript.configs['flat/recommended']],
    rules: {
      semi: ['error', 'always'],
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
]);
