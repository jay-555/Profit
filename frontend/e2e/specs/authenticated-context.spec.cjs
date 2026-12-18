const { test, expect } = require('@playwright/test');
const { installOwner } = require('../fixtures/owner.cjs');
test('owner restores outlet selection across reload',async ({context,page})=>{
  const fixture=await installOwner(context,{preselect:false});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Select an outlet'})).toBeVisible();
  expect(fixture.requests.some(r=>r.path.endsWith('/dashboard/summary'))).toBeFalsy();
  await page.getByRole('button',{name:'Main hall',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Operations Overview'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Live Tables',exact:true})).toBeVisible();
  const selector=page.getByLabel('Active outlet');
  await expect(selector).toHaveValue(fixture.outlets[0].id);
  await expect(selector).toBeEnabled();
  const peer=await context.newPage();
  await peer.goto('/pos');
  await expect(peer.getByLabel('Active outlet')).toHaveValue(fixture.outlets[0].id);
  await selector.selectOption(fixture.outlets[1].id);
  await expect(peer.getByLabel('Active outlet')).toHaveValue(fixture.outlets[1].id);
  await expect(selector).toHaveValue(fixture.outlets[1].id);
  await expect(selector).toBeEnabled();
  await page.reload();
  await expect(selector).toHaveValue(fixture.outlets[1].id);
  expect(fixture.requests.some(r=>r.path.endsWith('/outlet-context')&&r.headers['x-outlet-id']===fixture.outlets[1].id&&r.headers['x-tenant-id']===fixture.tenantId)).toBeTruthy();
});
test('multiple memberships require organization selection',async ({context,page})=>{
  await installOwner(context,{multiple:true});
  await page.goto('/');
  await expect(page).toHaveURL(/\/select-tenant$/);
  await page.getByRole('button',{name:/Fixture Restaurant/}).click();
  await expect(page.getByRole('heading',{name:'Operations Overview'})).toBeVisible();
});
test('viewer cannot navigate to order workspace',async ({context,page})=>{
  await installOwner(context,{role:'viewer'});
  await page.goto('/orders/session/50000000-0000-0000-0000-000000000002');
  await expect(page).toHaveURL(/\/unauthorized$/);
});
