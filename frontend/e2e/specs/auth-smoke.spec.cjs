const { test, expect } = require('@playwright/test');
test.beforeEach(async ({ context }) => {
  // Never contact hosted auth or APIs from this suite.
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === 'http://127.0.0.1:4200' && !url.pathname.startsWith('/api/')
      ? route.continue() : route.abort();
  });
});
test('anonymous protected routes redirect to login', async ({ page }) => {
  for (const path of ['/live-tables', '/orders/session/50000000-0000-0000-0000-000000000002']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible();
  }
});
test('login form requires valid email and password', async ({ page }) => {
  const sent = [];
  page.on('request', request => { if (request.method() === 'POST') sent.push(request.url()); });
  await page.goto('/login');
  const submit = page.getByRole('button', { name: 'Sign In to Workspace' });
  const alert = page.getByRole('alert');
  await submit.click();
  await expect(alert).toHaveText('Enter your work email.');
  await page.getByLabel('Work Email').fill('invalid');
  await page.getByLabel('Password', { exact: true }).fill('fixture-password');
  await submit.click();
  await expect(alert).toHaveText('Check your email address.');
  await page.getByLabel('Work Email').fill('fixture@example.invalid');
  await page.getByLabel('Password', { exact: true }).fill('');
  await submit.click();
  await expect(alert).toHaveText('Enter your password.');
  expect(sent).toEqual([]);
  await page.getByLabel('Password', { exact: true }).fill('fixture-password');
  await submit.click();
  await expect.poll(() => sent.length).toBeGreaterThan(0);
});
