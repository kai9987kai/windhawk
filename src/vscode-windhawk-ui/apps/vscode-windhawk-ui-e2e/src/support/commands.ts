// This command only saves the sample inventory inside the test browser.
// eslint-disable-next-line @typescript-eslint/no-namespace
declare namespace Cypress {
  interface Chainable {
    saveSnapshot(name: string): Chainable<void>;
  }
}

Cypress.Commands.add('saveSnapshot', (name: string) => {
  cy.contains('button', 'Save snapshot').click();
  cy.get('input[aria-label="Snapshot name"]').type(name);
  cy.contains('button', 'Save snapshot').click();
});
