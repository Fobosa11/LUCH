import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

fs.mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--allow-file-access-from-files'],
});
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(`[console] ${message.text()}`); });
page.on('pageerror', (error) => errors.push(`[pageerror] ${error.message}\n${error.stack}`));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};

const url = 'file:///' + path.resolve('dist/LUCH.html').replace(/\\/g, '/') + '?fresh=1';
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__LUCH__, null, { timeout: 30000 });
await page.waitForTimeout(700);
check('загружена версия 2.3', (await page.evaluate(() => window.__LUCH__.version)) === '2.3.0');
check('11 инструментов, включая узлы и контур', (await page.locator('.tool').count()) === 11);
check('кнопки отмены и повтора подписаны', (await page.locator('#btn-undo').innerText()).includes('Отменить') && (await page.locator('#btn-redo').innerText()).includes('Повторить'));

// ── Узлы ───────────────────────────────────────────────────
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.reset();
  const id = app.addRect(100, 100, 50, 30, 0);
  app.select([id]);
  app.setTool('node');
});
await page.waitForTimeout(300);
const canvas = await page.locator('#view').boundingBox();
const firstNode = await page.evaluate(() => window.__LUCH__.screenOf(100, 100));
await page.mouse.move(canvas.x + firstNode.x, canvas.y + firstNode.y);
await page.mouse.down();
await page.mouse.move(canvas.x + firstNode.x + 30, canvas.y + firstNode.y - 20, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(300);
const moved = await page.evaluate(() => window.__LUCH__.doc.objects[0].subs[0].pts[0]);
check('узел перемещается', moved[0] > 5 && moved[1] > 3, JSON.stringify(moved));

await page.evaluate(() => {
  const app = window.__LUCH__;
  app.reset();
  const id = app.addRect(100, 100, 50, 30, 0);
  app.select([id]);
  app.setTool('node');
});
await page.waitForTimeout(300);
const midScreen = await page.evaluate(() => window.__LUCH__.screenOf(125, 100));
await page.mouse.dblclick(canvas.x + midScreen.x, canvas.y + midScreen.y);
await page.waitForTimeout(400);
check('двойной клик добавляет узел', (await page.evaluate(() => window.__LUCH__.doc.objects[0].subs[0].pts.length)) === 5);
await page.keyboard.press('Delete');
await page.waitForTimeout(400);
check('Delete удаляет узел', (await page.evaluate(() => window.__LUCH__.doc.objects[0].subs[0].pts.length)) === 4);
await page.keyboard.press('Control+z');
await page.waitForTimeout(400);
check('undo возвращает узел', (await page.evaluate(() => window.__LUCH__.doc.objects[0].subs[0].pts.length)) === 5);

// Безье
await page.evaluate(() => {
  const app = window.__LUCH__;
  const object = app.doc.objects[0];
  object.subs[0].curve = undefined;
  object.subs[0].pts = [[0, 0], [50, 0], [50, 30], [0, 30]];
  app.select([object.id]);
  app.setTool('node');
});
await page.waitForTimeout(300);
await page.evaluate(() => { window.__LUCH__.state.nodeEdit.selected = new Set(['0:0']); window.__LUCH__.renderAll(); });
await page.locator('#node-smooth').click();
await page.waitForTimeout(400);
const bezier = await page.evaluate(() => {
  const sub = window.__LUCH__.doc.objects[0].subs[0];
  return { anchors: sub.curve?.anchors?.length, handles: sub.curve?.handles?.length, pts: sub.pts.length };
});
check('Безье: сглаживание создаёт ручки', bezier.anchors === 4 && bezier.handles === 4 && bezier.pts > 10, JSON.stringify(bezier));

// Kubik3D-клавиши
await page.keyboard.press('w');
await page.waitForTimeout(120);
check('W — режим переноса', (await page.evaluate(() => window.__LUCH__.state.transformMode)) === 'move');
await page.keyboard.press('e');
await page.waitForTimeout(120);
check('E — режим поворота', (await page.evaluate(() => window.__LUCH__.state.transformMode)) === 'rotate');
await page.keyboard.press('r');
await page.waitForTimeout(120);
check('R — режим масштаба', (await page.evaluate(() => window.__LUCH__.state.transformMode)) === 'scale');
await page.keyboard.press('Shift+r');
await page.waitForTimeout(120);
check('Shift+R — прямоугольник', (await page.evaluate(() => window.__LUCH__.state.tool)) === 'rect');
await page.keyboard.press('v');

// ── Контур ─────────────────────────────────────────────────
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.reset();
  const id = app.addRect(100, 100, 50, 30, 0);
  app.select([id]);
  app.setTool('offset');
});
await page.waitForTimeout(400);
await page.locator('#offset-distance').fill('5');
await page.locator('.modal').getByRole('button', { name: 'Создать контур' }).click();
await page.waitForTimeout(500);
const offset = await page.evaluate(() => {
  const app = window.__LUCH__;
  const object = app.doc.objects.find((entry) => entry.name.startsWith('Наружный'));
  return object ? { name: object.name, pts: object.subs[0].pts.length, bbox: app.state.selection.length } : null;
});
check('наружный контур создан', offset && offset.pts > 4, JSON.stringify(offset));
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.select([app.doc.objects[0].id]);
  app.setTool('offset');
});
await page.waitForTimeout(300);
await page.locator('#offset-direction button[data-dir="inner"]').click();
await page.locator('#offset-distance').fill('5');
await page.locator('.modal').getByRole('button', { name: 'Создать контур' }).click();
await page.waitForTimeout(500);
check('внутренний контур создан', (await page.evaluate(() => window.__LUCH__.doc.objects.some((object) => object.name.startsWith('Внутренний')))) === true);

