export const searchInstalled = () =>
  cy.get('input[aria-label="Search by name, ID, author or description"]');

export const openInventory = () => {
  cy.contains('button', 'Snapshots').click();
  cy.get('[role="dialog"]').should('contain.text', 'Inventory snapshots');
};
