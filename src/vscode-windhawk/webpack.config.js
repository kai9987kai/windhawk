/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

//@ts-check

'use strict';

const path = require('path');
const CopyWebpackPlugin = require('copy-webpack-plugin');

/**@type {import('webpack').Configuration}*/
const config = {
    target: 'node', // vscode extensions run in a Node.js-context 📖 -> https://webpack.js.org/configuration/node/

    entry: './src/extension.ts', // the entry point of this extension, 📖 -> https://webpack.js.org/configuration/entry-context/
    output: { // the bundle is stored in the 'dist' folder (check package.json), 📖 -> https://webpack.js.org/configuration/output/
        path: path.resolve(__dirname, 'dist'),
        filename: 'extension.js',
        clean: true,
        // native-reg looks for ../prebuilds relative to the bundled script.
        allowOutside: [path.resolve(__dirname, 'prebuilds')],
        libraryTarget: "commonjs2",
        devtoolModuleFilenameTemplate: "../[resource-path]",
    },
    devtool: 'source-map',
    externals: {
        'fs-ext': 'commonjs ./fs-ext/fs-ext.js',
        vscode: "commonjs vscode" // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed, 📖 -> https://webpack.js.org/configuration/externals/
    },
    resolve: { // support reading TypeScript and JavaScript files, 📖 -> https://github.com/TypeStrong/ts-loader
        extensions: ['.ts', '.js'],
    },
    module: {
        rules: [{
            test: /\.ts$/,
            exclude: /node_modules/,
            use: [{
                loader: 'ts-loader',
                options: {
                    compilerOptions: {
                        "module": "es6" // override `tsconfig.json` so that TypeScript emits native JavaScript modules.
                    }
                }
            }]
        },
        {
            test: /\.node$/,
            loader: "node-loader",
        }]
    },
    plugins: [
        new CopyWebpackPlugin({
            patterns: [
                { from: 'node_modules/native-reg/prebuilds', to: '../prebuilds' },
                { from: 'node_modules/native-reg/LICENSE*', to: 'licenses/native-reg-[name][ext]', noErrorOnMissing: true },
                { from: 'node_modules/fs-ext/fs-ext.js', to: 'fs-ext/fs-ext.js' },
                { from: 'node_modules/fs-ext/LICENSE.txt', to: 'fs-ext/LICENSE.txt' },
                {
                    from: 'node_modules/fs-ext/build/Release/fs_ext.node',
                    to: 'fs-ext/build/Release/fs_ext.node',
                    noErrorOnMissing: true
                }
            ]
        })
    ]
};

module.exports = config;