// ── Разбить и сменить слой ────────────────────────────────
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.reset();
  const id = app.addRect(50, 50, 50, 50, 0);
  const object = app.doc.objects[0];
  object.subs.push({ closed: true, pts: [[75, 75], [95, 75], [95, 95], [75, 95]] });
  object.name = 'Сложный объект';
  app.select([id]);
  app.renderAll();
});
await page.waitForTimeout(200);
await page.locator('#btn-split-contours').click();
await page.waitForTimeout(400);
check('объект разбит на части', (await page.evaluate(() => window.__LUCH__.doc.objects.length)) === 2);
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.select([app.doc.objects[0].id]);
});
await page.waitForTimeout(200);
await page.locator('#obj-layer').selectOption({ index: 1 });
await page.waitForTimeout(300);
const assigned = await page.evaluate(() => window.__LUCH__.doc.objects.map((object) => object.layerId));
check('часть перенесена на другой слой', assigned[0] === 'layer_engrave' && assigned[1] === 'layer_cut', JSON.stringify(assigned));

// ── Импорт по слоям ────────────────────────────────────────
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120mm" height="80mm" viewBox="0 0 120 80">
  <g id="a" data-name="Вырезать"><rect x="10" y="10" width="40" height="30" fill="none" stroke="#ff0000"/></g>
  <g id="b" data-name="Гравировать"><circle cx="80" cy="30" r="15" fill="#0000ff"/></g>
