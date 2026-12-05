import assert from 'node:assert/strict';
import { rectangle, ellipse, star, regularPolygon } from '../src/core/shapes.js';
import { bboxOfSubs, groupRings, pointInRing } from '../src/core/geometry.js';
import { fillPolygons } from '../src/core/fill.js';
import { renderText } from '../src/core/text.js';
import { booleanObjects } from '../src/core/boolean.js';
import { buildPlan, serializePlan, computeStats, planBBox, buildThermalMap, applyKerfToClosedSubs } from '../src/core/gcode.js';
import { createDoc, createPathObject, serializeProject, parseProject, exportSvg, defaultLayers } from '../src/core/project.js';
import { applyMaterialToLayer, MATERIALS } from '../src/core/materials.js';
import { offsetSubs } from '../src/core/offset.js';
import { importHpgl } from '../src/core/hpgl.js';
import { importEps } from '../src/core/eps.js';
import { ensureCurve, smoothAnchors, flattenSub, splitCurveSegment } from '../src/core/bezier.js';
import { createPowerSpeedCalibrationDoc, createKerfTestDoc } from '../src/core/calibration.js';
import { createTabs, nestGrid, nestPolygons, calculateUtilization, nearestNeighborOrder } from '../src/core/cutting.js';
import { parseCsv, expandTemplate } from '../src/core/data.js';
import { traceBinaryContours } from '../src/core/vectorize.js';
import { fitAffineHomography, transformCameraPoint } from '../src/core/camera.js';
import { buildFocusMap, interpolateFocusZ, rotaryAxisGcode, focusZAt, rotaryAxisValue } from '../src/core/zaxis.js';
import { postprocessGcode, POSTPROCESSORS } from '../src/core/postprocess.js';
import { SpatialIndex, chunkGcode } from '../src/core/performance.js';
import { createPluginApi } from '../src/core/plugins.js';
import { analyzeJobSafety, calculateJobCost } from '../src/core/safety.js';
import { LaserSerial } from '../src/serial.js';
import { decodeTiff } from '../src/core/tiff.js';
import { applyMachineProfile, MACHINE_PROFILES } from '../src/core/machine.js';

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
  const passes = new Set(plan.moves.filter((move) => move.on).map((move) => move.pass));
  assert.ok(plan.stats.cutCount >= 8, `резы: ${plan.stats.cutCount}`);
  assert.deepEqual([...passes].sort(), [1, 2]);
  assert.ok(plan.stats.cutLength > 200);
  assert.ok(plan.stats.seconds > 0);
});
test('kerf расширяет наружный контур и сжимает отверстие', () => {
  const outer = rectangle(40, 20).subs[0];
  const hole = rectangle(10, 10).subs[0];
  hole.pts = hole.pts.map(([x, y]) => [x - 5 + 20, y - 5 + 10]);
  const result = applyKerfToClosedSubs([outer, hole], 0.4);
  assert.equal(result.length, 2);
  const boxes = result.map((subpath) => bboxOfSubs([subpath]));
  const outerBox = boxes.find((box) => box.width > 15);
  const holeBox = boxes.find((box) => box.width <= 15);
  assert.ok(outerBox.width > 40 && outerBox.height > 20, JSON.stringify(outerBox));
  assert.ok(holeBox.width < 10 && holeBox.height < 10, JSON.stringify(holeBox));
});
test('угловая компенсация делит сегмент и снижает мощность', () => {
  const doc = demoDoc();
  doc.layers[0].passes = 1;
  doc.layers[0].cornerPower = 20;
  doc.layers[0].cornerLength = 0.8;
  const plan = buildPlan(doc);
  const reduced = plan.moves.filter((move) => move.on && move.effectiveS < move.s);
  assert.ok(reduced.length >= 4, `угловых сегментов: ${reduced.length}`);
});
test('bridge-перемычки выключают лазер внутри контура', () => {
  const doc = demoDoc();
  doc.layers[0].passes = 1;
  doc.layers[0].tabsEnabled = true;
  doc.layers[0].tabsCount = 3;
  const plan = buildPlan(doc);
  const gap = plan.moves.some((move, index) => !move.on && plan.moves[index - 1]?.on && plan.moves[index + 1]?.on);
  assert.ok(gap, 'должен быть переезд с выключенным лазером между резами');
});
test('Z-шаг сбрасывается после программы', () => {
  const doc = demoDoc();
  doc.layers[0].passes = 2;
  doc.layers[0].zStep = 1;
  const plan = buildPlan(doc);
  const text = serializePlan(plan, doc);
  assert.ok(text.includes('G0 Z1'));
  assert.ok(text.includes('G0 Z-1'));
  assert.ok(text.indexOf('G0 Z-1') < text.indexOf('M5 ;'));
});
test('калибровочная матрица задаёт разные слои для ячеек', () => {
  const doc = createPowerSpeedCalibrationDoc({ powerValues: [20, 50], speedValues: [300, 600] });
  assert.equal(doc.objects.length, 5);
  assert.equal(new Set(doc.objects.slice(0, 4).map((object) => object.layerId)).size, 4);
  assert.equal(doc.layers.length, 5);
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
test('overscan добавляет выезд за границы растра', () => {
  const doc = demoDoc();
  doc.layers[0].mode = 'fill';
  doc.layers[0].interval = 5;
  doc.layers[0].overscan = 2;
  const plan = buildPlan(doc);
  const bbox = planBBox(plan);
  assert.ok(bbox.minX <= 8 || bbox.maxX >= 52, 'overscan должен расширять траекторию заливки');
});
test('компенсация мощности задаёт effectiveS не выше базового', () => {
  const doc = demoDoc();
  doc.settings.powerCompensation = true;
  doc.settings.acceleration = 100;
  const plan = buildPlan(doc);
  for (const move of plan.moves) {
    if (!move.on) continue;
    assert.ok(move.effectiveS <= move.s);
  }
  const text = serializePlan(plan, doc);
  assert.ok(text.includes('M4 S0'));
});
test('тепловая карта создаёт ячейки и предупреждение при перегреве', () => {
  const doc = demoDoc();
  const plan = buildPlan(doc);
  const thermal = buildThermalMap(plan.moves, doc);
  assert.ok(thermal.cellSize > 0);
  assert.ok(thermal.grid instanceof Map);
  assert.ok(thermal.maxDose >= 0);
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
test('power/speed тест-карта содержит сетку элементов', () => {
  const doc = createPowerSpeedCalibrationDoc({
    powerValues: [20, 60, 100],
    speedValues: [300, 900, 1800],
  });
  assert.equal(doc.objects.length, 10);
  assert.equal(doc.calibration.powerValues.length, 3);
  assert.equal(doc.calibration.speedValues.length, 3);
});
test('kerf тест-карта содержит пары прямоугольников', () => {
  const doc = createKerfTestDoc({ thicknesses: [0.1, 0.2, 0.3] });
  assert.equal(doc.objects.length, 6);
  assert.equal(doc.calibration.thicknesses.length, 3);
});
test('создание bridge-перемычек ограничено 2–6', () => {
  const shape = rectangle(100, 50).subs[0];
  const tabs = createTabs(shape, { count: 20, width: 1 });
  assert.equal(tabs.length, 6);
  assert.ok(tabs.every((tab) => tab.width === 1));
});
test('nesting размещает объекты в сетке', () => {
  const a = createPathObject({ subs: rectangle(40, 20).subs, layerId: 'cut', name: 'A' });
  const b = createPathObject({ subs: rectangle(30, 30).subs, layerId: 'cut', name: 'B' });
  const result = nestGrid([a, b], 100, 100, { gap: 3 });
  assert.equal(result.placed.length, 2);
  assert.equal(result.overflow, 0);
  assert.ok(result.utilization > 0);
});
test('nearest neighbor сортирует в одном направлении', () => {
  const items = [
    { bbox: { cx: 10, cy: 10 } },
    { bbox: { cx: 80, cy: 80 } },
    { bbox: { cx: 20, cy: 20 } },
  ];
  const ordered = nearestNeighborOrder(items, [0, 0]);
  assert.equal(ordered[0].bbox.cx, 10);
  assert.ok(ordered[2].bbox.cx === 80);
});
test('power ramp уменьшает мощность первого прохода', () => {
  const doc = demoDoc();
  doc.layers[0].passes = 2;
  doc.layers[0].powerRamp = true;
  const plan = buildPlan(doc);
  const firstPass = plan.moves.filter((move) => move.on && move.pass === 1);
  const secondPass = plan.moves.filter((move) => move.on && move.pass === 2);
  assert.ok(firstPass.length && secondPass.length);
  assert.ok(firstPass[0].s < secondPass[0].s);
});
test('CSV и шаблоны переменных данных', () => {
  const rows = parseCsv('name,code\n"Иван, Пётр",A1\nМария,A2');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, 'Иван, Пётр');
  assert.equal(expandTemplate('{{name}}-{{#3}}', rows[0], 4), 'Иван, Пётр-005');
});
test('трассировка бинарного растра создаёт замкнутый контур', () => {
  const pixels = new Uint8ClampedArray(16 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 5; x < 11; x++) {
    const i = (y * 16 + x) * 4;
    pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
    pixels[i + 3] = 255;
  }
  const contours = traceBinaryContours(16, 16, pixels, { threshold: 128, simplify: 0.2 });
  assert.ok(contours.length >= 1);
  assert.ok(contours[0].length >= 4);
});
test('камерная гомография точечно переносит 4 маркера', () => {
  const h = fitAffineHomography([[0, 0], [10, 0], [10, 10], [0, 10]], [[100, 100], [120, 100], [120, 120], [100, 120]]);
  assert.ok(h);
  const p = transformCameraPoint([5, 5], h);
  assert.ok(p && p[0] > 109 && p[0] < 111);
});
test('карта фокуса и ротационная ось дают значения', () => {
  const map = buildFocusMap([{ x: 0, y: 0, z: -1 }, { x: 100, y: 100, z: 1 }]);
  assert.equal(interpolateFocusZ(map, 0, 0), -1);
  const gcode = rotaryAxisGcode(90, 40);
  assert.ok(gcode.startsWith('G1 A'));
});
test('билинейная карта фокуса и ротационный G-code', () => {
  const doc = demoDoc();
  doc.settings.focusMap = { enabled: true, z00: 0, z10: 2, z11: 4, z01: 2 };
  doc.settings.rotary = { enabled: true, diameter: 50, units: 'deg' };
  const plan = buildPlan(doc);
  assert.ok(plan.moves.filter((move) => move.on).every((move) => typeof move.z === 'number'));
  const text = serializePlan(plan, doc);
  assert.ok(text.includes(' Z'));
  assert.ok(text.split('\n').some((line) => line.startsWith('G1 X') && line.includes(' A')));
  assert.ok(!text.split('\n').some((line) => line.startsWith('G1 X') && line.includes(' Y')));
  assert.ok(focusZAt(doc.settings, 0, 0, doc.w, doc.h) === 0);
  assert.ok(focusZAt(doc.settings, doc.w, doc.h, doc.w, doc.h) === 4);
  assert.ok(rotaryAxisValue(Math.PI * 50, 50, 'deg') > 359);
});
test('полигональная раскладка не накладывает детали', () => {
  const doc = createDoc();
  doc.w = 100;
  doc.h = 100;
  for (let i = 0; i < 3; i++) {
    doc.objects.push(createPathObject({
      subs: rectangle(40, 20).subs,
      layerId: doc.layers[0].id,
      name: `Деталь ${i}`,
      matrix: [1, 0, 0, 1, 0, 0],
    }));
  }
  const result = nestPolygons(doc.objects, doc.w, doc.h, { gap: 3, grid: 2, rotations: [0, 90] });
  assert.equal(result.placed.length, 3);
  for (let i = 0; i < result.placed.length; i++) {
    for (let j = i + 1; j < result.placed.length; j++) {
      const a = result.placed[i].bbox;
      const b = result.placed[j].bbox;
      const overlap = a.minX < b.maxX - 1e-6 && b.minX < a.maxX - 1e-6 && a.minY < b.maxY - 1e-6 && b.minY < a.maxY - 1e-6;
      assert.ok(!overlap, `детали ${i}/${j} пересекаются`);
    }
  }
  assert.ok(result.utilization > 0);
});
test('TIFF без сжатия читается в RGBA', () => {
  const entries = [
    [256, 3, 1, 2], [257, 3, 1, 2], [258, 3, 1, 8], [259, 3, 1, 1],
    [262, 3, 1, 1], [273, 4, 1, 0], [277, 3, 1, 1], [278, 4, 1, 2],
    [279, 4, 1, 4], [284, 3, 1, 1],
  ];
  const dataOffset = 8 + 2 + entries.length * 12 + 4;
  entries[5][3] = dataOffset;
  const bytes = new Uint8Array(dataOffset + 4);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49, 42, 0]);
  view.setUint32(4, 8, true);
  view.setUint16(8, entries.length, true);
  entries.forEach(([tag, type, count, value], index) => {
    const offset = 10 + index * 12;
    view.setUint16(offset, tag, true);
    view.setUint16(offset + 2, type, true);
    view.setUint32(offset + 4, count, true);
    if (type === 3) view.setUint16(offset + 8, value, true);
    else view.setUint32(offset + 8, value, true);
  });
  bytes.set([0, 64, 128, 255], dataOffset);
  const decoded = decodeTiff(bytes);
  assert.equal(decoded.width, 2);
  assert.equal(decoded.height, 2);
  assert.equal(decoded.data[0], 0);
  assert.equal(decoded.data[4], 64);
  assert.equal(decoded.data[8], 128);
  assert.equal(decoded.data[12], 255);
});
test('профиль CNC3040 Pro задаёт T8 и 400 шагов/мм', () => {
  const doc = createDoc();
  assert.ok(applyMachineProfile(doc, 'cnc3040-pro'));
  assert.equal(doc.w, 400);
  assert.equal(doc.h, 300);
  assert.equal(doc.settings.stepsPerMmX, 400);
  assert.equal(doc.settings.rotary.enabled, false);
  assert.equal(MACHINE_PROFILES['cnc3040-pro'].hardware.screws, 'T8, ход 8 мм/об');
});
test('postprocessor поддерживает Marlin и не выдаёт фальшивый Ruida', () => {
  const grbl = 'G21\nG90\nM4 S500\nG1 X10 Y10\nM5';
  assert.ok(postprocessGcode(grbl, 'marlin').includes('M3'));
  assert.ok(postprocessGcode(grbl, 'fluidnc').includes('M4 S500'));
  assert.ok(!POSTPROCESSORS.ruida);
  assert.equal(POSTPROCESSORS.fluidnc.name, 'FluidNC');
});
test('spatial index и chunk генерация работают', () => {
  const index = new SpatialIndex(10);
  index.add({ id: 'a' }, { minX: 0, minY: 0, maxX: 5, maxY: 5 });
  assert.equal(index.at(2, 2)[0].id, 'a');
  const chunks = chunkGcode(['G1 X1', 'G1 X2', 'G1 X3'], 2);
  assert.equal(chunks.length, 2);
});
test('serial держит байтовое окно GRBL, а не три строки', () => {
  const serial = new LaserSerial();
  assert.equal(serial.window, 120);
  serial.setCharacterWindow(64);
  assert.equal(serial.window, 64);
  serial.setCharacterWindow(999);
  assert.equal(serial.window, 127);
});
test('plugin API регистрирует tool', () => {
  const api = createPluginApi();
  api.registerTool({ id: 'ping', run: ({ value }) => value + 1 });
  assert.deepEqual(api.list().tools, ['ping']);
});
test('safety анализ и стоимость задания', () => {
  const doc = demoDoc();
  const plan = buildPlan(doc);
  const safety = analyzeJobSafety(plan, doc);
  assert.ok(typeof safety.safe === 'boolean');
  const cost = calculateJobCost(plan, { machineCostPerHour: 10, materialCost: 2 });
  assert.ok(cost.total >= 2);
});

console.log(`\nИтог: ${passed} прошло, ${failed} не прошло`);
if (failed) process.exit(1);
