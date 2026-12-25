import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const distDir = path.resolve('dist');
const port = Number(process.env.E2E_PORT || 4181);
const basePath = '/observaai-studio/';
const baseUrl = `http://127.0.0.1:${port}${basePath}`;

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
};

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('dist/index.html missing — run npm run build first.');
  process.exit(1);
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (!urlPath.startsWith(basePath)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  const rel = urlPath.slice(basePath.length) || 'index.html';
  const filePath = path.join(distDir, rel);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

const runCode = `async (page) => {
  const passed = [];
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('requestfailed', (r) => failedRequests.push(r.url()));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(r.status() + ' ' + r.url()); });

  // 1. Fresh-load keyboard accessibility (Skip to main content link)
  await page.waitForTimeout(250);
  await page.keyboard.press('Tab');
  const firstFocus = await page.evaluate(() => document.activeElement?.textContent?.trim() || '');
  if (!firstFocus.includes('Skip to main content')) {
    throw new Error('Expected first Tab stop to be Skip to main content, got: ' + firstFocus);
  }
  passed.push('A11Y_SKIP_LINK_FIRST_TAB');

  // 2. ARIA landmarks & labeled controls check
  const ariaOk = await page.evaluate(() => {
    const hasNav = Boolean(document.querySelector('nav[aria-label="Primary navigation"]'));
    const hasMain = Boolean(document.querySelector('main#main-content'));
    const hasDemoNote = Boolean(document.querySelector('[role="note"][aria-label="Demo mode notice"]'));
    const unnamedButtons = [...document.querySelectorAll('button')].filter(
      (b) => !(b.textContent?.trim() || b.getAttribute('aria-label'))
    );
    return { hasNav, hasMain, hasDemoNote, unnamedCount: unnamedButtons.length };
  });
  if (!ariaOk.hasNav || !ariaOk.hasMain || !ariaOk.hasDemoNote || ariaOk.unnamedCount > 0) {
    throw new Error('ARIA landmark/label check failed: ' + JSON.stringify(ariaOk));
  }
  passed.push('A11Y_LANDMARKS_AND_LABELS');

  // 3. All 10 views on Desktop (1440x900) via hash routing + subpath check
  const navChecks = [
    ['Overview', 'overview', 'System Health Overview'],
    ['Infrastructure', 'infrastructure', 'Infrastructure Monitoring'],
    ['Kubernetes', 'kubernetes', 'Kubernetes Cluster Monitoring'],
    ['AI Query Assistant', 'promql', 'AI PromQL Query Assistant'],
    ['Dashboard Builder', 'dashboard-builder', 'Grafana Dashboard JSON Builder'],
    ['Alert Intelligence', 'alerts', 'Prometheus Alert Rule Intelligence'],
    ['Incident Analysis', 'incidents', 'AI Incident Analysis'],
    ['AI Chat', 'chat', 'AI Observability Chat'],
    ['Export Center', 'export', 'Export Center'],
    ['Settings', 'settings', 'Data Sources & Security Settings'],
  ];

  for (const [label, hash, expectedH2] of navChecks) {
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: new RegExp('^' + label) }).click();
    await page.waitForTimeout(160);
    const currentHash = await page.evaluate(() => window.location.hash.replace(/^#/, ''));
    const h2 = await page.locator('main h2').first().textContent();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    if (currentHash !== hash) throw new Error('Hash mismatch for ' + label + ': ' + currentHash);
    if (!h2 || !h2.includes(expectedH2)) throw new Error('Heading mismatch on ' + label + ': ' + h2);
    if (overflow) throw new Error('Desktop horizontal overflow on ' + label);
    passed.push('DESKTOP_VIEW_' + hash.toUpperCase());
  }

  // 4. Direct hash reload on GitHub Pages subpath
  await page.reload();
  await page.waitForTimeout(200);
  if (!page.url().includes('/observaai-studio/#settings')) {
    throw new Error('Subpath hash reload failed: ' + page.url());
  }
  passed.push('SUBPATH_HASH_RELOAD');

  // 5. PromQL operator/unit semantics + Thai time window + invalid unit rejection
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: /AI Query Assistant/ }).click();
  await page.fill('#promql-prompt', 'แจ้งเตือนเมื่อ Memory ไม่เกิน 20%');
  await page.getByRole('button', { name: 'Generate PromQL' }).click();
  const lteQuery = await page.locator('#promql-sandbox').inputValue();
  if (!lteQuery.includes('<= 20')) throw new Error('Expected <= 20, got: ' + lteQuery);
  passed.push('PROMQL_THAI_LTE_OPERATOR');

  await page.fill('#promql-prompt', 'Alert when memory available < 2GiB');
  await page.getByRole('button', { name: 'Generate PromQL' }).click();
  const bytesQuery = await page.locator('#promql-sandbox').inputValue();
  if (!bytesQuery.includes('2147483648')) throw new Error('Expected normalized GiB bytes, got: ' + bytesQuery);
  passed.push('PROMQL_GIB_BYTE_NORMALIZATION');

  await page.fill('#promql-prompt', 'Show CPU usage above 4GB');
  await page.getByRole('button', { name: 'Generate PromQL' }).click();
  const rejectText = await page.locator('main').textContent();
  if (!rejectText.includes('Unsupported Prompt') || !rejectText.includes('Incompatible threshold unit')) {
    throw new Error('Incompatible unit was not rejected');
  }
  passed.push('PROMQL_INCOMPATIBLE_UNIT_REJECTED');

  await page.fill('#promql-prompt', 'แสดง CPU ย้อนหลัง 30 นาที');
  await page.getByRole('button', { name: 'Generate PromQL' }).click();
  const thVizQuery = await page.locator('#promql-sandbox').inputValue();
  if (!thVizQuery.includes('[30m]') || thVizQuery.includes('>')) {
    throw new Error('Thai time window visualization failed: ' + thVizQuery);
  }
  passed.push('PROMQL_THAI_WINDOW_VIZ');

  // 6. Persistence + Reset across reload
  await page.getByRole('button', { name: 'Save to Export Pack' }).click();
  await page.getByLabel('Simulation scenario').selectOption('api_outage');
  await page.waitForTimeout(200);
  await page.reload();
  await page.waitForTimeout(200);
  const scenarioAfter = await page.getByLabel('Simulation scenario').inputValue();
  if (scenarioAfter !== 'api_outage') throw new Error('Scenario did not persist');
  passed.push('PERSISTENCE_RELOAD');

  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Reset Demo Data' }).click();
  await page.getByRole('button', { name: 'Confirm Reset' }).click();
  await page.waitForTimeout(150);
  if ((await page.getByLabel('Simulation scenario').inputValue()) !== 'normal') {
    throw new Error('Reset did not restore normal scenario');
  }
  passed.push('DEMO_RESET');

  // 7. Mobile viewport (390x844): drawer keyboard Escape + no overflow on key views
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  const drawer = page.getByRole('dialog', { name: 'Navigation menu' });
  await drawer.waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });
  passed.push('MOBILE_DRAWER_ESCAPE');

  for (const [, hash] of [['Overview', 'overview'], ['Kubernetes', 'kubernetes'], ['AI Query Assistant', 'promql'], ['Settings', 'settings']]) {
    await page.evaluate((h) => { window.location.hash = h; }, hash);
    await page.waitForTimeout(180);
    const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    if (mobileOverflow) throw new Error('Mobile horizontal overflow on #' + hash);
    passed.push('MOBILE_VIEW_' + hash.toUpperCase());
  }

  return JSON.stringify({ passedCount: passed.length, passed, consoleErrors, failedRequests }, null, 2);
}`;

function runCli(args, capture = false) {
  return new Promise((resolve) => {
    const child = spawn('playwright-cli', args, {
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    });
    let stdout = '';
    let stderr = '';
    if (capture) {
      child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
      child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    }
    child.on('error', (err) => {
      resolve({ status: 1, stdout, stderr: `${stderr}\n${err.message}` });
    });
    child.on('close', (code) => {
      resolve({ status: code ?? 1, stdout, stderr });
    });
  });
}

server.listen(port, '127.0.0.1', async () => {
  let exitCode = 0;
  try {
    const openRes = await runCli(['open', '--browser=chromium', baseUrl]);
    if (openRes.status !== 0) {
      exitCode = openRes.status;
      return;
    }

    const resizeRes = await runCli(['resize', '1440', '900']);
    if (resizeRes.status !== 0) {
      exitCode = resizeRes.status;
      return;
    }

    const runRes = await runCli(['run-code', runCode], true);
    process.stdout.write(runRes.stdout);
    process.stderr.write(runRes.stderr);
    if (runRes.status !== 0 || /### Error/i.test(runRes.stdout + runRes.stderr)) {
      exitCode = runRes.status || 1;
    }
  } finally {
    await runCli(['close']);
    server.close();
    process.exit(exitCode);
  }
});