</svg>`;
const imported = await page.evaluate((svgText) => {
  const app = window.__LUCH__;
  app.reset();
  const result = app.importSvgText(svgText, 'layers.svg');
  return {
    objects: result?.objects?.length,
    layers: app.doc.layers.map((layer) => layer.name),
    objectLayers: app.doc.objects.map((object) => object.layerId),
  };
}, svg);
check('SVG импортирован по именованным группам', imported.objects === 2, JSON.stringify(imported));
check('появились слои Вырезать/Гравировать', imported.layers.includes('Вырезать') && imported.layers.includes('Гравировать'), JSON.stringify(imported.layers));

// ── Растр: профили ────────────────────────────────────────
const sample = fs.readFileSync('tests/sample.png').toString('base64');
const profiles = await page.evaluate(async (base64) => {
  const app = window.__LUCH__;
  app.reset();
  const layer = app.doc.layers[1];
  app.setActiveLayer(layer.id);
  layer.interval = 0.15;
  await app.addImage(`data:image/png;base64,${base64}`, 'photo.png');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const object = app.doc.objects.find((entry) => entry.type === 'image');
  const results = [];
  for (const mode of ['jarvis', 'smart', 'stucki', 'atkinson', 'floyd', 'halftone', 'sketch']) {
    object.imgMode = mode;
    object.dpi = 150;
    app.state.plan = null;
    const plan = await app.generatePlan();
    results.push({ mode, cuts: plan.moves.filter((move) => move.on).length });
  }
  app.select([object.id]);
  app.setTab('props');
  return results;
}, sample);
check('все растровые профили дают траектории', profiles.every((entry) => entry.cuts > 100), JSON.stringify(profiles));
await page.waitForTimeout(300);
const previewButton = page.locator('#btn-preview-raster');
if (await previewButton.count()) {
  await previewButton.scrollIntoViewIfNeeded();
  await previewButton.click();
  await page.waitForTimeout(2500);
  check('предпросмотр растра открывается', (await page.locator('.modal img[alt="Предпросмотр растра"]').count()) === 1);
  await page.locator('.modal-close').click();
} else {
  check('предпросмотр растра открывается', false, 'нет кнопки');
}

// ── PDF ────────────────────────────────────────────────────
await page.evaluate(() => window.__LUCH__.reset());
await page.locator('#btn-import').click();
await page.waitForTimeout(200);
const chooserPromise = page.waitForEvent('filechooser');
await page.locator('.menu-pop .menu-item').filter({ hasText: 'Все форматы' }).click();
(await chooserPromise).setFiles('samples/test.pdf');
await page.waitForTimeout(4000);
check('диалог PDF открылся', (await page.locator('.modal').count()) === 1);
if (await page.locator('.modal').count()) {
  await page.locator('.modal').getByRole('button', { name: 'Импортировать', exact: true }).click();
  await page.waitForTimeout(6000);
}
const pdfObjects = await page.evaluate(() => window.__LUCH__.doc.objects.filter((object) => object.type === 'image').length);
check('PDF импортирован как растр', pdfObjects === 1, `изображений: ${pdfObjects}`);
await page.screenshot({ path: 'shots/v2-pdf-final.png' });

// ── Undo/redo импорта ─────────────────────────────────────
const beforeUndo = await page.evaluate(() => window.__LUCH__.doc.objects.length);
await page.keyboard.press('Control+z');
await page.waitForTimeout(300);
const afterUndo = await page.evaluate(() => window.__LUCH__.doc.objects.length);
await page.keyboard.press('Control+y');
await page.waitForTimeout(300);
const afterRedo = await page.evaluate(() => window.__LUCH__.doc.objects.length);
check('undo/redo работают для импорта', beforeUndo === 1 && afterUndo === 0 && afterRedo === 1, JSON.stringify({ beforeUndo, afterUndo, afterRedo }));

// ── Раскладка, CSV и трассировка ───────────────────────────
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.reset();
  const first = app.addRect(20, 20, 30, 20);
  const second = app.addRect(20, 20, 30, 20);
  app.select([first, second]);
  app.openNestDialog();
});
await page.waitForTimeout(300);
await page.locator('#modal-root').getByRole('button', { name: 'Разложить' }).click();
await page.waitForTimeout(500);
const nested = await page.evaluate(() => window.__LUCH__.doc.objects.map((object) => [object.m[4], object.m[5]]));
check('раскладка размещает детали без наложения', nested.length === 2 && nested[0][0] !== nested[1][0], JSON.stringify(nested));

await page.evaluate(() => {
  const app = window.__LUCH__;
  app.reset();
  const id = app.addText('{{name}} {{#}}', { x: 20, y: 20 });
  app.select([id]);
  app.openVariableDataDialog();
});
await page.waitForTimeout(300);
await page.locator('#modal-root').getByRole('button', { name: 'Создать копии' }).click();
await page.waitForTimeout(700);
const texts = await page.evaluate(() => window.__LUCH__.doc.objects.map((object) => object.text));
check('CSV создаёт копии с подстановкой полей', texts.includes('Иван 1') && texts.includes('Пётр 2'), JSON.stringify(texts));

const png = await page.evaluate(() => {
  const canvas = document.createElement('canvas');
  canvas.width = 40;
  canvas.height = 40;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, 40, 40);
  context.fillStyle = '#000';
  context.fillRect(10, 10, 20, 20);
  return canvas.toDataURL('image/png');
});
await page.evaluate(async (dataUrl) => {
  const app = window.__LUCH__;
  app.reset();
  await app.addImage(dataUrl, 'квадрат');
}, png);
await page.waitForTimeout(300);
await page.evaluate(() => {
  const app = window.__LUCH__;
  app.openTraceDialog(app.doc.objects[0]);
});
await page.waitForTimeout(300);
await page.locator('#modal-root').getByRole('button', { name: 'Трассировать' }).click();
await page.waitForTimeout(1200);
const traced = await page.evaluate(() => window.__LUCH__.doc.objects.filter((object) => object.type === 'path').length);
check('трассировка растра создаёт контур', traced === 1, `контуров: ${traced}`);

// ── Демо и скриншоты ──────────────────────────────────────
await page.evaluate(() => window.__LUCH__.createDemo());
await page.waitForTimeout(900);
await page.locator('#toasts').evaluate((element) => { element.innerHTML = ''; });
await page.evaluate(() => { const app = window.__LUCH__; app.select([app.doc.objects.find((object) => object.type === 'text').id]); app.setTab('props'); });
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/v2-editor.png' });
await page.evaluate(() => window.__LUCH__.setTab('layer'));
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/v2-layer.png' });
await page.evaluate(() => window.__LUCH__.setTab('materials'));
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/v2-materials.png' });
await page.evaluate(() => window.__LUCH__.setTab('device'));
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/v2-device.png' });
await page.evaluate(() => window.__LUCH__.setTab('props'));
await page.locator('#btn-sim').click();
await page.waitForTimeout(2500);
await page.screenshot({ path: 'shots/v2-preview.png' });

check('нет ошибок в консоли', errors.length === 0, errors.slice(0, 3).join(' | '));
const passed = results.filter((result) => result.ok).length;
console.log(`\n${passed}/${results.length} проверок прошло`);
if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
await browser.close();
process.exit(passed === results.length ? 0 : 1);
