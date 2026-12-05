/**
 * Two ways a real deployment shows up half-broken: one panel's own AWS
 * call failed (safe_section()'s {"error": ...} shape) while its siblings
 * render normally, and a signed-out visitor with public_reliability on
 * seeing public panels with the signin gate sitting below them rather than
 * replacing the page.
 */
import type {
  Backups,
  Deployment,
  HostMetrics,
  Storage,
} from '../../src/generated/status-payload.d.ts';
import seriesDegraded from '../fixtures/series/status-series-degraded.json' with { type: 'json' };
import { degradedPayload, payloadFor } from '../support/payload.ts';
import { ALL_TOGGLES_ON } from '../support/shell.ts';
import { expect, test } from './fixtures.ts';

test('a degraded panel shows its own error note without taking its siblings down', async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      dataOverride: {
        status: 200,
        body: degradedPayload(['backups'], 'ThrottlingException: Rate exceeded'),
      },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  const backupsCard = page.locator('.card', { hasText: 'Backups' });
  await expect(backupsCard.locator('.err')).toHaveText('ThrottlingException: Rate exceeded');
  await expect(backupsCard.locator('.subgrid')).toHaveCount(0);

  // Siblings from every other section render normally.
  await expect(
    page
      .locator('.card', { has: page.locator('h3', { hasText: /^Reliability$/ }) })
      .locator('.stat-row'),
  ).toHaveCount(1);
  await expect(page.locator('.card', { hasText: 'Host' }).locator('.subgrid')).toHaveCount(1);
  await expect(page.locator('.card', { hasText: 'Storage' }).locator('.subgrid')).toHaveCount(1);
  await expect(page.locator('#gate')).toBeHidden();
});

test('a timed-out panel offers Retry, which refetches and renders the panel', async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      firstDataOverride: { status: 200, body: degradedPayload(['incidents'], 'timed out') },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  const card = page.locator('.card', { has: page.locator('h3', { hasText: /^Incidents$/ }) });
  await expect(card.locator('.err')).toContainText("Didn't load in time.");
  await card.getByRole('button', { name: 'Retry' }).click();

  await expect(card.locator('.err')).toHaveCount(0);
  await expect(card.locator('.stat-row').first()).toBeVisible();
});

test('a failed Retry keeps the panels on screen', async ({ page, startStatus }) => {
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      firstDataOverride: { status: 200, body: degradedPayload(['incidents'], 'timed out') },
      dataOverride: { status: 500, body: { error: 'boom' } },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  const card = page.locator('.card', { has: page.locator('h3', { hasText: /^Incidents$/ }) });
  await card.getByRole('button', { name: 'Retry' }).click();

  await expect(page.locator('#gate')).toBeHidden();
  await expect(card.locator('.err')).toContainText("Didn't load in time.");
  await expect(
    page.locator('.card', { has: page.locator('h3', { hasText: /^Reliability$/ }) }),
  ).toBeVisible();
});

test('an unavailable panel says so in a sentence and offers Retry', async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      firstDataOverride: { status: 200, body: degradedPayload(['incidents'], 'unavailable') },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  const card = page.locator('.card', { has: page.locator('h3', { hasText: /^Incidents$/ }) });
  await expect(card.locator('.err')).toHaveText("Couldn't load. Retry");
  await card.getByRole('button', { name: 'Retry' }).click();
  await expect(card.locator('.err')).toHaveCount(0);
});

