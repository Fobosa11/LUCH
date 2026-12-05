import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

fs.mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--allow-file-access-from-files'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
const url = 'file:///' + path.resolve('dist/LUCH.html').replace(/\\/g, '/') + '?fresh=1';
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__LUCH__);
await page.waitForTimeout(800);
const clearToasts = () => page.evaluate(() => { const el = document.querySelector('#toasts'); if (el) el.innerHTML = ''; });
await page.screenshot({ path: 'shots/01-start.png' });

await page.evaluate(() => window.__LUCH__.createDemo());
await page.waitForTimeout(900);
await clearToasts();
await page.locator('#right-tabs button[data-tab="props"]').click();
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.select([app.doc.objects.find((o) => o.type === 'text').id]);
});
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/02-editor.png' });

await page.evaluate(() => {
  const app = window.__LUCH__;
  app.setActiveLayer(app.doc.layers[0].id);
  app.setTab('layer');
});
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/03-layer.png' });

await page.evaluate(() => window.__LUCH__.setTab('materials'));
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/04-materials.png' });

await page.evaluate(() => window.__LUCH__.setTab('device'));
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/05-device.png' });

await page.evaluate(() => window.__LUCH__.setTab('props'));
await page.locator('#btn-sim').click();
await page.waitForTimeout(2500);
await clearToasts();
await page.screenshot({ path: 'shots/06-preview.png' });
await page.locator('#sim-close').click();
await page.waitForTimeout(300);

await page.locator('[data-menu="file"]').click();
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/07-menu.png' });
await page.keyboard.press('Escape');
await page.evaluate(() => document.querySelector('#menu-root').innerHTML = '');

await page.locator('#btn-help').click();
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/08-help.png' });
await page.locator('.modal-close').click();
await page.waitForTimeout(200);

await page.evaluate(() => window.__LUCH__.reset());
await page.waitForTimeout(300);
await page.locator('#empty-text').click();
await page.waitForTimeout(300);
await page.locator('#dlg-text').fill('ПРИВЕТ, ЛАЗЕР');
await page.waitForTimeout(200);
await page.screenshot({ path: 'shots/09-text.png' });
await page.locator('.modal-close').click();

await page.evaluate(() => window.__LUCH__.createDemo());
await page.waitForTimeout(700);
await page.setViewportSize({ width: 1280, height: 800 });
await page.waitForTimeout(600);
await clearToasts();
await page.screenshot({ path: 'shots/10-1280.png' });

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
