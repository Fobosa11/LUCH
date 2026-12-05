import assert from 'node:assert/strict';
import { rectangle, ellipse, star, regularPolygon } from '../src/core/shapes.js';
import { bboxOfSubs, groupRings, pointInRing } from '../src/core/geometry.js';
import { fillPolygons } from '../src/core/fill.js';
import { renderText } from '../src/core/text.js';
import { booleanObjects } from '../src/core/boolean.js';
import { buildPlan, serializePlan, computeStats } from '../src/core/gcode.js';
import { createDoc, createPathObject, serializeProject, parseProject, exportSvg, defaultLayers } from '../src/core/project.js';
import { applyMaterialToLayer, MATERIALS } from '../src/core/materials.js';
import { offsetSubs } from '../src/core/offset.js';
import { importHpgl } from '../src/core/hpgl.js';
import { importEps } from '../src/core/eps.js';
import { ensureCurve, smoothAnchors, flattenSub, splitCurveSegment } from '../src/core/bezier.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL  ${name}\n       ${error.message}`);
  }
}

function approx(a, b, eps = 1e-6) {
  assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
}

const close = (a, b, eps = 0.01) => approx(a, b, eps);

console.log('\nГеометрия и фигуры');
test('прямоугольник 100×50 с bbox в нуле', () => {
  const shape = rectangle(100, 50);
  close(shape.width, 100);
  close(shape.height, 50);
  const b = bboxOfSubs(shape.subs);
  close(b.minX, 0);
  close(b.minY, 0);
  assert.equal(shape.subs[0].closed, true);
});
test('скруглённый прямоугольник не выходит за габарит', () => {
  const shape = rectangle(40, 20, 5);
  close(shape.width, 40, 0.05);
  close(shape.height, 20, 0.05);
});
test('эллипс 30×10', () => {
  const shape = ellipse(30, 10);
  close(shape.width, 30, 0.05);
  close(shape.height, 10, 0.05);
});
test('звезда 5 лучей', () => {
  const shape = star(5, 0.45, 40, 40);
  assert.ok(shape.width > 30 && shape.width <= 40.01, `ширина: ${shape.width}`);
  assert.ok(shape.height > 30 && shape.height <= 40.01, `высота: ${shape.height}`);
  assert.equal(shape.subs[0].pts.length, 10);
});
test('правильный шестиугольник', () => {
  const shape = regularPolygon(6, 20, 20);
  assert.equal(shape.subs[0].pts.length, 6);
});

console.log('\nТекст');
test('текст «LUCH» даёт замкнутые контуры', () => {
  const text = renderText('LUCH', { size: 20 });
  assert.ok(text.subs.length >= 4, `контуров: ${text.subs.length}`);
  assert.ok(text.width > 40, `ширина: ${text.width}`);
  assert.ok(text.height > 10);
  assert.ok(text.subs.every((s) => s.closed));
});
test('кириллица «ЛУЧ»', () => {
  const text = renderText('ЛУЧ', { size: 10 });
  assert.ok(text.subs.length > 0);
  assert.ok(text.width > 10);
});
test('многострочный текст выше одной строки', () => {
  const one = renderText('A', { size: 10 });
  const two = renderText('A\nA', { size: 10 });
  assert.ok(two.height > one.height * 1.8);
});

console.log('\nЗаливка');
test('заливка прямоугольника 20×10 шагом 1 мм', () => {
  const shape = rectangle(20, 10);
  const segments = fillPolygons([{ outer: shape.subs[0].pts, holes: [] }], 1, 0);
  assert.equal(segments.length, 10, `линий: ${segments.length}`);
  close(segments[0].x1, 0, 0.01);
  close(segments[0].x2, 20, 0.01);
});
test('заливка с отверстием делит линии', () => {
  const outer = rectangle(20, 20);
  const inner = rectangle(10, 10);
  const hole = inner.subs[0].pts.map(([x, y]) => [x + 5, y + 5]);
  const segments = fillPolygons([{ outer: outer.subs[0].pts, holes: [hole] }], 1, 0);
  assert.ok(segments.length > 20, `линий: ${segments.length}`);
  const middle = segments.filter((s) => Math.abs(s.y1 - 10) < 0.51);
  assert.ok(middle.length >= 2, 'в середине должно быть две линии');
});
test('заливка под 45° не пустая', () => {
  const shape = rectangle(10, 10);
  const segments = fillPolygons([{ outer: shape.subs[0].pts, holes: [] }], 0.5, 45);
  assert.ok(segments.length > 0);
});

