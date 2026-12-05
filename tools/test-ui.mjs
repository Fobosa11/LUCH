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
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`[console] ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`[pageerror] ${error.message}\n${error.stack}`));

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} — ${name}${detail ? ` (${detail})` : ''}`);
};

const url = 'file:///' + path.resolve('dist/LUCH.html').replace(/\\/g, '/') + '?fresh=1';
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => window.__LUCH__);
await page.waitForTimeout(500);
check('приложение загружено', await page.evaluate(() => Boolean(window.__LUCH__)));
check('пустое состояние видно', await page.locator('#empty').isVisible());

// Рисование прямоугольника мышью
const box = await page.locator('#view').boundingBox();
await page.locator('[data-tool="rect"]').click();
await page.mouse.move(box.x + 380, box.y + 300);
await page.mouse.down();
await page.mouse.move(box.x + 560, box.y + 430, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
let state = await page.evaluate(() => ({
  objects: window.__LUCH__.doc.objects.length,
  tool: window.__LUCH__.state.tool,
  selected: window.__LUCH__.state.selection.length,
}));
check('прямоугольник создан мышью', state.objects === 1, JSON.stringify(state));
check('объект выделен после создания', state.selected === 1);

await page.keyboard.press('Control+z');
await page.waitForTimeout(200);
check('undo удаляет фигуру', (await page.evaluate(() => window.__LUCH__.doc.objects.length)) === 0);
await page.keyboard.press('Control+y');
await page.waitForTimeout(200);
check('redo возвращает фигуру', (await page.evaluate(() => window.__LUCH__.doc.objects.length)) === 1);

// Текст через API
const textInfo = await page.evaluate(() => {
  const id = window.__LUCH__.addText('ТЕСТ', { size: 18, x: 80, y: 80, layerIndex: 1 });
  const obj = window.__LUCH__.doc.objects.find((o) => o.id === id);
  return { id, subs: obj.subs.length, width: obj.width, height: obj.height };
});
check('текст создан с контурами', textInfo.subs > 0 && textInfo.width > 20, JSON.stringify(textInfo));
await page.keyboard.press('Escape');

// SVG import
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="60mm" viewBox="0 0 100 60">
  <g transform="translate(10 5)">
    <rect x="0" y="0" width="30" height="20" rx="3" fill="none" stroke="#ff0000" stroke-width="0.5"/>
    <circle cx="60" cy="15" r="10" fill="#000000"/>
    <path d="M 5 40 C 20 20, 40 60, 55 35" fill="none" stroke="#0000ff"/>
  </g>
</svg>`;
const svgResult = await page.evaluate((svgText) => {
  const before = window.__LUCH__.doc.objects.length;
  const result = window.__LUCH__.importSvgText(svgText, 'test.svg');
  return { before, after: window.__LUCH__.doc.objects.length, created: result?.objects?.length };
}, svg);
check('SVG импортирован', svgResult.after > svgResult.before, JSON.stringify(svgResult));

// DXF import
const dxf = `0
SECTION
2
ENTITIES
0
LINE
8
0
10
0
20
0
11
30
21
10
0
CIRCLE
8
0
10
50
20
20
40
8
0
ENDSEC
0
EOF`;
const dxfResult = await page.evaluate((dxfText) => {
  const before = window.__LUCH__.doc.objects.length;
  window.__LUCH__.importDxfText(dxfText, 'test.dxf');
  return { before, after: window.__LUCH__.doc.objects.length };
}, dxf);
check('DXF импортирован', dxfResult.after > dxfResult.before, JSON.stringify(dxfResult));

// Изображение
const sample = fs.readFileSync('tests/sample.png').toString('base64');
const imageResult = await page.evaluate(async (base64) => {
  const app = window.__LUCH__;
  app.setActiveLayer(app.doc.layers[1].id);
  await app.addImage(`data:image/png;base64,${base64}`, 'sample.png');
  await new Promise((r) => setTimeout(r, 400));
  const object = app.doc.objects.find((o) => o.type === 'image');
  const plan = await app.generatePlan();
  const imageMoves = plan.moves.filter((m) => m.on && m.layerId === app.doc.layers[1].id);
  return { object: Boolean(object), moves: imageMoves.length, seconds: plan.stats.seconds, w: object?.w, h: object?.h };
}, sample);
check('изображение добавлено', imageResult.object && imageResult.w > 1, JSON.stringify({ w: imageResult.w, h: imageResult.h }));
check('растр даёт траектории', imageResult.moves > 50, `${imageResult.moves} резов`);
await page.evaluate(() => window.__LUCH__.setTab('props'));
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/test-image.png' });

// G-code
const gcode = await page.evaluate(async () => {
  const text = await window.__LUCH__.getGcode();
  const stats = await window.__LUCH__.getStats();
  return { text, seconds: stats.seconds, cuts: stats.cutCount };
});
check('G-code сформирован', gcode.text.includes('G21') && gcode.text.includes('G1 X') && gcode.text.includes('M5'));
check('оценка времени положительная', gcode.seconds > 0, `${Math.round(gcode.seconds)} c`);

// Вкладки
await page.locator('#right-tabs button[data-tab="layer"]').click();
await page.waitForTimeout(200);
check('вкладка слоя открывается', await page.locator('#layer-power').isVisible());
await page.screenshot({ path: 'shots/test-layer.png' });
await page.locator('#right-tabs button[data-tab="materials"]').click();
await page.waitForTimeout(200);
check('материалы отображаются', (await page.locator('[data-material]').count()) > 5);
await page.screenshot({ path: 'shots/test-materials.png' });
await page.locator('#right-tabs button[data-tab="device"]').click();
await page.waitForTimeout(200);
check('панель станка отображается', await page.locator('#device-connect').isVisible());
check('консоль станка отображается', await page.locator('#device-console').isVisible());

// Демо
await page.evaluate(() => window.__LUCH__.createDemo());
await page.waitForTimeout(900);
await page.locator('#right-tabs button[data-tab="props"]').click();
await page.screenshot({ path: 'shots/test-demo.png' });

// Перетаскивание выделенного текста
const beforeMove = await page.evaluate(() => {
  const app = window.__LUCH__;
  const id = app.doc.objects.find((o) => o.type === 'text').id;
  app.select([id]);
  const object = app.doc.objects.find((o) => o.id === id);
  return { id, x: object.m[4], y: object.m[5], screen: app.screenOf(object.m[4], object.m[5]) };
});
await page.evaluate(() => window.__LUCH__.setTool('select'));
const canvas = await page.locator('#view').boundingBox();
await page.mouse.move(canvas.x + beforeMove.screen.x + 40, canvas.y + beforeMove.screen.y - 30);
await page.mouse.down();
await page.mouse.move(canvas.x + beforeMove.screen.x + 70, canvas.y + beforeMove.screen.y - 10, { steps: 6 });
await page.mouse.up();
await page.waitForTimeout(350);
const afterMove = await page.evaluate((id) => {
  const object = window.__LUCH__.doc.objects.find((o) => o.id === id);
  return { x: object.m[4], y: object.m[5] };
}, beforeMove.id);
check('перетаскивание меняет позицию', Math.abs(afterMove.x - beforeMove.x) > 0.2 || Math.abs(afterMove.y - beforeMove.y) > 0.2, JSON.stringify({ beforeMove, afterMove }));

// Предпросмотр
await page.locator('#btn-sim').click();
await page.waitForTimeout(1400);
check('предпросмотр запускается', await page.locator('#simbar').isVisible());
check('зумбар скрыт в предпросмотре', !(await page.locator('#zoombar').isVisible()));
await page.screenshot({ path: 'shots/test-preview.png' });
await page.locator('#sim-close').click();
await page.waitForTimeout(200);
check('предпросмотр закрывается', !(await page.locator('#simbar').isVisible()));

// Сброс
await page.evaluate(() => window.__LUCH__.reset());
await page.waitForTimeout(300);
check('сброс очищает макет', (await page.evaluate(() => window.__LUCH__.doc.objects.length)) === 0);
check('пустое состояние вернулось', await page.locator('#empty').isVisible());
check('нет ошибок в консоли', errors.length === 0, errors.slice(0, 3).join(' | '));

await page.screenshot({ path: 'shots/test-empty.png' });
const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} проверок прошло`);
if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
await browser.close();
process.exit(passed === results.length ? 0 : 1);
