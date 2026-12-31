const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { EnvironmentPlugin } = require('webpack');
const { NxAppWebpackPlugin } = require('@nx/webpack/app-plugin');
const { NxReactWebpackPlugin } = require('@nx/react/webpack-plugin');
const MonacoWebpackPlugin = require('monaco-editor-webpack-plugin');
const { version } = JSON.parse(
  readFileSync(join(__dirname, '../../package.json'), 'utf8'),
);

module.exports = (_env, argv) => {
  const production = argv.mode === 'production';

  return {
    output: {
      path: join(__dirname, '../../dist/apps/vscode-windhawk-ui'),
      clean: true,
    },
    devServer: {
      host: '127.0.0.1',
      port: 4200,
      hot: !production,
      historyApiFallback: true,
    },
    plugins: [
      new EnvironmentPlugin({ REACT_APP_VERSION: version }),
      new NxAppWebpackPlugin({
        target: 'web',
        compiler: 'babel',
        index: './src/index.html',
        main: './src/main.tsx',
        polyfills: './src/polyfills.ts',
        tsConfig: './tsconfig.app.json',
        assets: ['./src/favicon.ico', './src/locales'],
        fileReplacements: production
          ? [
              {
                replace: join(__dirname, 'src/environments/environment.ts'),
                with: join(__dirname, 'src/environments/environment.prod.ts'),
              },
            ]
          : [],
        optimization: production,
        outputHashing: production ? 'all' : 'none',
        sourceMap: !production,
        namedChunks: !production,
        extractLicenses: production,
        vendorChunk: !production,
      }),
      new NxReactWebpackPlugin(),
      new MonacoWebpackPlugin({ languages: ['yaml'] }),
    ],
  };
};