console.log('\nБулевы операции');
test('объединение двух перекрывающихся квадратов', () => {
  const layerId = 'layer_cut';
  const a = createPathObject({ subs: rectangle(20, 20).subs, layerId, name: 'A' });
  const b = createPathObject({ subs: rectangle(20, 20).subs, layerId, name: 'B', matrix: [1, 0, 0, 1, 10, 0] });
  const result = booleanObjects([a, b], 'union');
  assert.ok(!result.error, result.error);
  const box = bboxOfSubs(result.subs);
  close(box.minX, 0, 0.1);
  close(box.maxX, 30, 0.1);
});
test('вычитание квадрата', () => {
  const layerId = 'layer_cut';
  const a = createPathObject({ subs: rectangle(20, 20).subs, layerId, name: 'A' });
  const b = createPathObject({ subs: rectangle(10, 10).subs, layerId, name: 'B', matrix: [1, 0, 0, 1, 5, 5] });
  const result = booleanObjects([a, b], 'difference');
  assert.ok(!result.error, result.error);
  const polygons = groupRings(result.subs);
  assert.equal(polygons.length, 1);
  assert.equal(polygons[0].holes.length, 1);
  assert.equal(pointInRing([10, 10], polygons[0].holes[0]), true);
});
test('пересечение не пустое', () => {
  const layerId = 'layer_cut';
  const a = createPathObject({ subs: rectangle(20, 20).subs, layerId, name: 'A' });
  const b = createPathObject({ subs: rectangle(20, 20).subs, layerId, name: 'B', matrix: [1, 0, 0, 1, 10, 10] });
  const result = booleanObjects([a, b], 'intersection');
  assert.ok(!result.error, result.error);
  const box = bboxOfSubs(result.subs);
  close(box.width, 10, 0.1);
  close(box.height, 10, 0.1);
});

console.log('\nG-code');
function demoDoc() {
  const doc = createDoc();
  doc.w = 300;
  doc.h = 200;
  doc.name = 'Тест';
  const rect = rectangle(40, 20);
  doc.objects.push(createPathObject({ subs: rect.subs, layerId: doc.layers[0].id, name: 'Рамка', matrix: [1, 0, 0, 1, 10, 10] }));
  return doc;
}
test('план режет прямоугольник за 2 прохода', () => {
  const doc = demoDoc();
  const plan = buildPlan(doc);
  assert.equal(plan.stats.cutCount, 8, `резы: ${plan.stats.cutCount}`);
  assert.ok(plan.stats.cutLength > 200);
  assert.ok(plan.stats.seconds > 0);
});
test('G-code содержит команды GRBL', () => {
  const doc = demoDoc();
  const plan = buildPlan(doc);
  const text = serializePlan(plan, doc);
  for (const token of ['G21', 'G90', 'M4 S0', 'G1 X', 'M5', 'F300']) {
    assert.ok(text.includes(token), `нет ${token}`);
  }
});
test('режим M3 выключает лазер на переездах', () => {
  const doc = demoDoc();
  doc.settings.laserMode = 'M3';
  const text = serializePlan(buildPlan(doc), doc);
  assert.ok(text.includes('M3 S1000'), 'M3 с полной мощностью');
  assert.ok((text.match(/M5/g) || []).length >= 2);
});
test('заливка включена в план', () => {
  const doc = demoDoc();
  doc.layers[0].mode = 'fill';
  doc.layers[0].interval = 0.5;
  const plan = buildPlan(doc);
  assert.ok(plan.stats.cutCount > 20, `резы: ${plan.stats.cutCount}`);
  assert.ok(plan.stats.byLayer.get(doc.layers[0].id).length > 0);
});
test('оценка времени растёт с проходами', () => {
  const doc = demoDoc();
  const one = buildPlan(doc).stats.seconds;
  doc.layers[0].passes = 4;
  const four = buildPlan(doc).stats.seconds;
  assert.ok(four > one * 1.8);
});

