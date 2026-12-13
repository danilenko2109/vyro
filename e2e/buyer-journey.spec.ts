import { expect, test } from '@playwright/test';
import { PASSWORD, PNG, RUN, TRACK, call, confirmEmail, login, sql, staff } from './support';

/**
 * A media buyer's whole path through the user app, with staff steps done through the API
 * (the Work Panel UI arrives in phase 8):
 * register → confirm email → fund → creative → campaign wizard → review → launch → tracking link →
 * clicks → network postback → conversion visible → support ticket and reply notification → withdrawal with step-up.
 */
test('media buyer journey', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // --- register in the UI
  const email = `e2e-buyer-${RUN}@example.com`;
  await page.goto('/register');
  await page.getByLabel('Name').fill('E2E Buyer');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByLabel(/I accept the terms/).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Check your email')).toBeVisible();
  await confirmEmail(email);

  // --- staff and catalog setup
  const admin = await staff('admin', 'E2E Admin', email);
  const fin1 = await staff('finance_manager', 'E2E Finance One', email);
  const fin2 = await staff('finance_manager', 'E2E Finance Two', email);
  await call('PUT', '/finance/settings/bank-instructions', admin.token, { beneficiary: 'VYRA Test Ltd', iban: 'GB33BUKB20201555555555', bic: 'BUKBGB22', bankName: 'Test Bank' });
  const adv = await call('POST', '/advertisers', admin.token, { name: `E2E Advertiser ${RUN}` });
  const offerName = `E2E loan lead ${RUN}`;
  const offer = await call('POST', '/offers', admin.token, {
    name: offerName, description: 'Qualified lead from a completed online application.', advertiserId: adv.id, payoutModel: 'CPL', payoutAmountMinor: '1500', currency: 'USD',
    conversionRequirements: 'Completed application.', termsAndConditions: 'No incentivised traffic.', destinationUrl: 'https://advertiser.example/landing?cid={click_id}&s1={sub1}',
    devices: ['desktop', 'mobile'], accessMode: 'PUBLIC', geos: [{ countryCode: 'DE' }],
  });
  await call('POST', `/offers/${offer.id}/activate`, admin.token);


  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL('**/app');

  // --- fund the wallet: buyer requests a deposit, two finance people confirm it
  const buyer = await login(email);
  const dep = await call('POST', '/deposits', buyer, { amountMinor: '100000', currency: 'USD', method: 'bank_transfer' });
  const appr = await call('POST', `/deposits/${dep.id}/confirm-manual`, fin1.token, { bankReference: `E2E-${RUN}` });
  await call('POST', `/approvals/${appr.id}/approve`, fin2.token, {});
  await page.goto('/app/finance');
  await expect(page.getByText('$1,000.00').first()).toBeVisible();

  // --- creative
  await page.goto('/app/creatives');
  await page.locator('input[type=file]').setInputFiles({ name: 'banner.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('Creative uploaded for review')).toBeVisible();
  const mine = await call<Array<{ id: string }>>('GET', '/creatives?status=PENDING_REVIEW', buyer);
  for (const c of mine) await call('POST', `/creatives/${c.id}/approve`, admin.token, {});

  // --- campaign wizard
  await page.goto('/app/offers');
  await page.getByText(offerName).first().click();
  await page.getByRole('button', { name: 'Create campaign' }).click();
  await page.getByLabel('Campaign name').fill(`E2E campaign ${RUN}`);
  await page.getByLabel('Traffic source').selectOption({ label: 'Native Advertising' });
  await page.getByRole('button', { name: 'Create draft' }).click();
  await page.waitForURL('**/setup**');
  const next = () => page.getByRole('button', { name: 'Save and continue' }).click();
  await next(); await page.waitForURL('**step=targeting');
  await page.getByPlaceholder('Filter countries').fill('Germany');
  await page.getByLabel(/Germany/).check();
  await page.getByLabel('Mobile').check();
  await next(); await page.waitForURL('**step=schedule');
  await page.getByLabel('Start (UTC)').fill(new Date(Date.now() + 3600_000).toISOString().slice(0, 16));
  await next(); await page.waitForURL('**step=creatives');
  await page.locator('input[type=checkbox]').first().check();
  await next(); await page.waitForURL('**step=tracking');
  await next(); await page.waitForURL('**step=budget');
  await page.getByLabel(/Total budget/).fill('300');
  await next(); await page.waitForURL('**step=review');
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await page.waitForURL(/\/app\/campaigns\/cmp_[^/]+$/);
  const campaignId = page.url().split('/').pop()!;
  await expect(page.getByText('Pending review').first()).toBeVisible();

  // --- staff approves; the buyer is notified and launches
  await call('POST', `/campaigns/${campaignId}/transitions`, admin.token, { action: 'approve' });
  await page.reload();
  await expect(page.getByRole('button', { name: /Notifications, \d+ unread/ })).toBeVisible();
  await page.getByRole('button', { name: 'Launch now' }).click();
  await page.locator('[role=alertdialog]').getByRole('button', { name: 'Launch now' }).click();
  await expect(page.getByText('Launch now: done')).toBeVisible();

  // --- tracking link, clicks and a network postback
  await page.getByRole('tab', { name: 'Tracking links' }).click();
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.getByText('Tracking link created')).toBeVisible();
  const url = (await page.locator('code').first().textContent())!;
  const token = url.split('/t/')[1]!;
  let clickId = '';
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${TRACK}/t/${token}?sub1=e2e`, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1' } });
    expect(r.status).toBe(302);
    clickId = new URL(r.headers.get('location')!).searchParams.get('cid')!;
  }
  await expect.poll(async () => (await sql('select 1 from clicks where id = $1', [clickId])).length, { timeout: 15_000 }).toBe(1);
  const integ = await call('POST', '/integrations/postback', admin.token, { name: `E2E network ${RUN}` });
  const key = (integ.postbackUrl as string).split('/postback/')[1]!.split('?')[0];
  const pb = await fetch(`${TRACK}/postback/${key}?click_id=${clickId}&txid=E2E-${RUN}&event=lead&status=approved&payout=15&currency=USD`);
  expect(pb.status).toBe(200);
  await expect.poll(async () => (await sql(`select status from conversions where "clickId" = $1`, [clickId]))[0]?.status, { timeout: 15_000 }).toBe('APPROVED');
  await page.goto('/app/conversions');
  await expect(page.getByText('$15.00').first()).toBeVisible();

  // --- support ticket, staff reply, notification
  await page.goto('/app/support');
  await page.getByRole('button', { name: 'New ticket' }).first().click();
  await page.getByLabel('Subject').fill('Question about payouts');
  await page.getByLabel('Topic').selectOption('finance');
  await page.getByLabel('Message').fill('When are approved earnings available to withdraw?');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.waitForURL('**/app/support/tkt_*');
  const ticketId = page.url().split('/').pop()!;
  await call('POST', `/support/tickets/${ticketId}/messages`, admin.token, { body: 'After the hold period, usually 7 days.' });
  await call('POST', `/support/tickets/${ticketId}/messages`, admin.token, { body: 'Internal: checked payout schedule', internal: true });
  await page.reload();
  await expect(page.getByText('After the hold period, usually 7 days.')).toBeVisible();
  await expect(page.getByText('Internal: checked payout schedule')).toHaveCount(0);
  await page.getByRole('button', { name: /Notifications, \d+ unread/ }).click();
  await expect(page.getByRole('button', { name: /Support replied/ }).first()).toBeVisible();
  await page.keyboard.press('Escape');

  // --- withdrawal with step-up (the session is aged so a fresh confirmation is required)
  await sql(`update user_sessions set "mfaVerifiedAt" = now() - interval '1 hour' where "userId" = (select id from users where email = $1)`, [email]);
  await page.goto('/app/finance');
  await page.getByRole('button', { name: 'Withdraw' }).click();
  await page.getByLabel(/Amount/).fill('100');
  await page.getByLabel('Account holder').fill('E2E Buyer');
  await page.getByLabel('IBAN').fill('DE89370400440532013000');
  await page.getByRole('button', { name: 'Request withdrawal' }).click();
  await expect(page.getByText("Confirm it's you")).toBeVisible();
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText('Withdrawal requested')).toBeVisible();

  expect(errors).toEqual([]);
});
