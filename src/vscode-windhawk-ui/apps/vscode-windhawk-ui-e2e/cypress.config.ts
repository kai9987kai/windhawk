import { defineConfig } from 'cypress';
import { nxE2EPreset } from '@nx/cypress/plugins/cypress-preset';

const production = process.env['WINDHAWK_E2E_PRODUCTION'] === 'true';

export default defineConfig({
  chromeWebSecurity: true,
  e2e: {
    ...nxE2EPreset(__dirname, {
      webServerCommands: {
        default:
          'nx run vscode-windhawk-ui:serve:' +
          (production ? 'production' : 'e2e'),
      },
      webServerConfig: { timeout: 180000, reuseExistingServer: false },
    }),
    baseUrl: production ? 'http://127.0.0.1:4200' : 'http://127.0.0.1:4201',
  },
});
