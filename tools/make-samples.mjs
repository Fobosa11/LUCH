import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

fs.mkdirSync('samples', { recursive: true });
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--allow-file-access-from-files'],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const url = 'file:///' + path.resolve('dist/LUCH.html').replace(/\\/g, '/') + '?fresh=1';
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__LUCH__);
await page.evaluate(() => window.__LUCH__.createDemo());
await page.waitForTimeout(500);
const data = await page.evaluate(() => ({
  svg: window.__LUCH__.exportSvgText(),
  project: window.__LUCH__.serialize(),
}));
fs.writeFileSync('samples/demo.svg', data.svg, 'utf8');
fs.writeFileSync('samples/demo.luch', data.project, 'utf8');
fs.copyFileSync('tests/sample.png', 'samples/photo.png');
console.log('samples:', fs.readdirSync('samples').join(', '));
await browser.close();
