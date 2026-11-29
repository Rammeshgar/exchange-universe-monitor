const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');
const staticFiles = {
  'dashboard.css': 'dashboard/dashboard.css', 'dashboard.js': 'dashboard/dashboard.js',
  'charts.js': 'dashboard/charts.js', 'assets/logo-mark.svg': 'dashboard/logo-mark.svg',
  'assets/echarts.js': 'node_modules/echarts/dist/echarts.min.js',
  'assets/echarts-gl.js': 'node_modules/echarts-gl/dist/echarts-gl.min.js',
  'assets/three.js': 'node_modules/three/build/three.min.js',
  'assets/inter.woff2': 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
  'assets/montserrat.woff2': 'node_modules/@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2'
};
const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const makeRun = (status, detail) => ({
  id: '2026-11-29T20-59-21.749Z', suite: 'smoke', trigger: 'scheduled', started: new Date().toISOString(),
  durationMs: 30000, status, artifacts: [], checks: [
    { name: 'Live app and Shiny session', status: 'Pass', detail: 'App loaded', ms: 1000 },
    { name: 'Currency history chart', status, detail, ms: 20000 },
    { name: 'EUR → HUF conversion updates correctly', status, detail, ms: 9000 }
  ]
});
const quotaRun = makeRun('Fail', 'Currency API quota exhausted (observed in app). Timed out.');
const otherRun = makeRun('Fail', 'Unrelated test failure');
const recovery = makeRun('Pass', 'Rate data loaded');

(async () => {
  const browser = await chromium.launch();
  try {
    const html = (await fs.readFile(path.join(root, 'dashboard/index.html'), 'utf8')).replace('<body>', '<body data-hosted="true">');
    for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport });
      let latest = quotaRun;
      await page.route('https://monitor.test/**', async route => {
        const file = new URL(route.request().url()).pathname.slice(1);
        if (!file) return route.fulfill({ contentType: 'text/html', body: html });
        if (file === 'status.json') return route.fulfill({ json: {
          runs: [latest], suites: { smoke: { minutes: 15 } }, incidents: { smoke: latest.status === 'Fail' }, publishedAt: new Date().toISOString()
        } });
        if (!Object.hasOwn(staticFiles, file)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: path.join(root, staticFiles[file]), contentType: types[path.extname(file)] });
      });
      await page.goto('https://monitor.test/');
      await page.locator('#incident-notice').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#global-text').textContent(), 'Degraded');
      assert.equal(await page.locator('[data-lane="smoke"] .status-caption').textContent(), 'FAILING');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('.card')].every(card => card.scrollHeight <= card.clientHeight + 1)), true);
      await page.locator('#incident-evidence').click();
      assert.match(await page.locator('#run-detail').textContent(), /quota exhausted/);
      await page.locator('#run-dialog .modal-close').click();
      await page.locator('#theme-btn').click();
      assert.equal(await page.locator('#incident-notice').isVisible(), true);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.INCIDENT_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.INCIDENT_SCREENSHOT_DIR, `incident-${viewport.width}.png`), fullPage: true });
      latest = otherRun;
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#global-text').textContent === 'Degraded');
      assert.equal(await page.locator('#incident-notice').isVisible(), false);
      latest = recovery;
      await page.reload();
      await page.waitForFunction(() => document.querySelector('[data-lane="smoke"] .status-caption')?.textContent === 'PASSING');
      assert.equal(await page.locator('#incident-notice').isVisible(), false);
      await page.close();
      console.log(`${viewport.width}x${viewport.height}: quota, evidence, both themes, unrelated failure and recovery passed`);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