console.log('\nСмещение контуров');
test('наружный контур +5 мм', () => {
  const shape = rectangle(100, 50);
  const result = offsetSubs(shape.subs, 5, { join: 'round' });
  assert.ok(!result.error, result.error);
  const box = bboxOfSubs(result.subs);
  close(box.width, 110, 0.2);
  close(box.height, 60, 0.2);
  close(box.minX, -5, 0.2);
});
test('внутренний контур −5 мм', () => {
  const shape = rectangle(100, 50);
  const result = offsetSubs(shape.subs, -5, { join: 'miter' });
  assert.ok(!result.error, result.error);
  const box = bboxOfSubs(result.subs);
  close(box.width, 90, 0.2);
  close(box.height, 40, 0.2);
});
test('рамка: внутреннее смещение сохраняет отверстие', () => {
  const outer = rectangle(100, 50);
  const hole = rectangle(40, 20).subs[0].pts.map(([x, y]) => [x + 30, y + 15]);
  const result = offsetSubs([...outer.subs, { closed: true, pts: hole }], -3, { join: 'round' });
  assert.ok(!result.error, result.error);
  const polygons = groupRings(result.subs);
  assert.equal(polygons.length, 1);
  assert.equal(polygons[0].holes.length, 1);
});
test('слишком большой внутренний отступ даёт ошибку', () => {
  const shape = rectangle(20, 10);
  const result = offsetSubs(shape.subs, -20);
  assert.ok(result.error);
});

console.log('\nБезье-узлы');
test('сглаживание создаёт управляющие точки и кривую', () => {
  const shape = rectangle(40, 20);
  const subpath = shape.subs[0];
  ensureCurve(subpath);
  smoothAnchors(subpath);
  assert.ok(subpath.curve.handles.some((handle) => handle.out[0] !== 0 || handle.out[1] !== 0));
  assert.ok(subpath.pts.length > subpath.curve.anchors.length);
  assert.ok(flattenSub(subpath).length > 10);
});
test('разбиение кривой добавляет узел', () => {
  const shape = rectangle(40, 20);
  const subpath = shape.subs[0];
  ensureCurve(subpath);
  smoothAnchors(subpath);
  const before = subpath.curve.anchors.length;
  const result = splitCurveSegment(subpath, 0, 0.5);
  assert.ok(result);
  assert.equal(subpath.curve.anchors.length, before + 1);
  assert.equal(subpath.curve.handles.length, before + 1);
});
test('кривая сохраняется в проекте', () => {
  const doc = createDoc();
  const shape = rectangle(40, 20);
  const subpath = shape.subs[0];
  ensureCurve(subpath);
  smoothAnchors(subpath);
  doc.objects.push(createPathObject({ subs: [subpath], layerId: doc.layers[0].id, name: 'Кривая' }));
  const restored = parseProject(serializeProject(doc));
  assert.ok(restored.objects[0].subs[0].curve);
  assert.equal(restored.objects[0].subs[0].curve.anchors.length, subpath.curve.anchors.length);
});

console.log('\nHPGL / EPS');
test('HPGL: линии и перья', () => {
  const result = importHpgl('IN;SP1;PU0,0;PD1000,0,1000,500;SP2;PU0,1000;PD2000,1000;');
  assert.equal(result.items.length, 2);
  close(result.width, 50);
  close(result.height, 25);
});
test('EPS: прямоугольник из moveto/lineto', () => {
  const eps = '%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 200 100\nnewpath 10 10 moveto 190 10 lineto 190 90 lineto 10 90 lineto closepath stroke\nshowpage';
  const result = importEps(eps);
  assert.equal(result.items.length, 1);
  assert.ok(result.width > 60 && result.width < 80, `ширина ${result.width}`);
  assert.ok(result.height > 30 && result.height < 40, `высота ${result.height}`);
});

console.log('\nПроект');
test('сохранение и загрузка без потерь', () => {
  const doc = demoDoc();
  const text = serializeProject(doc);
  const restored = parseProject(text);
  assert.equal(restored.objects.length, 1);
  assert.equal(restored.name, 'Тест');
  assert.equal(restored.layers.length, doc.layers.length);
  close(restored.objects[0].m[4], 10);
});
test('экспорт SVG содержит контуры слоя', () => {
  const doc = demoDoc();
  const svg = exportSvg(doc);
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes(doc.layers[0].color));
  assert.ok(svg.includes('<path'));
});
test('битые данные проекта отклоняются', () => {
  assert.throws(() => parseProject('{"foo":1}'), /проект|JSON/);
});
test('материалы применяются к слою', () => {
  const doc = createDoc();
  const item = MATERIALS[0].items[0];
  const layer = applyMaterialToLayer(doc.layers[0], item, 'cut');
  assert.equal(layer.mode, 'line');
  assert.equal(layer.speed, item.cut.speed);
  assert.equal(layer.passes, item.cut.passes);
});
test('новый документ содержит три слоя', () => {
  const doc = createDoc();
  assert.equal(doc.layers.length, 3);
  assert.equal(defaultLayers().length, 3);
});

console.log(`\nИтог: ${passed} прошло, ${failed} не прошло`);
if (failed) process.exit(1);
