import { openInventory, searchInstalled } from '../support/app.po';

describe('Installed mods in the sample webview', () => {
  beforeEach(() => {
    cy.visit('/');
    cy.contains('button', 'Use balanced defaults').click();
  });

  it('can clear an empty search and open a full inventory', () => {
    searchInstalled().type('no-such-windhawk-mod-321');
    cy.contains('button', 'Clear search and filters').click();
    searchInstalled().should('have.value', '');
    openInventory();
    cy.contains('button', 'Save snapshot').should('be.visible');
  });

  it('shows readable labels and a named workbench in Explore', () => {
    cy.contains('button', /^Explore$/).click();
    cy.contains('h1', 'Discover Windhawk mods').should('be.visible');
    cy.contains('button', 'Fresh updates')
      .invoke('text')
      .should('match', /\d+ mods?/i);
    cy.contains('button', 'Start mission').click();
    cy.contains(/.+ workbench/).should('exist');
    cy.get('body').should('not.contain.text', '{{mission}}');
    cy.get('body').should('not.contain.text', 'explore.missions.');
    cy.get('body').should('not.contain.text', 'explore.presets.');
  });

  it('preserves saved snapshots while comparing temporary JSON', () => {
    openInventory();
    cy.saveSnapshot('Before');
    cy.contains('All tracked fields match').should('be.visible');
    cy.contains('button', 'Compare JSON').click();
    cy.get('textarea[aria-label="Snapshot JSON"]').type(
      JSON.stringify({
        format: 'windhawk-inventory/v1',
        capturedAt: '2026-01-01T00:00:00.000Z',
        mods: [],
      }),
      { parseSpecialCharSequences: false },
    );
    cy.contains('button', /^Compare$/).click();
    cy.contains('button', /[1-9]\d* Added/).should('be.visible');
    cy.contains('button', 'End comparison').click();
    cy.contains('All tracked fields match').should('be.visible');
    cy.contains('button', 'Delete snapshot').click();
    cy.contains('button', 'Cancel').click();
    cy.contains('button', 'Copy saved JSON').should('be.visible');
  });
});