test('an unavailable backup vault and machine image get the same sentence', async ({
  page,
  startStatus,
}) => {
  const body = payloadFor(ALL_TOGGLES_ON);
  const backups = body.backups as Backups;
  delete backups.local;
  backups.vault_error = 'unavailable';
  body.image = { error: 'unavailable' };
  const baseURL = await startStatus({
    server: { toggles: ALL_TOGGLES_ON, dataOverride: { status: 200, body } },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  for (const [title, text] of [
    ['Backups', "Local vault: Couldn't load. Retry"],
    ['Deployment', "Couldn't load. Retry"],
  ] as const) {
    const card = page.locator('.card', { has: page.locator('h3', { hasText: title }) });
    await expect(card.locator('.err')).toHaveText(text);
  }
});

// Reliability redraws its whole card when it recovers; Incidents keeps its own.
for (const [panel, title] of [
  ['incidents', 'Incidents'],
  ['reliability', 'Reliability'],
] as const) {
  test(`a ${title} Retry that removes its button focuses that card's heading`, async ({
    page,
    startStatus,
  }) => {
    const baseURL = await startStatus({
      server: {
        toggles: ALL_TOGGLES_ON,
        firstDataOverride: { status: 200, body: degradedPayload([panel], 'timed out') },
      },
      tokens: { access: 'e2e-access-token' },
    });
    await page.goto(`${baseURL}/status`);

    const card = page.locator('.card', { has: page.locator('h3', { hasText: title }) });
    await card.getByRole('button', { name: 'Retry' }).click();

    await expect(card.locator('.err')).toHaveCount(0);
    await expect(card.locator('h3')).toBeFocused();
  });
}

test("a series Retry that removes its button focuses that card's heading", async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      seriesOverride: { status: 200, body: seriesDegraded },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  const card = page.locator('.card', { has: page.locator('h3', { hasText: /^Host$/ }) });
  await card.getByRole('button', { name: 'Earlier window' }).click();
  await card.getByRole('button', { name: 'Retry' }).click();

  await expect(card.locator('h3')).toBeFocused();
});

test('a first load ends with the page heading focused', async ({ page, startStatus }) => {
  const baseURL = await startStatus({
    server: { toggles: ALL_TOGGLES_ON },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  await expect(page.locator('#title')).toBeFocused();
});

test('the error gate offers Retry, which renders the panels and focuses the heading', async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      firstDataOverride: { status: 500, body: { error: 'boom' } },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  const gate = page.getByRole('status').and(page.locator('#gate'));
  await expect(gate.locator('h2')).toHaveText("Couldn't load status");
  await gate.getByRole('button', { name: 'Retry' }).click();

  await expect(page.locator('#panels .card').first()).toBeVisible();
  await expect(page.locator('#gate')).toBeHidden();
  await expect(page.locator('#gate')).toBeEmpty();
  await expect(page.locator('#title')).toBeFocused();
});

test('a Retry that answers 403 moves focus off the removed button to the heading', async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({
    server: {
      toggles: { ...ALL_TOGGLES_ON, public_reliability: false },
      firstDataOverride: { status: 500, body: { error: 'boom' } },
      dataOverride: { status: 403, body: { error: 'forbidden' } },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);
  await expect(page.locator('#title')).toBeFocused();

  await page.locator('#gate').getByRole('button', { name: 'Retry' }).click();

  await expect(page.locator('#gate h2')).toHaveText('Insufficient permissions');
  await expect(page.locator('#title')).toBeFocused();
});

test('a non-timeout panel error has no Retry', async ({ page, startStatus }) => {
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      dataOverride: { status: 200, body: degradedPayload(['backups']) },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  const card = page.locator('.card', { hasText: 'Backups' });
  await expect(card.locator('.err')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});

test('signed out with public_reliability on: public panels render with the signin gate below them', async ({
  page,
  startStatus,
}) => {
  const baseURL = await startStatus({ server: { toggles: ALL_TOGGLES_ON } });
  await page.goto(`${baseURL}/status`);

  await expect(page.locator('.card > h3')).toHaveText(['Reliability', 'Incidents', 'Changes']);
  const gate = page.locator('#gate');
  await expect(gate).toBeVisible();
  await expect(gate.locator('h2')).toHaveText('Please sign in');

  // The gate sits after the panels in document order, not covering them --
  // showGate()'s keepPanels path (see tryPublic()).
  const panelsBox = await page.locator('#panels').boundingBox();
  const gateBox = await gate.boundingBox();
  expect(panelsBox).not.toBeNull();
  expect(gateBox).not.toBeNull();
  if (panelsBox && gateBox)
    expect(gateBox.y).toBeGreaterThanOrEqual(panelsBox.y + panelsBox.height - 1);
});

/** Every failure that can share a card with another, all at once. */
function everyPartialFailure() {
  const body = payloadFor(ALL_TOGGLES_ON);
  const backups = body.backups as Backups;
  delete backups.local;
  delete backups.latest_backup;
  delete backups.latest_copy;
  delete backups.failed_jobs_7d;
  backups.vault_error = 'unavailable';
  backups.destination_error = 'unavailable';
  backups.backup_jobs_error = 'unavailable';
  backups.copy_jobs_error = 'unavailable';
  backups.failed_jobs_error = 'unavailable';
  const metrics = body.host_metrics as HostMetrics;
  delete metrics.cpu_percent;
  delete metrics.mem_used_percent;
  delete metrics.disk_total_bytes_data;
  delete metrics.disk_used_bytes_root;
  metrics.cpu_percent_error = 'unavailable';
  metrics.mem_used_percent_error = 'unavailable';
  metrics.disk_total_bytes_data_error = 'unavailable';
  metrics.disk_used_bytes_root_error = 'unavailable';
  const storage = body.storage as Storage;
  delete storage.volumes;
  storage.volume_error = 'unavailable';
  const deployment = body.deployment as Deployment;
  delete deployment.ecr_latest_image;
  deployment.ecr_error = 'unavailable';
  body.image = { error: 'unavailable' };
  return body;
}

const sentences = (...labels: string[]) => labels.map((label) => `${label}Couldn't load. Retry`);

test('each of several failures in one card says what is missing', async ({ page, startStatus }) => {
  const baseURL = await startStatus({
    server: { toggles: ALL_TOGGLES_ON, dataOverride: { status: 200, body: everyPartialFailure() } },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  for (const [title, texts] of [
    [
      'Backups',
      sentences(
        'Local vault: ',
        'Off-site vault: ',
        'Last backup: ',
        'Last copy: ',
        'Failure count: ',
      ),
    ],
    ['Host', sentences('CPU: ', 'Memory: ')],
    ['Storage', sentences('Volumes: ', 'Data disk capacity: ', 'Root disk usage: ')],
    ['Deployment', sentences('', 'Container image: ')],
  ] as const) {
    const card = page.locator('.card', { has: page.locator('h3', { hasText: title }) });
    await expect.soft(card.locator('.err'), title).toHaveText([...texts]);
  }
});

test('several panned-window failures in one card say what is missing', async ({
  page,
  startStatus,
}) => {
  const data = {
    cpu_percent_error: 'unavailable',
    mem_used_percent_error: 'unavailable',
    disk_total_bytes_data_error: 'unavailable',
    disk_used_bytes_root_error: 'unavailable',
  };
  const baseURL = await startStatus({
    server: {
      toggles: ALL_TOGGLES_ON,
      seriesOverride: {
        status: 200,
        body: { panel: 'host_metrics', range: '30d', end: '2026-06-08T12:00:00Z', data },
      },
    },
    tokens: { access: 'e2e-access-token' },
  });
  await page.goto(`${baseURL}/status`);

  for (const [title, texts] of [
    ['Host', sentences('CPU: ', 'Memory: ')],
    ['Storage', sentences('Data disk capacity: ', 'Root disk usage: ')],
  ] as const) {
    const card = page.locator('.card', { has: page.locator('h3', { hasText: title }) });
    await card.getByRole('button', { name: 'Earlier window' }).click();
    await expect.soft(card.locator('.err'), title).toHaveText([...texts]);
  }
});

for (const [name, count, shown] of [
  ['zero', 0, 'None'],
  ['unread', undefined, '—'],
] as const) {
  test(`a ${name} backup failure count reads ${shown}`, async ({ page, startStatus }) => {
    const body = payloadFor(ALL_TOGGLES_ON);
    const backups = body.backups as Backups;
    backups.failed_jobs_7d = count;
    if (count === undefined) backups.failed_jobs_error = 'unavailable';
    const baseURL = await startStatus({
      server: { toggles: ALL_TOGGLES_ON, dataOverride: { status: 200, body } },
      tokens: { access: 'e2e-access-token' },
    });
    await page.goto(`${baseURL}/status`);

    const card = page.locator('.card', { has: page.locator('h3', { hasText: 'Backups' }) });
    await expect(card.locator('dt:text-is("Failures (7d)") + dd')).toHaveText(shown);
  });
}
