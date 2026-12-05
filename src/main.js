// LUCH Studio — точка входа интерфейса.
import { icon, LOGO } from './icons.js';
import { applyMaterialToLayer, MATERIALS } from './core/materials.js';
import {
  createDoc,
  createPathObject,
  createTextObject,
  createImageObject,
  normalizeDoc,
  serializeProject,
  parseProject,
  exportSvg,
  downloadText,
  uid,
  LAYER_COLORS,
  defaultSettings,
} from './core/project.js';
import {
  bboxOfSubs,
  mergeBoxes,
  objectBBox,
  selectionBBox,
  pointInRing,
  transformSubs,
  groupRings,
  hitObject,
  subsToSvgPath,
} from './core/geometry.js';
import { IDENTITY, apply, invert, multiply, rotation, scaling, translation, matrixAngle } from './core/matrix.js';
import { shapeSubs } from './core/shapes.js';
import { renderText } from './core/text.js';
import {
  ensureCurve,
  subAnchors,
  rebake,
  splitCurveSegment,
  smoothAnchors,
  straightenAnchors,
  curveSegmentInfo,
} from './core/bezier.js';
import { importSvg } from './core/svg.js';
import { importDxf } from './core/dxf.js';
import { importHpgl } from './core/hpgl.js';
import { importEps } from './core/eps.js';
import { offsetSubs } from './core/offset.js';
import { booleanObjects } from './core/boolean.js';
import { buildPlan, serializePlan, formatTime, planBBox } from './core/gcode.js';
import { rasterizeImageObject, rasterPreview, loadImage, IMAGE_PROFILES } from './core/image.js';
import { pdfToImages, pdfPageCount, base64ToBytes, looksLikePdf } from './core/pdf.js';
import { openModal, confirmDialog, toast, escapeHtml, anyModalOpen } from './dialogs.js';
import { LaserSerial } from './serial.js';
import { createPowerSpeedCalibrationDoc, createKerfTestDoc } from './core/calibration.js';
import { postprocessGcode, POSTPROCESSORS } from './core/postprocess.js';
import { analyzeJobSafety } from './core/safety.js';
import { nestGrid, nestPolygons, calculateUtilization } from './core/cutting.js';
import { parseCsv, expandTemplate } from './core/data.js';
import { traceBinaryContours, simplifyContour } from './core/vectorize.js';
import { MACHINE_PROFILES, machineProfileById, applyMachineProfile } from './core/machine.js';
import { fitAffineHomography, transformCameraPoint } from './core/camera.js';
import { createPluginApi } from './core/plugins.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const PX_PER_MM_100 = 96 / 25.4;
const AUTOSAVE_KEY = 'luch.autosave.v1';

const TOOLS = [
  { id: 'select', label: 'Выбор', key: 'V', icon: 'cursor' },
  { id: 'node', label: 'Узлы', key: 'N', icon: 'nodes' },
  { id: 'rect', label: 'Прямоугольник', key: '⇧R', icon: 'rect' },
  { id: 'ellipse', label: 'Эллипс', key: '⇧E', icon: 'ellipse' },
  { id: 'star', label: 'Звезда', key: 'S', icon: 'star' },
  { id: 'line', label: 'Линия', key: 'L', icon: 'line' },
  { id: 'pen', label: 'Перо', key: 'P', icon: 'pen' },
  { id: 'text', label: 'Текст', key: 'T', icon: 'type' },
  { id: 'image', label: 'Картинка', key: 'I', icon: 'image' },
  { id: 'offset', label: 'Контур', key: 'O', icon: 'offset' },
  { id: 'measure', label: 'Линейка', key: 'M', icon: 'ruler' },
];

const TOOL_LABEL = Object.fromEntries(TOOLS.map((tool) => [tool.id, tool.label]));
const params = new URLSearchParams(location.search);
const isFresh = params.has('fresh');

function loadAutosave() {
  if (isFresh) return null;
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data?.doc || !data.savedAt) return null;
    if (Date.now() - Date.parse(data.savedAt) > 1000 * 60 * 60 * 24 * 45) return null;
    return normalizeDoc(data.doc);
  } catch {
    return null;
  }
}

const restored = loadAutosave();
const S = {
  doc: restored || createDoc(),
  tool: 'select',
  transformMode: 'all',
  camera: { visible: false, dataUrl: null, homography: null, opacity: 0.35, image: null },
  selection: [],
  activeLayerId: (restored || null)?.layers?.[0]?.id || 'layer_cut',
  view: { scale: 2.2, ox: 120, oy: 360, initialized: false, autoFit: true },
  history: { undo: [], redo: [] },
  dirty: false,
  projectPath: null,
  snap: true,
  grid: true,
  pointer: { x: 0, y: 0, sx: 0, sy: 0, inside: false, bed: false },
  drag: null,
  pen: null,
  measure: null,
  nodeEdit: null,
  nodeDrag: null,
  nodeHover: null,
  spaceDown: false,
  hoverHandle: null,
  tab: 'props',
  plan: null,
  planVersion: 0,
  preview: {
    active: false,
    plan: null,
    timeline: [],
    total: 0,
    time: 0,
    index: 0,
    playing: false,
    speed: 10,
    donePaths: new Map(),
    dimPaths: new Map(),
    raf: 0,
    lastFrame: 0,
  },
  autoSaveTimer: 0,
  autoSaveFailed: false,
  clipboard: [],
  pasteCount: 0,
  deviceLogs: [],
  deviceProgress: null,
  deviceBusy: false,
  toastShown: false,
  toolOptions: { starPoints: 5, starInner: 0.45, cornerRadius: 0, sides: 6 },
};

if (!S.doc.layers.some((layer) => layer.id === S.activeLayerId)) S.activeLayerId = S.doc.layers[0]?.id;

const serial = new LaserSerial({
  onState: (payload) => handleDeviceState(payload),
  onLog: (kind, text) => appendDeviceLog(kind, text),
  onStatus: (status) => handleDeviceStatus(status),
  onProgress: (progress) => handleDeviceProgress(progress),
});

// ── Утилиты ─────────────────────────────────────────────────
function layerById(id) {
  return S.doc.layers.find((layer) => layer.id === id) || null;
}
function activeLayer() {
  return layerById(S.activeLayerId) || S.doc.layers[0];
}
function selectedObjects() {
  const ids = new Set(S.selection);
  return S.doc.objects.filter((object) => ids.has(object.id));
}
function objectById(id) {
  return S.doc.objects.find((object) => object.id === id) || null;
}
function safeName(name, fallback = 'LUCH') {
  const cleaned = String(name || '').trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').slice(0, 80);
  return cleaned || fallback;
}
function cloneDoc() {
  return structuredClone(S.doc);
}
function markDirty() {
  S.dirty = true;
  $('#doc-dirty')?.classList.add('on');
  scheduleAutosave();
}
function updateDirtyUi() {
  $('#doc-dirty')?.classList.toggle('on', S.dirty);
}
function commitDoc(label, mutate, options = {}) {
  const before = cloneDoc();
  const result = mutate();
  if (result === false) return false;
  pushUndo(before, label);
  afterChange(options);
  return true;
}
function pushUndo(before, label = '') {
  S.history.undo.push({ doc: before, label });
  if (S.history.undo.length > 60) S.history.undo.shift();
  S.history.redo = [];
  S.dirty = true;
  updateDirtyUi();
}
function afterChange(options = {}) {
  S.plan = null;
  S.planVersion++;
  if (S.preview.active) closePreview();
  if (options.canvasOnly) {
    updateSelectionReadout();
    updateStatus();
    requestDraw();
    return;
  }
  renderAll();
  scheduleAutosave();
  markDirty();
}
function scheduleAutosave() {
  clearTimeout(S.autoSaveTimer);
  S.autoSaveTimer = setTimeout(() => {
    if (S.autoSaveFailed) return;
    try {
      localStorage.setItem(
        AUTOSAVE_KEY,
        JSON.stringify({ savedAt: new Date().toISOString(), doc: S.doc }),
      );
    } catch {
      S.autoSaveFailed = true;
      toast('Автосохранение недоступно', 'error', 'В макете слишком большие изображения для локального хранилища. Сохраните проект в файл.');
    }
  }, 700);
}
function undo() {
  const entry = S.history.undo.pop();
  if (!entry) return;
  S.history.redo.push({ doc: cloneDoc(), label: entry.label });
  S.doc = normalizeDoc(entry.doc);
  if (!S.doc.layers.some((layer) => layer.id === S.activeLayerId)) S.activeLayerId = S.doc.layers[0].id;
  S.selection = S.selection.filter((id) => S.doc.objects.some((object) => object.id === id));
  S.nodeEdit = null;
  S.nodeDrag = null;
  S.dirty = true;
  S.plan = null;
  if (S.preview.active) closePreview();
  renderAll();
  updateDirtyUi();
  toast(`Отменено${entry.label ? `: ${entry.label}` : ''}`, 'info');
}
function redo() {
  const entry = S.history.redo.pop();
  if (!entry) return;
  S.history.undo.push({ doc: cloneDoc(), label: entry.label });
  S.doc = normalizeDoc(entry.doc);
  if (!S.doc.layers.some((layer) => layer.id === S.activeLayerId)) S.activeLayerId = S.doc.layers[0].id;
  S.selection = S.selection.filter((id) => S.doc.objects.some((object) => object.id === id));
  S.nodeEdit = null;
  S.nodeDrag = null;
  S.dirty = true;
  S.plan = null;
  renderAll();
  updateDirtyUi();
}
function select(ids, additive = false) {
  const list = [...new Set(ids)].filter((id) => objectById(id));
  S.selection = additive ? [...new Set([...S.selection, ...list])] : list;
  syncNodeEditToSelection();
  renderSelectionUi();
  requestDraw();
  updateStatus();
}
function toggleSelect(id) {
  if (S.selection.includes(id)) S.selection = S.selection.filter((value) => value !== id);
  else S.selection.push(id);
  syncNodeEditToSelection();
  renderSelectionUi();
  requestDraw();
}
function clearSelection() {
  if (!S.selection.length) return;
  S.selection = [];
  S.nodeEdit = null;
  renderSelectionUi();
  requestDraw();
  updateStatus();
}
function setActiveLayer(id, openTab = false) {
  S.activeLayerId = id;
  if (!S.doc.layers.some((layer) => layer.id === id)) S.activeLayerId = S.doc.layers[0]?.id;
  renderLayers();
  updateChips();
  if (openTab) setTab('layer');
  else if (S.tab === 'layer') renderRight();
  requestDraw();
}
function matrixOrigin(object) {
  return [object.m[4], object.m[5]];
}
function worldBBoxOfObject(object) {
  return objectBBox(object);
}
function hexToRgba(hex, alpha) {
  const value = String(hex || '#FF8A3D').replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r || 0}, ${g || 0}, ${b || 0}, ${alpha})`;
}
function downloadIfBrowser(text, name) {
  downloadText(text, name);
}
function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

// ── Канвас ──────────────────────────────────────────────────
const canvas = $('#view');
const ctx = canvas.getContext('2d');
const canvasWrap = $('#canvas-wrap');
const RULER = 30;
let CW = 0;
let CH = 0;
let DPR = 1;
let drawPending = false;
const imageCache = new Map();

function resizeCanvas() {
  const rect = canvasWrap.getBoundingClientRect();
  DPR = Math.min(2.5, window.devicePixelRatio || 1);
  CW = Math.max(1, rect.width);
  CH = Math.max(1, rect.height);
  canvas.width = Math.round(CW * DPR);
  canvas.height = Math.round(CH * DPR);
  if (!S.view.initialized) fitView(false);
  else if (S.view.autoFit) fitView(false);
  requestDraw();
}

function fitView(animate = false) {
  const availW = Math.max(80, CW - RULER - 80);
  const availH = Math.max(80, CH - RULER - 80);
  const scale = clamp(Math.min(availW / Math.max(1, S.doc.w), availH / Math.max(1, S.doc.h)), 0.15, 60);
  const ox = RULER + 40 + (availW - S.doc.w * scale) / 2;
  const oy = RULER + 40 + (availH - S.doc.h * scale) / 2 + S.doc.h * scale;
  S.view.autoFit = true;
  if (animate) {
    const start = { ...S.view };
    const end = { scale, ox, oy };
    const t0 = performance.now();
    const step = () => {
      const t = Math.min(1, (performance.now() - t0) / 220);
      const e = 1 - Math.pow(1 - t, 3);
      S.view.scale = start.scale + (end.scale - start.scale) * e;
      S.view.ox = start.ox + (end.ox - start.ox) * e;
      S.view.oy = start.oy + (end.oy - start.oy) * e;
      requestDraw();
      updateZoomUi();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  } else {
    S.view = { ...S.view, scale, ox, oy, initialized: true };
    updateZoomUi();
    requestDraw();
  }
}

function zoomAt(sx, sy, factor) {
  const newScale = clamp(S.view.scale * factor, 0.12, 80);
  const k = newScale / S.view.scale;
  S.view.ox = sx - (sx - S.view.ox) * k;
  S.view.oy = sy - (sy - S.view.oy) * k;
  S.view.scale = newScale;
  S.view.autoFit = false;
  updateZoomUi();
  requestDraw();
}
function setZoom100() {
  const center = worldToScreen(S.doc.w / 2, S.doc.h / 2);
  const target = PX_PER_MM_100;
  zoomAt(center.x, center.y, target / S.view.scale);
}
function worldToScreen(x, y) {
  return { x: S.view.ox + x * S.view.scale, y: S.view.oy - y * S.view.scale };
}
function screenToWorld(sx, sy) {
  return { x: (sx - S.view.ox) / S.view.scale, y: (S.view.oy - sy) / S.view.scale };
}
function eventPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}
function requestDraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(() => {
    drawPending = false;
    drawScene();
  });
}
function niceStep(scale, minPx = 58) {
  const target = minPx / scale;
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(1e-6, target))));
  const norm = target / pow;
  const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return mult * pow;
}
function resetTransform() {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
function bedScreenRect() {
  const bottomLeft = worldToScreen(0, 0);
  const topRight = worldToScreen(S.doc.w, S.doc.h);
  return {
    x: bottomLeft.x,
    y: topRight.y,
    w: topRight.x - bottomLeft.x,
    h: bottomLeft.y - topRight.y,
  };
}

function triangleAffine(s0, s1, s2, d0, d1, d2) {
  const denominator = s0[0] * (s1[1] - s2[1]) + s1[0] * (s2[1] - s0[1]) + s2[0] * (s0[1] - s1[1]);
  if (Math.abs(denominator) < 1e-9) return null;
  const a = (d0[0] * (s1[1] - s2[1]) + d1[0] * (s2[1] - s0[1]) + d2[0] * (s0[1] - s1[1])) / denominator;
  const c = (d0[0] * (s2[0] - s1[0]) + d1[0] * (s0[0] - s2[0]) + d2[0] * (s1[0] - s0[0])) / denominator;
  const e = (d0[0] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[0] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[0] * (s0[0] * s1[1] - s1[0] * s0[1])) / denominator;
  const b = (d0[1] * (s1[1] - s2[1]) + d1[1] * (s2[1] - s0[1]) + d2[1] * (s0[1] - s1[1])) / denominator;
  const d = (d0[1] * (s2[0] - s1[0]) + d1[1] * (s0[0] - s2[0]) + d2[1] * (s1[0] - s0[0])) / denominator;
  const f = (d0[1] * (s1[0] * s2[1] - s2[0] * s1[1]) + d1[1] * (s2[0] * s0[1] - s0[0] * s2[1]) + d2[1] * (s0[0] * s1[1] - s1[0] * s0[1])) / denominator;
  return [a, b, c, d, e, f];
}

function drawCameraOverlay() {
  const camera = S.camera;
  if (!camera?.image || !camera.homography) return;
  const image = camera.image;
  const steps = 10;
  const project = (x, y) => transformCameraPoint([x, y], camera.homography);
  ctx.save();
  ctx.setTransform(DPR * S.view.scale, 0, 0, -DPR * S.view.scale, DPR * S.view.ox, DPR * S.view.oy);
  ctx.beginPath();
  ctx.rect(0, 0, S.doc.w, S.doc.h);
  ctx.clip();
  ctx.globalAlpha = Math.max(0.05, Math.min(0.9, camera.opacity ?? 0.35));
  const drawTriangle = (source, destination) => {
    const matrix = triangleAffine(source[0], source[1], source[2], destination[0], destination[1], destination[2]);
    if (!matrix) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(destination[0][0], destination[0][1]);
    ctx.lineTo(destination[1][0], destination[1][1]);
    ctx.lineTo(destination[2][0], destination[2][1]);
    ctx.closePath();
    ctx.clip();
    ctx.transform(...matrix);
    ctx.drawImage(image, 0, 0);
    ctx.restore();
  };
  for (let row = 0; row < steps; row++) {
    for (let col = 0; col < steps; col++) {
      const u0 = (col / steps) * image.naturalWidth;
      const u1 = ((col + 1) / steps) * image.naturalWidth;
      const v0 = (row / steps) * image.naturalHeight;
      const v1 = ((row + 1) / steps) * image.naturalHeight;
      const s00 = [u0, v0];
      const s10 = [u1, v0];
      const s11 = [u1, v1];
      const s01 = [u0, v1];
      const d00 = project(u0, v0);
      const d10 = project(u1, v0);
      const d11 = project(u1, v1);
      const d01 = project(u0, v1);
      if (!d00 || !d10 || !d11 || !d01) continue;
      drawTriangle([s00, s10, s11], [d00, d10, d11]);
      drawTriangle([s00, s11, s01], [d00, d11, d01]);
    }
  }
  ctx.restore();
}

function drawScene() {
  resetTransform();
  ctx.clearRect(0, 0, CW, CH);
  const bg = ctx.createLinearGradient(0, 0, CW, CH);
  bg.addColorStop(0, '#0a0d12');
  bg.addColorStop(0.55, '#0b0e13');
  bg.addColorStop(1, '#080a0e');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CW, CH);

  drawBed();
  if (S.camera.visible) drawCameraOverlay();
  drawGrid();
  if (S.preview.active) drawPreview();
  else {
    drawObjects();
    drawMeasure();
    drawPenPreview();
    drawCreationPreview();
    drawSelection();
    drawNodeEditor();
    drawMarquee();
  }
  drawRulers();
  drawCursorGuides();
  drawBedBadge();
}

function drawBed() {
  const rect = bedScreenRect();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,.55)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 8;
  ctx.fillStyle = '#13171f';
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.restore();
  ctx.fillStyle = 'rgba(255, 157, 46, .025)';
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.strokeStyle = '#2b3342';
  ctx.lineWidth = 1;
  ctx.strokeRect(Math.round(rect.x) + 0.5, Math.round(rect.y) + 0.5, Math.round(rect.w), Math.round(rect.h));
  // уголки
  const len = Math.min(18, rect.w / 5, rect.h / 5);
  ctx.strokeStyle = 'rgba(255,157,46,.5)';
  ctx.lineWidth = 1.4;
  const corners = [
    [rect.x, rect.y, 1, 1],
    [rect.x + rect.w, rect.y, -1, 1],
    [rect.x, rect.y + rect.h, 1, -1],
    [rect.x + rect.w, rect.y + rect.h, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x + sx * len, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * len);
    ctx.stroke();
  }
}

function drawGrid() {
  if (!S.grid) return;
  const rect = bedScreenRect();
  let step = Math.max(0.5, Number(S.doc.settings.snap) || 1);
  while (step * S.view.scale < 7) step *= 2;
  const startX = Math.ceil(0 / step) * step;
  const startY = Math.ceil(0 / step) * step;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();
  for (let x = startX; x <= S.doc.w + 1e-6; x += step) {
    const sx = worldToScreen(x, 0).x;
    const major = Math.abs(x / (step * 10) - Math.round(x / (step * 10))) < 1e-6;
    ctx.strokeStyle = major ? '#222a36' : '#1a202a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(sx) + 0.5, rect.y);
    ctx.lineTo(Math.round(sx) + 0.5, rect.y + rect.h);
    ctx.stroke();
  }
  for (let y = startY; y <= S.doc.h + 1e-6; y += step) {
    const sy = worldToScreen(0, y).y;
    const major = Math.abs(y / (step * 10) - Math.round(y / (step * 10))) < 1e-6;
    ctx.strokeStyle = major ? '#222a36' : '#1a202a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(rect.x, Math.round(sy) + 0.5);
    ctx.lineTo(rect.x + rect.w, Math.round(sy) + 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

function objWorldSubs(object) {
  return object.subs.map((subpath) => ({
    closed: subpath.closed,
    pts: subpath.pts.map(([x, y]) => apply(object.m, x, y)),
  }));
}

function pathToScreenPath(subs, objectM = IDENTITY) {
  const path = new Path2D();
  for (const subpath of subs) {
    const pts = subpath.pts;
    for (let i = 0; i < pts.length; i++) {
      const [wx, wy] = apply(objectM, pts[i][0], pts[i][1]);
      const p = worldToScreen(wx, wy);
      if (i === 0) path.moveTo(p.x, p.y);
      else path.lineTo(p.x, p.y);
    }
    if (subpath.closed) path.closePath();
  }
  return path;
}

function drawObjects() {
  const selected = new Set(S.selection);
  for (const object of S.doc.objects) {
    if (object.hidden) continue;
    const layer = layerById(object.layerId);
    if (!layer || layer.visible === false) continue;
    const opacity = layer.output === false ? 0.38 : 1;
    if (object.type === 'image') {
      drawImageObject(object, layer, opacity);
      continue;
    }
    if (!object.subs?.length) continue;
    const path = pathToScreenPath(object.subs, object.m);
    const isSelected = selected.has(object.id);
    if (layer.mode === 'fill') {
      ctx.save();
      ctx.globalAlpha = 0.05 * opacity;
      ctx.fillStyle = layer.color;
      ctx.fill(path, 'evenodd');
      ctx.restore();
    }
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = isSelected ? '#ffffff' : layer.color;
    ctx.lineWidth = isSelected ? 2 : 1.25;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if (isSelected) {
      ctx.shadowColor = hexToRgba(layer.color, 0.8);
      ctx.shadowBlur = 9;
    }
    ctx.stroke(path);
    ctx.restore();
  }
}

function drawImageObject(object, layer, opacity) {
  const screen = [];
  const corners = [[0, 0], [object.w, 0], [object.w, object.h], [0, object.h]];
  for (const [x, y] of corners) {
    const [wx, wy] = apply(object.m, x, y);
    screen.push(worldToScreen(wx, wy));
  }
  const selected = S.selection.includes(object.id);
  const img = imageCache.get(object.id);
  ctx.save();
  if (img) {
    const m = object.m;
    const view = [S.view.scale, 0, 0, -S.view.scale, S.view.ox, S.view.oy];
    const c = multiply(view, m);
    ctx.setTransform(DPR * c[0], DPR * c[1], DPR * c[2], DPR * c[3], DPR * c[4], DPR * c[5]);
    ctx.transform(1, 0, 0, -1, 0, object.h);
    ctx.globalAlpha = opacity;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, object.w, object.h);
  } else {
    ctx.beginPath();
    ctx.moveTo(screen[0].x, screen[0].y);
    for (let i = 1; i < screen.length; i++) ctx.lineTo(screen[i].x, screen[i].y);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,255,255,.035)';
    ctx.fill();
    ensureImage(object);
  }
  resetTransform();
  const path = new Path2D();
  path.moveTo(screen[0].x, screen[0].y);
  for (let i = 1; i < screen.length; i++) path.lineTo(screen[i].x, screen[i].y);
  path.closePath();
  ctx.strokeStyle = selected ? '#fff' : hexToRgba(layer.color, 0.75);
  ctx.lineWidth = selected ? 2 : 1.1;
  ctx.stroke(path);
  ctx.fillStyle = hexToRgba(layer.color, 0.9);
  ctx.font = '9px "Segoe UI", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('IMG', screen[0].x + 4, screen[0].y + 12);
  ctx.restore();
  resetTransform();
}

async function ensureImage(object) {
  if (imageCache.has(object.id)) return imageCache.get(object.id);
  try {
    const img = await loadImage(object.src);
    imageCache.set(object.id, img);
    requestDraw();
    return img;
  } catch {
    return null;
  }
}

function drawRulers() {
  const bed = bedScreenRect();
  ctx.save();
  ctx.fillStyle = 'rgba(10, 13, 18, .96)';
  ctx.fillRect(0, 0, CW, RULER);
  ctx.fillRect(0, 0, RULER, CH);
  ctx.strokeStyle = '#1b222c';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, RULER + 0.5);
  ctx.lineTo(CW, RULER + 0.5);
  ctx.moveTo(RULER + 0.5, 0);
  ctx.lineTo(RULER + 0.5, CH);
  ctx.stroke();

  const step = niceStep(S.view.scale, 64);
  const minor = step / 5;
  ctx.font = '9px "Segoe UI", sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  const maxX = Math.ceil((CW - S.view.ox) / S.view.scale);
  const startX = Math.floor((-S.view.ox) / S.view.scale);
  for (let x = startX; x <= maxX; x++) {
    const px = Math.round(worldToScreen(x, 0).x) + 0.5;
    if (px < RULER) continue;
    const isMajor = Math.abs(x / step - Math.round(x / step)) < 1e-6;
    const isMinor = Math.abs(x / minor - Math.round(x / minor)) < 1e-6;
    if (!isMajor && !isMinor) continue;
    const h = isMajor ? 10 : 5;
    ctx.strokeStyle = isMajor ? '#576273' : '#2c3542';
    ctx.beginPath();
    ctx.moveTo(px, RULER - h);
    ctx.lineTo(px, RULER);
    ctx.stroke();
    if (isMajor) {
      ctx.fillStyle = x === 0 ? '#ffb45c' : '#6d7889';
      ctx.fillText(formatRuler(x), px, 4);
    }
  }

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const maxY = Math.ceil((S.view.oy - RULER) / S.view.scale);
  const startY = Math.floor((S.view.oy - CH) / S.view.scale);
  for (let y = startY; y <= maxY; y++) {
    const py = Math.round(worldToScreen(0, y).y) + 0.5;
    if (py < RULER) continue;
    const isMajor = Math.abs(y / step - Math.round(y / step)) < 1e-6;
    const isMinor = Math.abs(y / minor - Math.round(y / minor)) < 1e-6;
    if (!isMajor && !isMinor) continue;
    const w = isMajor ? 10 : 5;
    ctx.strokeStyle = isMajor ? '#576273' : '#2c3542';
    ctx.beginPath();
    ctx.moveTo(RULER - w, py);
    ctx.lineTo(RULER, py);
    ctx.stroke();
    if (isMajor) {
      ctx.fillStyle = y === 0 ? '#ffb45c' : '#6d7889';
      ctx.fillText(formatRuler(y), RULER - 13, py);
    }
  }
  ctx.restore();
}

function formatRuler(value) {
  if (Math.abs(value) < 1e-9) return '0';
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function drawCursorGuides() {
  if (!S.pointer.inside) return;
  const x = Math.round(S.pointer.sx) + 0.5;
  const y = Math.round(S.pointer.sy) + 0.5;
  ctx.save();
  ctx.strokeStyle = 'rgba(90, 209, 255, .16)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 4]);
  ctx.beginPath();
  ctx.moveTo(x, RULER);
  ctx.lineTo(x, Math.max(RULER, CH - 1));
  ctx.moveTo(RULER, y);
  ctx.lineTo(Math.max(RULER, CW - 1), y);
  ctx.stroke();
  ctx.setLineDash([]);
  // метки на линейках
  if (S.pointer.bed) {
    ctx.fillStyle = 'rgba(255, 180, 92, .9)';
    ctx.fillRect(x - 1, 0, 2, RULER);
    ctx.fillRect(0, y - 1, RULER, 2);
  }
  ctx.restore();
}

function drawBedBadge() {
  const bed = bedScreenRect();
  if (bed.w < 20) return;
  ctx.save();
  ctx.font = '9px "Segoe UI", sans-serif';
  ctx.fillStyle = '#495363';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`${S.doc.w} × ${S.doc.h} мм`, bed.x + 6, bed.y + bed.h + 6);
  if (S.preview.active) {
    ctx.fillStyle = '#ffb45c';
    ctx.textAlign = 'right';
    ctx.fillText('ПРЕДПРОСМОТР', bed.x + bed.w - 6, bed.y + bed.h + 6);
  }
  ctx.restore();
}

// ── Выделение, ручки, превью ────────────────────────────────
function selectionHandles(bbox) {
  if (!bbox) return null;
  const nw = worldToScreen(bbox.minX, bbox.maxY);
  const ne = worldToScreen(bbox.maxX, bbox.maxY);
  const se = worldToScreen(bbox.maxX, bbox.minY);
  const sw = worldToScreen(bbox.minX, bbox.minY);
  const n = { x: (nw.x + ne.x) / 2, y: nw.y };
  const s = { x: (sw.x + se.x) / 2, y: sw.y };
  const e = { x: (ne.x + se.x) / 2, y: (ne.y + se.y) / 2 };
  const w = { x: (nw.x + sw.x) / 2, y: (nw.y + sw.y) / 2 };
  const rotate = { x: n.x, y: n.y - 26 };
  return { nw, n, ne, e, se, s, sw, w, rotate };
}

function selectionHandleSet() {
  if (S.transformMode === 'move') return [];
  if (S.transformMode === 'rotate') return ['rotate'];
  if (S.transformMode === 'scale') return ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  return ['rotate', 'nw', 'ne', 'se', 'sw', 'n', 'e', 's', 'w'];
}

function drawSelection() {
  if (S.nodeEdit || !S.selection.length) return;
  const bbox = selectionBBox(S.doc.objects, S.selection);
  if (!bbox) return;
  const handles = selectionHandles(bbox);
  const nw = handles.nw;
  const se = handles.se;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 157, 46, .9)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(nw.x, nw.y, se.x - nw.x, se.y - nw.y);
  ctx.setLineDash([]);
  if (S.transformMode !== 'move') {
    ctx.strokeStyle = 'rgba(255, 157, 46, .5)';
    ctx.beginPath();
    ctx.moveTo(handles.n.x, handles.n.y);
    ctx.lineTo(handles.rotate.x, handles.rotate.y);
    ctx.stroke();
  }
  ctx.fillStyle = '#12161e';
  ctx.strokeStyle = '#ffb45c';
  ctx.lineWidth = 1.2;
  const allowed = selectionHandleSet();
  for (const key of allowed) {
    if (key === 'rotate') continue;
    const p = handles[key];
    const size = 6;
    ctx.beginPath();
    ctx.rect(Math.round(p.x - size / 2) + 0.5, Math.round(p.y - size / 2) + 0.5, size, size);
    ctx.fill();
    ctx.stroke();
  }
  if (allowed.includes('rotate')) {
    ctx.beginPath();
    ctx.arc(handles.rotate.x, handles.rotate.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

// ── Узловое редактирование ──────────────────────────────────
function nodeKey(si, pi) {
  return `${si}:${pi}`;
}
function parseNodeKey(key) {
  const [si, pi] = key.split(':').map(Number);
  return { si, pi };
}
function nodeEditObject() {
  return S.nodeEdit ? objectById(S.nodeEdit.objectId) : null;
}
function syncNodeEditToSelection() {
  if (S.tool !== 'node') {
    S.nodeEdit = null;
    return;
  }
  if (S.selection.length !== 1) {
    S.nodeEdit = null;
    return;
  }
  const object = objectById(S.selection[0]);
  if (!object || object.type === 'image' || object.type === 'text' || !object.subs?.length) {
    S.nodeEdit = null;
    return;
  }
  if (!S.nodeEdit || S.nodeEdit.objectId !== object.id) {
    S.nodeEdit = { objectId: object.id, selected: new Set() };
  }
}
function enterNodeEdit(object = null) {
  let target = object;
  if (!target && S.selection.length === 1) target = objectById(S.selection[0]);
  if (!target) {
    toast('Выделите контур для редактирования узлов', 'info');
    return false;
  }
  if (target.type === 'image') {
    toast('У изображения нет узлов', 'info');
    return false;
  }
  if (target.type === 'text') {
    convertTextToPath(target);
    toast('Текст преобразован в контур — теперь можно править узлы', 'info');
  }
  S.selection = [target.id];
  S.nodeEdit = { objectId: target.id, selected: new Set() };
  renderSelectionUi();
  requestDraw();
  return true;
}
function nodeScreenPoints(object) {
  const result = [];
  object.subs.forEach((subpath, si) => {
    const anchors = subAnchors(subpath);
    anchors.forEach(([x, y], pi) => {
      const [wx, wy] = apply(object.m, x, y);
      result.push({ si, pi, key: nodeKey(si, pi), screen: worldToScreen(wx, wy), world: { x: wx, y: wy } });
    });
  });
  return result;
}
function nodeAtScreen(sx, sy) {
  const object = nodeEditObject();
  if (!object) return null;
  let best = null;
  let bestDistance = 8;
  for (const node of nodeScreenPoints(object)) {
    const distance = Math.hypot(node.screen.x - sx, node.screen.y - sy);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = node;
    }
  }
  return best;
}
function segmentAtScreen(sx, sy) {
  const object = nodeEditObject();
  if (!object) return null;
  let best = null;
  let bestDistance = 8;
  object.subs.forEach((subpath, si) => {
    if (subpath.curve?.anchors?.length) {
      const count = subpath.closed ? subpath.curve.anchors.length : subpath.curve.anchors.length - 1;
      for (let index = 0; index < count; index++) {
        const controls = curveSegmentInfo(subpath, index);
        if (!controls) continue;
        let prev = null;
        for (let step = 0; step <= 24; step++) {
          const t = step / 24;
          const u = 1 - t;
          const px = u * u * u * controls.p0[0] + 3 * u * u * t * controls.p1[0] + 3 * u * t * t * controls.p2[0] + t * t * t * controls.p3[0];
          const py = u * u * u * controls.p0[1] + 3 * u * u * t * controls.p1[1] + 3 * u * t * t * controls.p2[1] + t * t * t * controls.p3[1];
          const [wx, wy] = apply(object.m, px, py);
          const current = worldToScreen(wx, wy);
          if (prev) {
            const dx = current.x - prev.screen.x;
            const dy = current.y - prev.screen.y;
            const len2 = dx * dx + dy * dy;
            if (len2 > 1e-9) {
              let localT = ((sx - prev.screen.x) * dx + (sy - prev.screen.y) * dy) / len2;
              localT = Math.max(0, Math.min(1, localT));
              const nx = prev.screen.x + localT * dx;
              const ny = prev.screen.y + localT * dy;
              const distance = Math.hypot(nx - sx, ny - sy);
              if (distance < bestDistance) {
                bestDistance = distance;
                const tt = (prev.t + (t - prev.t) * localT);
                const point = [prev.point[0] + (px - prev.point[0]) * localT, prev.point[1] + (py - prev.point[1]) * localT];
                best = {
                  si,
                  index,
                  t: tt,
                  curve: true,
                  world: { x: apply(object.m, point[0], point[1])[0], y: apply(object.m, point[0], point[1])[1] },
                  screen: { x: nx, y: ny },
                  local: point,
                };
              }
            }
          }
          prev = { screen: current, t, point: [px, py] };
        }
      }
      return;
    }
    const count = subpath.closed ? subpath.pts.length : subpath.pts.length - 1;
    for (let index = 0; index < count; index++) {
      const a = subpath.pts[index];
      const b = subpath.pts[(index + 1) % subpath.pts.length];
      const [ax, ay] = apply(object.m, a[0], a[1]);
      const [bx, by] = apply(object.m, b[0], b[1]);
      const pa = worldToScreen(ax, ay);
      const pb = worldToScreen(bx, by);
      const dx = pb.x - pa.x;
      const dy = pb.y - pa.y;
      const len2 = dx * dx + dy * dy;
      if (len2 < 1e-9) continue;
      let t = ((sx - pa.x) * dx + (sy - pa.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = pa.x + t * dx;
      const py = pa.y + t * dy;
      const distance = Math.hypot(px - sx, py - sy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { si, index, t, world: { x: ax + (bx - ax) * t, y: ay + (by - ay) * t }, screen: { x: px, y: py }, curve: false };
      }
    }
  });
  return best;
}
function drawNodeEditor() {
  const object = nodeEditObject();
  if (!object) return;
  const selected = S.nodeEdit.selected;
  ctx.save();
  for (let si = 0; si < object.subs.length; si++) {
    const subpath = object.subs[si];
    const anchors = subAnchors(subpath);
    const screen = subpath.pts.map(([x, y]) => {
      const [wx, wy] = apply(object.m, x, y);
      return worldToScreen(wx, wy);
    });
    ctx.beginPath();
    screen.forEach((p, index) => (index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (subpath.closed) ctx.closePath();
    ctx.strokeStyle = 'rgba(90, 209, 255, .55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Управляющие точки Безье для выбранных узлов.
    if (subpath.curve) {
      for (const key of selected) {
        const { si: selectedSi, pi } = parseNodeKey(key);
        if (selectedSi !== si) continue;
        const anchor = anchors[pi];
        if (!anchor) continue;
        const handle = subpath.curve.handles[pi];
        if (!handle) continue;
        const anchorWorld = apply(object.m, anchor[0], anchor[1]);
        const anchorScreen = worldToScreen(anchorWorld[0], anchorWorld[1]);
        for (const type of ['in', 'out']) {
          const offset = handle[type];
          if (!offset || (!offset[0] && !offset[1])) continue;
          const controlWorld = apply(object.m, anchor[0] + offset[0], anchor[1] + offset[1]);
          const controlScreen = worldToScreen(controlWorld[0], controlWorld[1]);
          ctx.strokeStyle = type === 'in' ? 'rgba(90, 209, 255, .8)' : 'rgba(255, 157, 46, .85)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(anchorScreen.x, anchorScreen.y);
          ctx.lineTo(controlScreen.x, controlScreen.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(controlScreen.x, controlScreen.y, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = type === 'in' ? '#5ad1ff' : '#ff9d2e';
          ctx.fill();
          ctx.strokeStyle = 'rgba(10,14,20,.9)';
          ctx.stroke();
        }
      }
    }

    for (let pi = 0; pi < anchors.length; pi++) {
      const [wx, wy] = apply(object.m, anchors[pi][0], anchors[pi][1]);
      const p = worldToScreen(wx, wy);
      const key = nodeKey(si, pi);
      const isSelected = selected.has(key);
      const isStart = pi === 0;
      const size = isSelected ? 8 : 6;
      ctx.fillStyle = isSelected ? '#ff9d2e' : isStart ? '#1e3b4c' : '#12161e';
      ctx.strokeStyle = isSelected ? '#ffe0aa' : '#5ad1ff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      if (isStart) {
        ctx.moveTo(p.x, p.y - size);
        ctx.lineTo(p.x + size, p.y);
        ctx.lineTo(p.x, p.y + size);
        ctx.lineTo(p.x - size, p.y);
        ctx.closePath();
      } else {
        ctx.rect(p.x - size / 2, p.y - size / 2, size, size);
      }
      ctx.fill();
      ctx.stroke();
    }
  }
  const hover = S.nodeHover;
  if (hover?.type === 'segment') {
    ctx.beginPath();
    ctx.arc(hover.screen.x, hover.screen.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 157, 46, .8)';
    ctx.fill();
  } else if (hover?.type === 'handle') {
    ctx.beginPath();
    ctx.arc(hover.screen.x, hover.screen.y, 5, 0, Math.PI * 2);
    ctx.strokeStyle = '#fff1d6';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}
function toggleNodeSelection(key) {
  if (!S.nodeEdit) return;
  if (S.nodeEdit.selected.has(key)) S.nodeEdit.selected.delete(key);
  else S.nodeEdit.selected.add(key);
  requestDraw();
}
function nodeHandleAtScreen(sx, sy) {
  const object = nodeEditObject();
  if (!object || !S.nodeEdit) return null;
  let best = null;
  let bestDistance = 8;
  for (const key of S.nodeEdit.selected) {
    const { si, pi } = parseNodeKey(key);
    const subpath = object.subs[si];
    if (!subpath?.curve) continue;
    const anchor = subpath.curve.anchors[pi];
    const handle = subpath.curve.handles[pi];
    if (!anchor || !handle) continue;
    for (const type of ['in', 'out']) {
      const offset = handle[type];
      if (!offset || (!offset[0] && !offset[1])) continue;
      const [wx, wy] = apply(object.m, anchor[0] + offset[0], anchor[1] + offset[1]);
      const screen = worldToScreen(wx, wy);
      const distance = Math.hypot(screen.x - sx, screen.y - sy);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { si, pi, type, screen, key };
      }
    }
  }
  return best;
}

function beginNodeDrag(startWorld, screen, handleInfo = null) {
  const object = nodeEditObject();
  if (!object || !S.nodeEdit.selected.size) return;
  S.nodeDrag = {
    objectId: object.id,
    startWorld: { ...startWorld },
    startLocal: screenToLocal(object, startWorld),
    before: cloneDoc(),
    snapshot: object.subs.map((subpath) => subpath.pts.map((p) => p.slice())),
    anchorSnapshot: object.subs.map((subpath) => subAnchors(subpath).map((p) => p.slice())),
    handleSnapshot: object.subs.map((subpath) => (subpath.curve?.handles || []).map((handle) => ({ in: [...handle.in], out: [...handle.out] }))),
    keys: [...S.nodeEdit.selected],
    handle: handleInfo,
    changed: false,
  };
}
function screenToLocal(object, world) {
  const inv = invert(object.m);
  const [x, y] = apply(inv, world.x, world.y);
  return { x, y };
}
function updateNodeDrag(world, altKey, shiftKey = false) {
  const drag = S.nodeDrag;
  const object = nodeEditObject();
  if (!drag || !object || drag.objectId !== object.id) return;
  let target = { ...world };
  if (S.snap && !altKey) {
    const grid = Math.max(0.1, Number(S.doc.settings.snap) || 1);
    target = { x: Math.round(target.x / grid) * grid, y: Math.round(target.y / grid) * grid };
  }
  const local = screenToLocal(object, target);

  if (drag.handle) {
    const { si, pi, type } = drag.handle;
    const subpath = object.subs[si];
    if (!subpath?.curve) return;
    const anchor = subpath.curve.anchors[pi];
    if (!anchor) return;
    const offset = [local.x - anchor[0], local.y - anchor[1]];
    subpath.curve.handles[pi][type] = offset;
    if (shiftKey) {
      const opposite = type === 'in' ? 'out' : 'in';
      subpath.curve.handles[pi][opposite] = [-offset[0], -offset[1]];
    }
    rebake(subpath);
    drag.changed = Math.hypot(offset[0], offset[1]) > 1e-9;
    requestDraw();
    updateSelectionReadout();
    return;
  }

  const dx = local.x - drag.startLocal.x;
  const dy = local.y - drag.startLocal.y;
  for (const key of drag.keys) {
    const { si, pi } = parseNodeKey(key);
    const subpath = object.subs[si];
    const base = drag.anchorSnapshot[si]?.[pi];
    if (!subpath || !base) continue;
    const point = [base[0] + dx, base[1] + dy];
    if (subpath.curve) {
      subpath.curve.anchors[pi] = point;
      rebake(subpath);
    } else {
      subpath.pts[pi] = point;
    }
  }
  drag.changed = Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9;
  requestDraw();
  updateSelectionReadout();
}
function finishNodeDrag() {
  const drag = S.nodeDrag;
  S.nodeDrag = null;
  if (!drag) return;
  if (drag.changed) {
    pushUndo(drag.before, 'Редактирование узлов');
    afterChange();
  } else requestDraw();
}
function insertNodeAt(segment) {
  const object = nodeEditObject();
  if (!object || !segment) return;
  const subpath = object.subs[segment.si];
  if (!subpath) return;
  const before = cloneDoc();
  if (subpath.curve) {
    const result = splitCurveSegment(subpath, segment.index, segment.t);
    if (!result) return;
    pushUndo(before, 'Добавить узел');
    S.nodeEdit.selected = new Set([nodeKey(segment.si, result.index)]);
    afterChange();
    return;
  }
  const local = screenToLocal(object, segment.world);
  const insertAt = Math.min(segment.index + 1, subpath.pts.length);
  subpath.pts.splice(insertAt, 0, [local.x, local.y]);
  pushUndo(before, 'Добавить узел');
  S.nodeEdit.selected = new Set([nodeKey(segment.si, insertAt)]);
  afterChange();
}
function addNodeAfterSelected() {
  const object = nodeEditObject();
  if (!object || !S.nodeEdit?.selected.size) {
    toast('Выберите узел — новый будет вставлен после него', 'info');
    return;
  }
  const before = cloneDoc();
  const sorted = [...S.nodeEdit.selected]
    .map(parseNodeKey)
    .sort((a, b) => b.si - a.si || b.pi - a.pi);
  const newKeys = [];
  for (const { si, pi } of sorted) {
    const subpath = object.subs[si];
    if (!subpath) continue;
    if (subpath.curve) {
      const result = splitCurveSegment(subpath, pi, 0.5);
      if (result) newKeys.push(nodeKey(si, result.index));
      continue;
    }
    const nextIndex = subpath.closed ? (pi + 1) % subpath.pts.length : pi + 1;
    if (nextIndex >= subpath.pts.length) continue;
    const a = subpath.pts[pi];
    const b = subpath.pts[nextIndex];
    subpath.pts.splice(pi + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    newKeys.push(nodeKey(si, pi + 1));
  }
  if (!newKeys.length) {
    toast('Некуда вставлять узел', 'info');
    return;
  }
  pushUndo(before, 'Добавить узлы');
  S.nodeEdit.selected = new Set(newKeys);
  afterChange();
}
function deleteSelectedNodes() {
  const object = nodeEditObject();
  if (!object || !S.nodeEdit?.selected.size) return;
  const bySub = new Map();
  for (const key of S.nodeEdit.selected) {
    const { si, pi } = parseNodeKey(key);
    if (!bySub.has(si)) bySub.set(si, new Set());
    bySub.get(si).add(pi);
  }
  const before = cloneDoc();
  const removeSubs = new Set();
  for (const [si, indexes] of bySub) {
    const subpath = object.subs[si];
    if (!subpath) continue;
    for (const pi of [...indexes].sort((a, b) => b - a)) {
      if (subpath.curve) {
        subpath.curve.anchors.splice(pi, 1);
        subpath.curve.handles.splice(pi, 1);
      }
      subpath.pts.splice(pi, 1);
    }
    if (subpath.curve) rebake(subpath);
    if ((subpath.curve?.anchors || subpath.pts).length < (subpath.closed ? 3 : 2)) removeSubs.add(si);
  }
  object.subs = object.subs.filter((_, index) => !removeSubs.has(index));
  S.nodeEdit.selected = new Set();
  if (!object.subs.length) {
    S.doc.objects = S.doc.objects.filter((entry) => entry.id !== object.id);
    S.selection = [];
    S.nodeEdit = null;
  }
  pushUndo(before, 'Удалить узлы');
  afterChange();
}

function nudgeSelectedNodes(dx, dy) {
  const object = nodeEditObject();
  if (!object || !S.nodeEdit?.selected.size) return;
  const inv = invert(object.m);
  const localDx = inv[0] * dx + inv[2] * dy;
  const localDy = inv[1] * dx + inv[3] * dy;
  commitDoc('Сдвиг узлов', () => {
    for (const key of S.nodeEdit.selected) {
      const { si, pi } = parseNodeKey(key);
      const subpath = object.subs[si];
      const points = subpath?.curve?.anchors || subpath?.pts;
      const point = points?.[pi];
      if (point) {
        point[0] += localDx;
        point[1] += localDy;
      }
      if (subpath?.curve) rebake(subpath);
    }
  });
}

function smoothSelectedNodes() {
  const object = nodeEditObject();
  if (!object) return;
  const bySub = new Map();
  for (const key of S.nodeEdit.selected) {
    const { si, pi } = parseNodeKey(key);
    if (!bySub.has(si)) bySub.set(si, []);
    bySub.get(si).push(pi);
  }
  if (!bySub.size) {
    toast('Выберите один или несколько узлов', 'info');
    return;
  }
  commitDoc('Сгладить узлы (Безье)', () => {
    for (const [si, indices] of bySub) {
      const subpath = object.subs[si];
      if (!subpath) continue;
      ensureCurve(subpath);
      smoothAnchors(subpath, indices);
    }
  });
  toast('Узлы сглажены', 'ok', 'Теперь можно тянуть управляющие точки Безье.');
}

function lineSelectedNodes() {
  const object = nodeEditObject();
  if (!object) return;
  const bySub = new Map();
  for (const key of S.nodeEdit.selected) {
    const { si, pi } = parseNodeKey(key);
    if (!bySub.has(si)) bySub.set(si, []);
    bySub.get(si).push(pi);
  }
  if (!bySub.size) return;
  commitDoc('Узлы в линию', () => {
    for (const [si, indices] of bySub) {
      const subpath = object.subs[si];
      if (!subpath?.curve) continue;
      straightenAnchors(subpath, indices);
    }
  });
}
function setSelectedSubpathClosed(closed) {
  const object = nodeEditObject();
  if (!object) return;
  const subsToChange = new Set();
  if (S.nodeEdit.selected.size) {
    for (const key of S.nodeEdit.selected) subsToChange.add(parseNodeKey(key).si);
  } else {
    object.subs.forEach((_, index) => subsToChange.add(index));
  }
  commitDoc(closed ? 'Замкнуть контур' : 'Разомкнуть контур', () => {
    for (const si of subsToChange) {
      const subpath = object.subs[si];
      if (!subpath) continue;
      if (closed && subpath.pts.length >= 3) subpath.closed = true;
      if (!closed) subpath.closed = false;
      if (subpath.curve) rebake(subpath);
    }
    S.nodeEdit.selected = new Set();
  });
}



function handleAt(sx, sy) {
  if (!S.selection.length || S.preview.active) return null;
  const bbox = selectionBBox(S.doc.objects, S.selection);
  if (!bbox) return null;
  const handles = selectionHandles(bbox);
  for (const key of selectionHandleSet()) {
    const p = handles[key];
    if (Math.hypot(p.x - sx, p.y - sy) <= 7.5) return key;
  }
  return null;
}

function drawMarquee() {
  if (!S.drag || S.drag.mode !== 'marquee') return;
  const a = worldToScreen(S.drag.startWorld.x, S.drag.startWorld.y);
  const b = worldToScreen(S.drag.currentWorld.x, S.drag.currentWorld.y);
  ctx.save();
  ctx.fillStyle = 'rgba(90, 209, 255, .06)';
  ctx.strokeStyle = 'rgba(90, 209, 255, .7)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.restore();
}

function drawCreationPreview() {
  if (!S.drag || S.drag.mode !== 'create') return;
  const start = S.drag.startWorld;
  const current = S.drag.currentWorld;
  const geometry = creationSubs(S.drag.tool, start, current, S.drag.shift, S.drag.alt);
  const { subs, matrix } = geometry;
  const bbox = bboxOfSubs(subs);
  if (!bbox) return;
  const path = new Path2D();
  for (const subpath of subs) {
    subpath.pts.forEach(([x, y], index) => {
      const [wx, wy] = apply(matrix, x, y);
      const p = worldToScreen(wx, wy);
      if (index === 0) path.moveTo(p.x, p.y);
      else path.lineTo(p.x, p.y);
    });
    if (subpath.closed) path.closePath();
  }
  ctx.save();
  ctx.strokeStyle = '#ffb45c';
  ctx.fillStyle = 'rgba(255, 157, 46, .08)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 2]);
  ctx.fill(path, 'evenodd');
  ctx.stroke(path);
  const labelPoint = worldToScreen(Math.max(start.x, current.x), Math.max(start.y, current.y));
  ctx.setLineDash([]);
  ctx.font = '10px "Segoe UI", sans-serif';
  ctx.fillStyle = '#ffcf95';
  ctx.textAlign = 'left';
  ctx.fillText(`${bbox.width.toFixed(1)} × ${bbox.height.toFixed(1)} мм`, labelPoint.x + 10, labelPoint.y - 8);
  ctx.restore();
}

function drawPenPreview() {
  if (!S.pen || !S.pen.points.length) return;
  const pts = S.pen.points.map((p) => worldToScreen(p.x, p.y));
  ctx.save();
  ctx.strokeStyle = '#ffb45c';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  if (S.pointer.inside) {
    const p = worldToScreen(S.pointer.x, S.pointer.y);
    ctx.lineTo(p.x, p.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  for (const p of pts) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#ff9d2e';
    ctx.fill();
  }
  if (pts.length > 1) {
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, 6, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(90,209,255,.9)';
    ctx.stroke();
  }
  ctx.restore();
}

function drawMeasure() {
  if (!S.measure) return;
  const a = worldToScreen(S.measure.a.x, S.measure.a.y);
  const b = worldToScreen(S.measure.b.x, S.measure.b.y);
  const dist = Math.hypot(S.measure.b.x - S.measure.a.x, S.measure.b.y - S.measure.a.y);
  ctx.save();
  ctx.strokeStyle = '#5ad1ff';
  ctx.fillStyle = '#5ad1ff';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const p of [a, b]) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const label = `${dist.toFixed(2)} мм`;
  ctx.font = '11px "Segoe UI", sans-serif';
  const width = ctx.measureText(label).width + 12;
  ctx.fillStyle = 'rgba(10,14,20,.92)';
  ctx.strokeStyle = 'rgba(90,209,255,.4)';
  ctx.beginPath();
  ctx.roundRect(mid.x - width / 2, mid.y - 22, width, 18, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#bfeaff';
  ctx.textAlign = 'center';
  ctx.fillText(label, mid.x, mid.y - 9);
  ctx.restore();
}

// ── Предпросмотр ────────────────────────────────────────────
function closePreview() {
  if (!S.preview.active) return;
  S.preview.active = false;
  S.preview.playing = false;
  S.preview.plan = null;
  S.preview.timeline = [];
  S.preview.donePaths = new Map();
  S.preview.dimPaths = new Map();
  cancelAnimationFrame(S.preview.raf);
  $('#simbar').hidden = true;
  $('#zoombar').hidden = false;
  updateSelectionReadout();
  updateEmptyState();
  requestDraw();
}

async function startPreview() {
  const objects = S.doc.objects.filter((object) => {
    const layer = layerById(object.layerId);
    return !object.hidden && layer && layer.visible !== false && layer.output !== false;
  });
  if (!objects.length) {
    toast('Нечего показывать', 'info', 'Добавьте объекты на включённые слои.');
    return;
  }
  const plan = await generatePlan();
  if (!plan || !plan.moves.some((move) => move.on)) {
    toast('Нет траекторий резания', 'error', plan?.warnings?.[0] || 'Проверьте слои и режимы.');
    return;
  }
  S.preview.plan = plan;
  S.preview.timeline = buildTimeline(plan.moves);
  S.preview.total = S.preview.timeline.length ? S.preview.timeline[S.preview.timeline.length - 1].t1 : 0;
  S.preview.time = 0;
  S.preview.index = 0;
  S.preview.playing = true;
  S.preview.active = true;
  S.preview.dimPaths = buildPreviewPaths(plan, false);
  S.preview.donePaths = new Map();
  S.preview.lastFrame = performance.now();
  $('#simbar').hidden = false;
  $('#zoombar').hidden = true;
  $('#sim-range').value = '0';
  updatePreviewTime();
  updateSimPlayButton();
  updateSelectionReadout();
  updateEmptyState();
  requestDraw();
  cancelAnimationFrame(S.preview.raf);
  S.preview.raf = requestAnimationFrame(previewTick);
  if (plan.warnings?.length) toast('Предпросмотр готов', 'info', plan.warnings[0]);
}

function buildTimeline(moves) {
  const timeline = [];
  let t = 0;
  for (const move of moves) {
    const dist = Math.hypot(move.x1 - move.x0, move.y1 - move.y0);
    const speed = Math.max(1, move.actualSpeed || move.speed || 3000);
    const dt = (dist / speed) * 60 + (move.on ? (S.doc.settings.laserOnDelay || 0) / 1000 : 0.008);
    timeline.push({ move, t0: t, t1: t + dt });
    t += dt;
  }
  return timeline;
}

function buildPreviewPaths(plan) {
  const paths = new Map();
  for (const move of plan.moves) {
    if (!move.on) continue;
    let path = paths.get(move.layerId);
    if (!path) {
      path = new Path2D();
      paths.set(move.layerId, path);
    }
    path.moveTo(move.x0, move.y0);
    path.lineTo(move.x1, move.y1);
  }
  return paths;
}

function previewTick(now) {
  if (!S.preview.active || !S.preview.playing) return;
  const delta = Math.min(0.1, (now - S.preview.lastFrame) / 1000);
  S.preview.lastFrame = now;
  S.preview.time = Math.min(S.preview.total, S.preview.time + delta * S.preview.speed);
  advancePreview(S.preview.time);
  $('#sim-range').value = String(Math.round((S.preview.time / Math.max(1e-6, S.preview.total)) * 1000));
  updatePreviewTime();
  requestDraw();
  if (S.preview.time >= S.preview.total) {
    S.preview.playing = false;
    updateSimPlayButton();
    return;
  }
  S.preview.raf = requestAnimationFrame(previewTick);
}

function advancePreview(time) {
  const timeline = S.preview.timeline;
  let index = S.preview.index;
  while (index < timeline.length && timeline[index].t0 <= time) {
    const { move } = timeline[index];
    if (move.on) {
      let path = S.preview.donePaths.get(move.layerId);
      if (!path) {
        path = new Path2D();
        S.preview.donePaths.set(move.layerId, path);
      }
      path.moveTo(move.x0, move.y0);
      path.lineTo(move.x1, move.y1);
    }
    index++;
  }
  S.preview.index = index;
}

function rebuildPreviewProgress(time) {
  S.preview.donePaths = new Map();
  S.preview.index = 0;
  advancePreview(time);
}

function previewMoveAt(time) {
  const timeline = S.preview.timeline;
  for (let i = 0; i < timeline.length; i++) {
    if (timeline[i].t0 <= time && time <= timeline[i].t1) return timeline[i].move;
  }
  return timeline[timeline.length - 1]?.move || null;
}

function drawPreview() {
  const start = worldToScreen(0, 0);
  ctx.save();
  ctx.setTransform(DPR * S.view.scale, 0, 0, -DPR * S.view.scale, DPR * S.view.ox, DPR * S.view.oy);
  ctx.lineWidth = Math.max(0.12, 0.9 / S.view.scale);
  ctx.lineCap = 'round';
  for (const [layerId, path] of S.preview.dimPaths) {
    const layer = layerById(layerId);
    if (!layer) continue;
    ctx.strokeStyle = hexToRgba(layer.color, 0.24);
    ctx.stroke(path);
  }
  for (const [layerId, path] of S.preview.donePaths) {
    const layer = layerById(layerId);
    if (!layer) continue;
    ctx.strokeStyle = layer.color;
    ctx.shadowColor = hexToRgba(layer.color, 0.75);
    ctx.shadowBlur = 8 / S.view.scale;
    ctx.stroke(path);
  }
  ctx.shadowBlur = 0;
  // Тепловая карта поверх траекторий, иначе плотный растр её закрывает.
  const thermal = S.preview.plan?.thermal;
  if (thermal?.grid?.size && thermal.maxDose > 0) {
    const cell = thermal.cellSize;
    const doses = [...thermal.grid.values()].sort((a, b) => a - b);
    const reference = doses[Math.floor(doses.length * 0.9)] || thermal.maxDose;
    for (const [key, dose] of thermal.grid) {
      const [cx, cy] = key.split(':').map(Number);
      const ratio = Math.max(0, Math.min(1, dose / reference));
      if (ratio < 0.05) continue;
      const hue = Math.round(70 - 70 * ratio);
      ctx.fillStyle = `hsla(${hue}, 100%, 52%, ${0.12 + ratio * 0.5})`;
      ctx.fillRect(cx * cell, cy * cell, cell, cell);
    }
  }
  ctx.restore();
  resetTransform();
  const move = previewMoveAt(S.preview.time);
  if (move) {
    const p = worldToScreen(move.x1, move.y1);
    ctx.save();
    const gradient = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, 24);
    gradient.addColorStop(0, 'rgba(255, 190, 100, .9)');
    gradient.addColorStop(0.4, 'rgba(255, 140, 40, .35)');
    gradient.addColorStop(1, 'rgba(255, 120, 20, 0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff1d6';
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 157, 46, .85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

function formatClock(seconds) {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
function updatePreviewTime() {
  $('#sim-time').textContent = `${formatClock(S.preview.time)} / ${formatClock(S.preview.total)}`;
}
function updateSimPlayButton() {
  $('#sim-play').innerHTML = icon(S.preview.playing ? 'pause' : 'play', 16);
}

// ── Взаимодействие с канвасом ───────────────────────────────
function creationSubs(tool, start, current, shift, alt) {
  let dx = current.x - start.x;
  let dy = current.y - start.y;
  if (tool === 'line') {
    if (shift) {
      const angle = Math.atan2(dy, dx);
      const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(dx, dy);
      dx = Math.cos(snapped) * len;
      dy = Math.sin(snapped) * len;
    }
    return {
      subs: [{ closed: false, pts: [[0, 0], [dx, dy]] }],
      matrix: translation(start.x, start.y),
    };
  }
  if (shift) {
    const size = Math.max(Math.abs(dx), Math.abs(dy));
    dx = Math.sign(dx || 1) * size;
    dy = Math.sign(dy || 1) * size;
  }
  let w = Math.abs(dx);
  let h = Math.abs(dy);
  if (alt) {
    w *= 2;
    h *= 2;
  }
  const options = {
    points: S.toolOptions.starPoints,
    inner: S.toolOptions.starInner,
    sides: S.toolOptions.sides,
    radius: S.toolOptions.cornerRadius,
  };
  const subs = shapeSubs(tool, w, h, options).subs;
  const bbox = bboxOfSubs(subs);
  if (!bbox) return { subs, matrix: translation(0, 0) };
  let minX;
  let minY;
  if (alt) {
    minX = start.x - w / 2;
    minY = start.y - h / 2;
  } else {
    minX = Math.min(start.x, start.x + dx);
    minY = Math.min(start.y, start.y + dy);
  }
  return { subs, matrix: translation(minX, minY) };
}

function createFromDrag(tool, start, current, shift, alt) {
  if (Math.hypot(current.x - start.x, current.y - start.y) * S.view.scale < 3 && tool !== 'line') return;
  const geometry = creationSubs(tool, start, current, shift, alt);
  if (!geometry.subs.length) return;
  if (tool === 'line' && Math.hypot(current.x - start.x, current.y - start.y) < 0.2) return;
  const layer = activeLayer();
  const name = TOOL_LABEL[tool] || 'Фигура';
  const object = createPathObject({ subs: geometry.subs, layerId: layer.id, name, matrix: geometry.matrix });
  commitDoc(`Добавить: ${name}`, () => {
    S.doc.objects.push(object);
    select([object.id]);
  });
}

function onPointerDown(event) {
  if (event.button === 2) return;
  canvas.setPointerCapture?.(event.pointerId);
  const p = eventPoint(event);
  const world = screenToWorld(p.x, p.y);
  updatePointer(p, world, true);

  if (S.preview.active) {
    if (event.button === 0) {
      const bar = $('#simbar').getBoundingClientRect();
      const rect = canvas.getBoundingClientRect();
      const insideSim = event.clientX >= bar.left && event.clientX <= bar.right && event.clientY >= bar.top && event.clientY <= bar.bottom;
      if (!insideSim) {
        // панорамирование в предпросмотре
        S.drag = { mode: 'pan', startScreen: p, startView: { ox: S.view.ox, oy: S.view.oy } };
      }
    }
    return;
  }

  if (event.button === 1 || S.spaceDown) {
    S.drag = { mode: 'pan', startScreen: p, startView: { ox: S.view.ox, oy: S.view.oy } };
    canvas.classList.add('panning');
    return;
  }

  if (S.tool === 'node') {
    let object = nodeEditObject();
    if (!object) {
      const hit = hitTest(world);
      if (hit) {
        select([hit.id]);
        if (enterNodeEdit(hit)) return;
      }
      toast('Выберите векторный объект для правки узлов', 'info');
      return;
    }
    const handle = nodeHandleAtScreen(p.x, p.y);
    if (handle) {
      beginNodeDrag(world, p, handle);
      requestDraw();
      return;
    }
    const node = nodeAtScreen(p.x, p.y);
    if (node) {
      if (event.shiftKey) toggleNodeSelection(node.key);
      else if (!S.nodeEdit.selected.has(node.key)) S.nodeEdit.selected = new Set([node.key]);
      beginNodeDrag(world, p);
      renderSelectionUi();
      requestDraw();
      return;
    }
    if (!event.shiftKey) S.nodeEdit.selected.clear();
    const segment = segmentAtScreen(p.x, p.y);
    S.nodeHover = segment ? { type: 'segment', ...segment } : null;
    requestDraw();
    return;
  }

  if (S.tool === 'offset') {
    if (!S.selection.length) {
      const hit = hitTest(world);
      if (hit) select([hit.id]);
    }
    if (S.selection.length) openOffsetDialog();
    return;
  }

  if (S.tool === 'select') {
    const handle = handleAt(p.x, p.y);
    if (handle) {
      beginTransform(handle, p, world);
      return;
    }
    const object = hitTest(world);
    if (object) {
      if (event.shiftKey) toggleSelect(object.id);
      else if (!S.selection.includes(object.id)) select([object.id]);
      if (S.selection.includes(object.id)) {
        beginMove(p, world, event);
      }
      return;
    }
    if (!event.shiftKey) clearSelection();
    S.drag = {
      mode: 'marquee',
      startScreen: p,
      startWorld: world,
      currentWorld: world,
      additive: event.shiftKey,
      initialSelection: [...S.selection],
    };
    requestDraw();
    return;
  }

  if (['rect', 'ellipse', 'star', 'line'].includes(S.tool)) {
    S.drag = {
      mode: 'create',
      tool: S.tool,
      startScreen: p,
      startWorld: world,
      currentWorld: world,
      shift: event.shiftKey,
      alt: event.altKey,
    };
    requestDraw();
    return;
  }

  if (S.tool === 'pen') {
    addPenPoint(world, p, event);
    return;
  }

  if (S.tool === 'measure') {
    S.measure = { a: world, b: world };
    S.drag = { mode: 'measure', startWorld: world, currentWorld: world };
    return;
  }

  if (S.tool === 'text') {
    openTextDialog(null, world);
    return;
  }

  if (S.tool === 'image') {
    importImageAt(world).catch((error) => toast('Не удалось добавить изображение', 'error', error.message));
  }
}

function hitTest(world) {
  const tolerance = 6 / S.view.scale;
  for (let i = S.doc.objects.length - 1; i >= 0; i--) {
    const object = S.doc.objects[i];
    if (object.hidden || object.locked) continue;
    const layer = layerById(object.layerId);
    if (!layer || layer.visible === false) continue;
    if (hitObject([world.x, world.y], object, tolerance)) return object;
  }
  return null;
}

function beginMove(screen, world, event) {
  S.drag = {
    mode: 'move',
    startWorld: world,
    startScreen: screen,
    before: cloneDoc(),
    matrices: selectedObjects().map((object) => ({ id: object.id, m: object.m.slice() })),
    bbox: selectionBBox(S.doc.objects, S.selection),
    shift: event.shiftKey,
    changed: false,
  };
}

function beginTransform(handle, screen, world) {
  const bbox = selectionBBox(S.doc.objects, S.selection);
  if (!bbox) return;
  const objects = selectedObjects();
  S.drag = {
    mode: handle === 'rotate' ? 'rotate' : 'scale',
    handle,
    startScreen: screen,
    startWorld: world,
    bbox,
    before: cloneDoc(),
    matrices: objects.map((object) => ({ id: object.id, m: object.m.slice() })),
    changed: false,
    center: { x: bbox.cx, y: bbox.cy },
    startAngle: Math.atan2(world.y - bbox.cy, world.x - bbox.cx),
  };
}

function onPointerMove(event) {
  const p = eventPoint(event);
  const world = screenToWorld(p.x, p.y);
  updatePointer(p, world, false);

  if (S.nodeDrag) {
    updateNodeDrag(world, event.altKey, event.shiftKey);
    return;
  }

  if (S.tool === 'node' && S.nodeEdit && !S.drag) {
    const handle = nodeHandleAtScreen(p.x, p.y);
    const node = handle ? null : nodeAtScreen(p.x, p.y);
    const segment = handle || node ? null : segmentAtScreen(p.x, p.y);
    S.nodeHover = handle ? { type: 'handle', ...handle } : node ? { type: 'node', ...node } : segment ? { type: 'segment', ...segment } : null;
    canvas.style.cursor = handle ? 'grab' : node ? 'move' : segment ? 'copy' : 'default';
    requestDraw();
    return;
  }

  const drag = S.drag;

  if (!drag) {
    if (S.pen && S.pen.points.length) requestDraw();
    if (S.tool === 'select' && !S.preview.active) updateHoverCursor(p);
    return;
  }

  if (drag.mode === 'pan') {
    S.view.ox = drag.startView.ox + (p.x - drag.startScreen.x);
    S.view.oy = drag.startView.oy + (p.y - drag.startScreen.y);
    S.view.autoFit = false;
    updateZoomUi();
    requestDraw();
    return;
  }

  if (drag.mode === 'marquee') {
    drag.currentWorld = world;
    const a = drag.startWorld;
    const b = world;
    const box = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) };
    const hits = [];
    for (const object of S.doc.objects) {
      if (object.hidden || object.locked) continue;
      const layer = layerById(object.layerId);
      if (!layer || layer.visible === false) continue;
      const bbox = objectBBox(object);
      if (!bbox) continue;
      if (bbox.maxX >= box.minX && bbox.minX <= box.maxX && bbox.maxY >= box.minY && bbox.minY <= box.maxY) hits.push(object.id);
    }
    S.selection = drag.additive ? [...new Set([...drag.initialSelection, ...hits])] : hits;
    renderSelectionUi();
    requestDraw();
    updateStatus();
    return;
  }

  if (drag.mode === 'create') {
    drag.currentWorld = world;
    drag.shift = event.shiftKey;
    drag.alt = event.altKey;
    requestDraw();
    return;
  }

  if (drag.mode === 'measure') {
    S.measure = { a: S.measure.a, b: world };
    drag.currentWorld = world;
    requestDraw();
    return;
  }

  if (drag.mode === 'move') {
    let dx = world.x - drag.startWorld.x;
    let dy = world.y - drag.startWorld.y;
    if (event.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    if (S.snap && !event.altKey) {
      const grid = Math.max(0.1, Number(S.doc.settings.snap) || 1);
      const targetX = drag.bbox.minX + dx;
      const snappedX = Math.round(targetX / grid) * grid;
      dx += snappedX - targetX;
      const targetY = drag.bbox.minY + dy;
      const snappedY = Math.round(targetY / grid) * grid;
      dy += snappedY - targetY;
    }
    for (const entry of drag.matrices) {
      const object = objectById(entry.id);
      if (!object) continue;
      object.m = multiply(translation(dx, dy), entry.m);
    }
    drag.changed = Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9;
    constrainToBed();
    requestDraw();
    updateSelectionReadout();
    return;
  }

  if (drag.mode === 'scale') {
    applyScaleDrag(drag, world, event);
    return;
  }

  if (drag.mode === 'rotate') {
    applyRotateDrag(drag, world, event);
  }
}

function applyScaleDrag(drag, world, event) {
  const h = drag.handle;
  const bbox = drag.bbox;
  const alt = event.altKey;
  const shift = event.shiftKey;
  let anchorX = bbox.minX;
  let anchorY = bbox.minY;
  let fixedX = false;
  let fixedY = false;
  if (h.includes('w')) {
    anchorX = bbox.maxX;
  } else if (h.includes('e')) {
    anchorX = bbox.minX;
  } else {
    fixedX = true;
    anchorX = bbox.cx;
  }
  if (h.includes('n')) {
    anchorY = bbox.minY;
  } else if (h.includes('s')) {
    anchorY = bbox.maxY;
  } else {
    fixedY = true;
    anchorY = bbox.cy;
  }
  if (alt) {
    anchorX = bbox.cx;
    anchorY = bbox.cy;
    fixedX = false;
    fixedY = false;
  }
  const startHandleX = fixedX ? bbox.cx : h.includes('w') ? bbox.minX : bbox.maxX;
  const startHandleY = fixedY ? bbox.cy : h.includes('n') ? bbox.maxY : bbox.minY;
  let kx = fixedX ? 1 : (world.x - anchorX) / (startHandleX - anchorX || 1e-6);
  let ky = fixedY ? 1 : (world.y - anchorY) / (startHandleY - anchorY || 1e-6);
  if (!Number.isFinite(kx) || Math.abs(kx) < 0.01) kx = 0.01 * Math.sign(kx || 1);
  if (!Number.isFinite(ky) || Math.abs(ky) < 0.01) ky = 0.01 * Math.sign(ky || 1);
  if (shift) {
    const k = Math.max(Math.abs(kx), Math.abs(ky));
    kx = k * Math.sign(kx);
    ky = k * Math.sign(ky);
  }
  const Sx = multiply(translation(anchorX, anchorY), multiply(scaling(kx, ky), translation(-anchorX, -anchorY)));
  for (const entry of drag.matrices) {
    const object = objectById(entry.id);
    if (object) object.m = multiply(Sx, entry.m);
  }
  drag.changed = true;
  constrainToBed();
  requestDraw();
  updateSelectionReadout();
}

function applyRotateDrag(drag, world, event) {
  const angle = Math.atan2(world.y - drag.center.y, world.x - drag.center.x);
  let delta = ((angle - drag.startAngle) * 180) / Math.PI;
  if (event.shiftKey) delta = Math.round(delta / 15) * 15;
  const R = rotateAbout(drag.center.x, drag.center.y, delta);
  for (const entry of drag.matrices) {
    const object = objectById(entry.id);
    if (object) object.m = multiply(R, entry.m);
  }
  drag.changed = Math.abs(delta) > 0.01;
  constrainToBed();
  requestDraw();
  updateSelectionReadout();
}

function rotateAbout(cx, cy, deg) {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
}

function constrainToBed() {
  // Мягкое ограничение: не даём утащить макет далеко за пределы стола.
  if (!S.selection.length) return;
  const bbox = selectionBBox(S.doc.objects, S.selection);
  if (!bbox) return;
  const margin = 120;
  let dx = 0;
  let dy = 0;
  if (bbox.maxX < -margin) dx = -margin - bbox.maxX;
  if (bbox.minX > S.doc.w + margin) dx = S.doc.w + margin - bbox.minX;
  if (bbox.maxY < -margin) dy = -margin - bbox.maxY;
  if (bbox.minY > S.doc.h + margin) dy = S.doc.h + margin - bbox.minY;
  if (dx || dy) {
    for (const object of selectedObjects()) object.m = multiply(translation(dx, dy), object.m);
  }
}

function onPointerUp(event) {
  if (S.nodeDrag) {
    finishNodeDrag();
    return;
  }
  const drag = S.drag;
  if (!drag) return;
  const p = eventPoint(event);
  const world = screenToWorld(p.x, p.y);

  if (drag.mode === 'pan') {
    canvas.classList.remove('panning');
    S.drag = null;
    return;
  }
  if (drag.mode === 'marquee') {
    S.drag = null;
    renderSelectionUi();
    requestDraw();
    updateStatus();
    return;
  }
  if (drag.mode === 'create') {
    S.drag = null;
    createFromDrag(drag.tool, drag.startWorld, world, event.shiftKey, event.altKey);
    return;
  }
  if (drag.mode === 'measure') {
    S.drag = null;
    requestDraw();
    return;
  }
  if (drag.mode === 'move' || drag.mode === 'scale' || drag.mode === 'rotate') {
    S.drag = null;
    if (drag.changed) {
      pushUndo(drag.before, drag.mode === 'move' ? 'Перемещение' : drag.mode === 'scale' ? 'Масштаб' : 'Поворот');
      afterChange();
    } else {
      requestDraw();
    }
    updateDirtyUi();
    return;
  }
  S.drag = null;
}

function onPointerLeave() {
  S.pointer.inside = false;
  requestDraw();
  updateStatus();
}

function updatePointer(p, world, pressed) {
  S.pointer.sx = p.x;
  S.pointer.sy = p.y;
  S.pointer.x = world.x;
  S.pointer.y = world.y;
  S.pointer.inside = p.x >= 0 && p.y >= 0 && p.x <= CW && p.y <= CH;
  S.pointer.bed = world.x >= 0 && world.x <= S.doc.w && world.y >= 0 && world.y <= S.doc.h;
  if (!pressed) updateStatus();
  requestDraw();
}

function updateHoverCursor(p) {
  const handle = handleAt(p.x, p.y);
  if (handle) {
    const cursors = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', rotate: 'grab' };
    canvas.style.cursor = cursors[handle] || 'default';
    S.hoverHandle = handle;
    return;
  }
  const world = screenToWorld(p.x, p.y);
  const object = hitTest(world);
  canvas.style.cursor = object ? 'move' : 'default';
  S.hoverHandle = null;
}

function addPenPoint(world, screen, event) {
  if (event.detail >= 2) {
    finishPen(false);
    return;
  }
  if (!S.pen) S.pen = { points: [], before: cloneDoc() };
  const first = S.pen.points[0];
  if (first && S.pen.points.length >= 3 && Math.hypot(first.x - world.x, first.y - world.y) * S.view.scale < 9) {
    finishPen(true);
    return;
  }
  S.pen.points.push({ x: world.x, y: world.y });
  requestDraw();
}

function finishPen(closed) {
  if (!S.pen) return;
  const pen = S.pen;
  S.pen = null;
  if (pen.points.length < 2) {
    requestDraw();
    return;
  }
  const pts = pen.points.map((p) => [p.x, p.y]);
  const bbox = bboxOfSubs([{ closed, pts }]);
  if (!bbox) {
    requestDraw();
    return;
  }
  const normalized = pts.map(([x, y]) => [x - bbox.minX, y - bbox.minY]);
  const layer = activeLayer();
  const object = createPathObject({
    subs: [{ closed, pts: normalized }],
    layerId: layer.id,
    name: closed ? 'Замкнутый контур' : 'Ломаная',
    matrix: translation(bbox.minX, bbox.minY),
  });
  commitDoc('Контур пером', () => {
    S.doc.objects.push(object);
    select([object.id]);
  });
  setTool('select');
}

function cancelPen() {
  if (!S.pen) return;
  S.pen = null;
  requestDraw();
}

function cancelMeasure() {
  if (!S.measure) return;
  S.measure = null;
  requestDraw();
}

function onWheel(event) {
  event.preventDefault();
  const p = eventPoint(event);
  const factor = Math.exp(-event.deltaY * 0.0013);
  zoomAt(p.x, p.y, factor);
}

function onDoubleClick(event) {
  if (S.preview.active) return;
  const p = eventPoint(event);
  const world = screenToWorld(p.x, p.y);
  if (S.tool === 'node' && S.nodeEdit) {
    if (nodeAtScreen(p.x, p.y)) return;
    const segment = segmentAtScreen(p.x, p.y);
    if (segment) {
      insertNodeAt(segment);
      return;
    }
  }
  const object = hitTest(world);
  if (object && object.type === 'text') {
    openTextDialog(object, world);
    return;
  }
  if (object) setTab('props');
}

function onContextMenu(event) {
  event.preventDefault();
  if (S.preview.active) return;
  const p = eventPoint(event);
  const world = screenToWorld(p.x, p.y);
  const object = hitTest(world);
  if (object) {
    if (!S.selection.includes(object.id)) select([object.id]);
    openObjectMenu(p, object);
  } else {
    openCanvasMenu(p);
  }
}

// ── Панели и статус ────────────────────────────────────────
function on(element, event, handler, options) {
  if (element) element.addEventListener(event, handler, options);
}
function bindChange(id, handler) {
  const el = $(id);
  if (!el) return;
  el.addEventListener('change', () => handler(el.value, el));
}
function bindInput(id, handler) {
  const el = $(id);
  if (!el) return;
  el.addEventListener('input', () => handler(el.value, el));
}
function numberValue(value, fallback = 0) {
  const number = Number(String(value).replace(',', '.'));
  return Number.isFinite(number) ? number : fallback;
}
function fmt(value, digits = 2) {
  const rounded = Number(Number(value).toFixed(digits));
  return Number.isFinite(rounded) ? String(rounded) : '0';
}
function currentBBox() {
  return selectionBBox(S.doc.objects, S.selection);
}
function updateUndoUi() {
  const undoBtn = $('#btn-undo');
  const redoBtn = $('#btn-redo');
  if (undoBtn) undoBtn.disabled = !S.history.undo.length;
  if (redoBtn) redoBtn.disabled = !S.history.redo.length;
}
function updateChips() {
  const chipBed = $('#chip-bed');
  const chipLayer = $('#chip-layer');
  if (chipBed) chipBed.textContent = `Стол ${fmt(S.doc.w, 0)} × ${fmt(S.doc.h, 0)} мм`;
  const layer = activeLayer();
  if (chipLayer && layer) {
    chipLayer.textContent = `Слой: ${layer.name} · ${layer.mode === 'fill' ? 'заливка' : 'линия'}`;
    chipLayer.style.color = layer.color;
  }
}
function updateZoomUi() {
  const percent = (S.view.scale / PX_PER_MM_100) * 100;
  const text = percent >= 100 ? `${Math.round(percent)}%` : `${percent.toFixed(percent < 10 ? 1 : 0)}%`;
  if ($('#status-zoom')) $('#status-zoom').textContent = `Масштаб ${text}`;
  if ($('#zoom-value')) $('#zoom-value').textContent = text;
}
function updateStatus() {
  const pos = $('#status-pos');
  if (pos) {
    if (S.pointer.inside) {
      pos.textContent = `X ${S.pointer.x.toFixed(2)} · Y ${S.pointer.y.toFixed(2)} мм`;
    } else {
      pos.textContent = 'X — · Y —';
    }
  }
  const sel = $('#status-sel');
  if (sel) {
    const typeNames = { path: 'контур', text: 'текст', image: 'картинка' };
    if (S.selection.length === 1) {
      const object = objectById(S.selection[0]);
      sel.textContent = object ? `${object.name} · ${typeNames[object.type] || object.type}` : 'Ничего не выбрано';
    } else if (S.selection.length > 1) {
      sel.textContent = `Выбрано объектов: ${S.selection.length}`;
    } else {
      sel.textContent = 'Ничего не выбрано';
    }
  }
  const stats = $('#status-stats');
  if (stats) {
    const contours = S.doc.objects.reduce((sum, object) => sum + (object.subs?.length || 0), 0);
    let text = `Объектов: ${S.doc.objects.length} · Контуров: ${contours}`;
    if (S.plan?.stats) text += ` · ${formatTime(S.plan.stats.seconds)}`;
    stats.textContent = text;
  }
  updateSelectionReadout();
}
function updateSelectionReadout() {
  const el = $('#selection-readout');
  if (!el) return;
  const bbox = currentBBox();
  if (!bbox || S.preview.active) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.innerHTML = `<b>${fmt(bbox.width, 2)} × ${fmt(bbox.height, 2)} мм</b>${S.selection.length > 1 ? ` · ${S.selection.length} объекта` : ''}`;
}
function updateEmptyState() {
  const empty = $('#empty');
  if (!empty) return;
  empty.classList.toggle('hidden', S.doc.objects.length > 0 || S.preview.active);
}
function updateGridUi() {
  $('#toggle-grid')?.classList.toggle('active', S.grid);
  $('#toggle-snap')?.classList.toggle('active', S.snap);
  const snapButton = $('#toggle-snap');
  if (snapButton) snapButton.textContent = `Привязка ${fmt(S.doc.settings.snap, 2)} мм`;
}

function setTab(tab) {
  if (!['props', 'layer', 'materials', 'device'].includes(tab)) return;
  S.tab = tab;
  $$('#right-tabs button').forEach((button) => button.classList.toggle('active', button.dataset.tab === tab));
  renderRight();
}

function renderAll() {
  const nameInput = $('#doc-name');
  if (nameInput && document.activeElement !== nameInput) nameInput.value = S.doc.name;
  document.title = `${S.doc.name || 'Новый макет'} — LUCH`;
  updateDirtyUi();
  renderTools();
  renderToolOptions();
  renderLayers();
  renderObjects();
  renderRight();
  updateChips();
  updateZoomUi();
  updateGridUi();
  updateUndoUi();
  updateEmptyState();
  updateStatus();
  requestDraw();
}

function renderSelectionUi() {
  renderObjects();
  const scroll = $('#right-body')?.scrollTop || 0;
  if (S.tab === 'props') renderRight();
  if ($('#right-body')) $('#right-body').scrollTop = scroll;
  updateStatus();
  updateUndoUi();
  updateEmptyState();
}

function renderTools() {
  const container = $('#tools');
  if (!container) return;
  if (!container.dataset.ready) {
    container.innerHTML = TOOLS.map(
      (tool) => `<button class="tool" data-tool="${tool.id}" title="${tool.label} — ${tool.key}">
        ${icon(tool.icon, 20)}
        <span>${tool.label}</span>
        <kbd>${tool.key}</kbd>
      </button>`,
    ).join('');
    container.dataset.ready = '1';
    container.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tool]');
      if (button) setTool(button.dataset.tool);
    });
  }
  $$('#tools .tool').forEach((button) => button.classList.toggle('active', button.dataset.tool === S.tool));
  const hint = $('#tool-hint');
  if (hint) hint.textContent = TOOLS.find((tool) => tool.id === S.tool)?.key || 'V';
}

function renderToolOptions() {
  const container = $('#tool-options');
  if (!container) return;
  let html = '';
  if (S.tool === 'star') {
    html = `<div class="tool-opt-row">
      <label>Лучи <input type="number" id="opt-star-points" min="3" max="24" value="${S.toolOptions.starPoints}"></label>
      <label>Внутр. <input type="number" id="opt-star-inner" min="0.1" max="0.9" step="0.05" value="${S.toolOptions.starInner}"></label>
    </div>`;
  } else if (S.tool === 'rect') {
    html = `<div class="tool-opt-row"><label>Радиус <input type="number" id="opt-radius" min="0" step="0.5" value="${S.toolOptions.cornerRadius}"> мм</label></div>`;
  } else if (S.tool === 'node') {
    html = `<div class="tool-opt-row dim">Клик — узел · тащите — двигать · двойной клик по линии — добавить узел · Delete — удалить</div>`;
  } else if (S.tool === 'offset') {
    html = `<div class="tool-opt-row dim">Выделите замкнутую фигуру и нажмите на неё — откроется наружный/внутренний контур</div>`;
  } else if (S.tool === 'select') {
    const modeHint = S.transformMode === 'move' ? 'W — перенос' : S.transformMode === 'rotate' ? 'E — поворот' : S.transformMode === 'scale' ? 'R — масштаб' : 'W/E/R — перенос/поворот/масштаб';
    html = `<div class="tool-opt-row dim">${modeHint}<br>Shift — добавить · Alt — без привязки</div>`;
  } else if (S.tool === 'pen') {
    html = `<div class="tool-opt-row dim">Клик — точка · Enter — готово · Esc — отмена</div>`;
  } else if (S.tool === 'text') {
    html = `<div class="tool-opt-row dim">Клик по столу, чтобы поставить текст</div>`;
  } else if (S.tool === 'measure') {
    html = `<div class="tool-opt-row dim">Протяните, чтобы измерить</div>`;
  } else if (S.tool === 'image') {
    html = `<div class="tool-opt-row dim">Клик — выбрать файл</div>`;
  } else if (S.tool === 'line') {
    html = `<div class="tool-opt-row dim">Shift — угол 45°</div>`;
  } else {
    html = `<div class="tool-opt-row dim">Shift — ровные пропорции</div>`;
  }
  container.innerHTML = html;
  bindInput('#opt-star-points', (value) => {
    S.toolOptions.starPoints = clamp(Math.round(numberValue(value, 5)), 3, 24);
  });
  bindInput('#opt-star-inner', (value) => {
    S.toolOptions.starInner = clamp(numberValue(value, 0.45), 0.1, 0.9);
  });
  bindInput('#opt-radius', (value) => {
    S.toolOptions.cornerRadius = Math.max(0, numberValue(value, 0));
  });
}

function setTool(tool) {
  if (tool === S.tool) {
    if (tool === 'image') importImageAt(null);
    if (tool === 'offset') openOffsetDialog();
    if (tool === 'node') enterNodeEdit();
    if (tool === 'select' && S.transformMode !== 'all') {
      S.transformMode = 'all';
      renderToolOptions();
      requestDraw();
    }
    return;
  }
  if (S.pen) cancelPen();
  if (S.measure) cancelMeasure();
  if (tool !== 'node') {
    S.nodeEdit = null;
    S.nodeDrag = null;
    S.nodeHover = null;
  }
  S.transformMode = 'all';
  S.tool = tool;
  renderTools();
  renderToolOptions();
  canvas.classList.toggle('tool-draw', ['rect', 'ellipse', 'star', 'line', 'pen', 'measure'].includes(tool));
  canvas.classList.toggle('tool-text', tool === 'text');
  if (tool === 'select' || tool === 'node') canvas.style.cursor = 'default';
  else if (tool === 'text') canvas.style.cursor = 'text';
  else canvas.style.cursor = 'crosshair';
  if (tool === 'image') importImageAt(null);
  if (tool === 'measure') S.measure = null;
  if (tool === 'node') enterNodeEdit();
  if (tool === 'offset') openOffsetDialog();
  renderSelectionUi();
  requestDraw();
}

function setTransformMode(mode) {
  S.tool = 'select';
  S.nodeEdit = null;
  S.nodeDrag = null;
  S.transformMode = ['move', 'rotate', 'scale'].includes(mode) ? mode : 'all';
  renderTools();
  renderToolOptions();
  renderSelectionUi();
  requestDraw();
  const labels = { move: 'Перенос: тяните объект или выделение', rotate: 'Поворот: тяните круглую ручку', scale: 'Масштаб: тяните угловые/боковые ручки', all: 'Все ручки' };
  toast(labels[S.transformMode], 'info');
}

function renderLayers() {
  const container = $('#layer-list');
  if (!container) return;
  const scroll = container.scrollTop;
  container.innerHTML = S.doc.layers
    .map((layer) => {
      const active = layer.id === S.activeLayerId;
      return `<div class="layer ${active ? 'active' : ''} ${layer.visible === false ? 'off' : ''}" data-layer="${layer.id}" title="Двойной клик — переименовать">
        <span class="swatch" style="background:${layer.color};color:${layer.color}"></span>
        <div class="layer-info">
          <div class="layer-name">${escapeHtml(layer.name)} <span class="badge">${layer.mode === 'fill' ? 'заливка' : 'линия'}</span></div>
          <div class="layer-meta" title="${layer.power}% · ${layer.speed} мм/мин · ${layer.passes} прохода">${layer.power}% · ${layer.speed} · ${layer.passes} пр.</div>
        </div>
        <div class="layer-actions">
          <button data-act="visible" title="${layer.visible === false ? 'Показать слой' : 'Скрыть слой'}">${icon(layer.visible === false ? 'eyeoff' : 'eye', 13)}</button>
        </div>
      </div>`;
    })
    .join('');
  container.scrollTop = scroll;
}

function renderObjects() {
  const container = $('#object-list');
  if (!container) return;
  const count = $('#objects-count');
  if (count) count.textContent = String(S.doc.objects.length);
  const scroll = container.scrollTop;
  if (!S.doc.objects.length) {
    container.innerHTML = `<div class="object-empty">Пока пусто. Добавьте фигуру, текст или импортируйте SVG / DXF.</div>`;
    return;
  }
  const items = [...S.doc.objects].reverse();
  container.innerHTML = items
    .map((object) => {
      const layer = layerById(object.layerId);
      const selected = S.selection.includes(object.id);
      return `<div class="object-item ${selected ? 'active' : ''}" data-object="${object.id}">
        <span class="obj-dot" style="background:${layer?.color || '#777'}"></span>
        <span class="obj-name" style="${object.hidden ? 'opacity:.45' : ''}">${escapeHtml(object.name)}</span>
        <div class="obj-actions">
          <button data-act="visible" title="Скрыть / показать">${icon(object.hidden ? 'eyeoff' : 'eye', 13)}</button>
          <button data-act="lock" title="Заблокировать">${icon(object.locked ? 'lock' : 'unlock', 13)}</button>
        </div>
      </div>`;
    })
    .join('');
  container.scrollTop = scroll;
}

// ── Правая панель ──────────────────────────────────────────
function renderRight() {
  const body = $('#right-body');
  if (!body) return;
  const scroll = body.scrollTop;
  if (S.tab === 'props') {
    if (!S.selection.length) renderDocProperties(body);
    else if (S.selection.length === 1) renderObjectProperties(body, objectById(S.selection[0]));
    else renderMultiProperties(body);
  } else if (S.tab === 'layer') renderLayerEditor(body);
  else if (S.tab === 'materials') renderMaterials(body);
  else if (S.tab === 'device') renderDevice(body);
  body.scrollTop = scroll;
  updateUndoUi();
}

function layerOptionsHtml(selectedId) {
  return S.doc.layers
    .map((layer) => `<option value="${layer.id}" ${layer.id === selectedId ? 'selected' : ''}>${escapeHtml(layer.name)}</option>`)
    .join('');
}

function renderDocProperties(body) {
  body.innerHTML = `
    <div class="card">
      <div class="card-title">Рабочий стол <span class="hint">мм</span></div>
      <div class="form-grid">
        <label class="field"><span>Ширина</span><input id="doc-w" type="number" min="20" max="3000" step="1" value="${S.doc.w}"></label>
        <label class="field"><span>Высота</span><input id="doc-h" type="number" min="20" max="3000" step="1" value="${S.doc.h}"></label>
      </div>
      <div class="workarea-presets" style="margin-top:8px">
        <button data-bed="300x200">300×200</button>
        <button data-bed="400x400">400×400</button>
        <button data-bed="500x300">500×300</button>
        <button data-bed="600x400">600×400</button>
      </div>
      <label class="field" style="margin-top:8px"><span>Шаг привязки и сетки, мм</span><input id="set-snap" type="number" min="0.1" max="100" step="0.1" value="${S.doc.settings.snap ?? 1}"></label>
      <div class="tiny dim">Начало координат — левый нижний угол. Alt временно отключает привязку.</div>
    </div>
    <div class="card">
      <div class="card-title">Вывод на станок</div>
      <label class="field"><span>Профиль станка</span>
        <select id="set-machine-profile">
          ${Object.values(MACHINE_PROFILES).map((profile) => `<option value="${profile.id}" ${S.doc.settings.machineProfile === profile.id ? 'selected' : ''}>${escapeHtml(profile.name)}</option>`).join('')}
        </select>
      </label>
      <div class="tiny dim" style="margin-top:5px">${escapeHtml(machineProfileById(S.doc.settings.machineProfile)?.note || 'Выберите профиль или настройте поля вручную.')}</div>
      <label class="field" style="margin-top:7px"><span>Режим лазера</span>
        <select id="set-laser-mode">
          <option value="M4" ${S.doc.settings.laserMode === 'M4' ? 'selected' : ''}>M4 — динамическая (рекомендуется)</option>
          <option value="M3" ${S.doc.settings.laserMode === 'M3' ? 'selected' : ''}>M3 — постоянная мощность</option>
        </select>
      </label>
      <label class="field" style="margin-top:7px"><span>Протокол / постпроцессор</span>
        <select id="set-protocol">
          <option value="grbl" ${S.doc.settings.protocol === 'grbl' ? 'selected' : ''}>GRBL / GRBL Laser</option>
          <option value="fluidnc" ${S.doc.settings.protocol === 'fluidnc' ? 'selected' : ''}>FluidNC / ESP3D</option>
          <option value="lasergrbl" ${S.doc.settings.protocol === 'lasergrbl' ? 'selected' : ''}>LaserGRBL совместимость</option>
          <option value="marlin" ${S.doc.settings.protocol === 'marlin' ? 'selected' : ''}>Marlin (лазерный режим)</option>
        </select>
      </label>
      <div class="form-grid" style="margin-top:7px">
        <label class="field"><span>Название профиля станка</span><input id="set-machine-name" type="text" maxlength="80" value="${escapeHtml(S.doc.settings.machineName || 'GRBL станок')}"></label>
        <label class="field"><span>Max feed X, мм/мин</span><input id="set-feed-x" type="number" min="1" max="30000" step="100" value="${S.doc.settings.maxFeedX ?? 3000}"></label>
        <label class="field"><span>Max feed Y, мм/мин</span><input id="set-feed-y" type="number" min="1" max="30000" step="100" value="${S.doc.settings.maxFeedY ?? 3000}"></label>
        <label class="field"><span>Max feed Z, мм/мин</span><input id="set-feed-z" type="number" min="1" max="30000" step="10" value="${S.doc.settings.maxFeedZ ?? 500}"></label>
        <label class="field"><span>Steps/mm X ($100)</span><input id="set-steps-x" type="number" min="1" step="1" value="${S.doc.settings.stepsPerMmX ?? 80}"></label>
        <label class="field"><span>Steps/mm Y ($101)</span><input id="set-steps-y" type="number" min="1" step="1" value="${S.doc.settings.stepsPerMmY ?? 80}"></label>
        <label class="field"><span>Steps/mm Z ($102)</span><input id="set-steps-z" type="number" min="1" step="1" value="${S.doc.settings.stepsPerMmZ ?? 400}"></label>
        <label class="field"><span>Максимум S ($30)</span><input id="set-max-s" type="number" min="1" max="100000" step="1" value="${S.doc.settings.maxS}"></label>
        <label class="field"><span>Быстрый ход, мм/мин</span><input id="set-rapid" type="number" min="100" max="30000" step="100" value="${S.doc.settings.rapid}"></label>
        <label class="field"><span>Ускорение, мм/с²</span><input id="set-acceleration" type="number" min="1" max="50000" step="10" value="${S.doc.settings.acceleration ?? 500}"></label>
        <label class="field"><span>Junction deviation, мм</span><input id="set-junction" type="number" min="0" max="1" step="0.001" value="${S.doc.settings.junctionDeviation ?? 0.01}"></label>
        <label class="field"><span>Задержка ON, мс</span><input id="set-laser-on-delay" type="number" min="0" max="5" step="0.1" value="${S.doc.settings.laserOnDelay ?? 0}"></label>
        <label class="field"><span>Задержка OFF, мс</span><input id="set-laser-off-delay" type="number" min="0" max="5" step="0.1" value="${S.doc.settings.laserOffDelay ?? 0}"></label>
        <label class="field"><span>Старт X</span><input id="set-start-x" type="number" step="0.1" value="${S.doc.settings.startX ?? 0}"></label>
        <label class="field"><span>Старт Y</span><input id="set-start-y" type="number" step="0.1" value="${S.doc.settings.startY ?? 0}"></label>
      </div>
      <label class="check" style="margin-top:8px"><input id="set-power-comp" type="checkbox" ${S.doc.settings.powerCompensation !== false ? 'checked' : ''}> Снижать мощность при реальном замедлении</label>
      <label class="check" style="margin-top:8px"><input id="set-return" type="checkbox" ${S.doc.settings.returnToOrigin !== false ? 'checked' : ''}> Возвращаться в начало после программы</label>
    </div>
    <div class="card">
      <div class="card-title">Ротационная ось и карта фокуса</div>
      <label class="check"><input id="set-rotary" type="checkbox" ${S.doc.settings.rotary?.enabled ? 'checked' : ''}> Ротационная ось (цилиндр)</label>
      <div class="form-grid" style="margin-top:7px">
        <label class="field"><span>Диаметр, мм</span><input id="set-rotary-diameter" type="number" min="1" max="500" step="0.1" value="${S.doc.settings.rotary?.diameter ?? 50}"></label>
        <label class="field"><span>Единицы A</span><select id="set-rotary-units"><option value="deg" ${S.doc.settings.rotary?.units !== 'mm' ? 'selected' : ''}>градусы</option><option value="mm" ${S.doc.settings.rotary?.units === 'mm' ? 'selected' : ''}>мм дуги</option></select></label>
      </div>
      <label class="check" style="margin-top:8px"><input id="set-focus-enabled" type="checkbox" ${S.doc.settings.focusMap?.enabled ? 'checked' : ''}> Карта фокуса по 4 углам</label>
      <button id="btn-focus-map" class="btn ghost" style="width:100%;margin-top:7px">Задать Z углов…</button>
      <div class="tiny dim" style="margin-top:6px">Z меняется по билинейной карте стола. Для ротационной оси Y заменяется на A; проверьте steps/degree в GRBL.</div>
    </div>
    <div class="card">
      <div class="card-title">Расчёт</div>
      <div class="stat-line"><span>Объектов</span><b>${S.doc.objects.length}</b></div>
      <div class="stat-line"><span>Слоёв</span><b>${S.doc.layers.length}</b></div>
      <div class="stat-line"><span>Время программы</span><b id="estimate-time">${S.plan?.stats ? formatTime(S.plan.stats.seconds) : '—'}</b></div>
      <div class="btn-grid" style="margin-top:8px">
        <button id="btn-estimate" class="btn ghost">Рассчитать</button>
        <button id="btn-export-svg" class="btn ghost">В SVG</button>
      </div>
      <div class="tiny dim" style="margin-top:8px">Расчёт учитывает заливку и растровые изображения. Проверяйте макет перед отправкой на станок.</div>
    </div>
    <div class="card">
      <div class="card-title">Подсказка</div>
      <div class="tiny muted" style="line-height:1.6">Перетащите SVG, DXF или картинку прямо в окно. Пробел — панорама, колесо — масштаб. Параметры резания находятся на вкладке «Слой».</div>
    </div>`;
  bindChange('#doc-w', (value) => {
    const w = clamp(numberValue(value, S.doc.w), 20, 3000);
    if (Math.abs(w - S.doc.w) < 1e-9) return;
    commitDoc('Размер стола', () => {
      S.doc.w = w;
    });
    fitView(true);
  });
  bindChange('#doc-h', (value) => {
    const h = clamp(numberValue(value, S.doc.h), 20, 3000);
    if (Math.abs(h - S.doc.h) < 1e-9) return;
    commitDoc('Размер стола', () => {
      S.doc.h = h;
    });
    fitView(true);
  });
  bindChange('#set-snap', (value) => {
    const snap = clamp(numberValue(value, 1), 0.1, 100);
    commitDoc('Шаг сетки', () => {
      S.doc.settings.snap = snap;
    });
    updateGridUi();
  });
  $$('[data-bed]').forEach((button) => {
    button.addEventListener('click', () => {
      const [w, h] = button.dataset.bed.split('x').map(Number);
      commitDoc('Размер стола', () => {
        S.doc.w = w;
        S.doc.h = h;
      });
      fitView(true);
    });
  });
  bindChange('#set-laser-mode', (value) => commitDoc('Режим лазера', () => { S.doc.settings.laserMode = value === 'M3' ? 'M3' : 'M4'; }));
  bindChange('#set-protocol', (value) => commitDoc('Постпроцессор', () => { S.doc.settings.protocol = ['grbl', 'fluidnc', 'lasergrbl', 'marlin'].includes(value) ? value : 'grbl'; }));
  bindChange('#set-machine-profile', (value) => {
    if (!machineProfileById(value)) return;
    commitDoc('Профиль станка', () => {
      applyMachineProfile(S.doc, value);
    });
    fitView(true);
    toast('Профиль станка применён', 'ok', machineProfileById(value)?.note || value);
  });
  bindChange('#set-machine-name', (value) => commitDoc('Профиль станка', () => { S.doc.settings.machineName = String(value || 'GRBL станок').trim().slice(0, 80); }));
  bindChange('#set-feed-x', (value) => commitDoc('Max feed X', () => { S.doc.settings.maxFeedX = clamp(numberValue(value, 3000), 1, 30000); }));
  bindChange('#set-feed-y', (value) => commitDoc('Max feed Y', () => { S.doc.settings.maxFeedY = clamp(numberValue(value, 3000), 1, 30000); }));
  bindChange('#set-feed-z', (value) => commitDoc('Max feed Z', () => { S.doc.settings.maxFeedZ = clamp(numberValue(value, 500), 1, 30000); }));
  bindChange('#set-steps-x', (value) => commitDoc('Steps/mm X', () => { S.doc.settings.stepsPerMmX = clamp(numberValue(value, 80), 1, 100000); }));
  bindChange('#set-steps-y', (value) => commitDoc('Steps/mm Y', () => { S.doc.settings.stepsPerMmY = clamp(numberValue(value, 80), 1, 100000); }));
  bindChange('#set-steps-z', (value) => commitDoc('Steps/mm Z', () => { S.doc.settings.stepsPerMmZ = clamp(numberValue(value, 400), 1, 100000); }));
  bindChange('#set-max-s', (value) => commitDoc('Максимум S', () => { S.doc.settings.maxS = clamp(Math.round(numberValue(value, 1000)), 1, 100000); }));
  bindChange('#set-rapid', (value) => commitDoc('Быстрый ход', () => { S.doc.settings.rapid = clamp(Math.round(numberValue(value, 6000)), 100, 30000); }));
  bindChange('#set-acceleration', (value) => commitDoc('Ускорение', () => {
    const acceleration = clamp(numberValue(value, 500), 1, 50000);
    S.doc.settings.acceleration = acceleration;
    S.doc.settings.accelerationX = acceleration;
    S.doc.settings.accelerationY = acceleration;
  }));
  bindChange('#set-junction', (value) => commitDoc('Junction deviation', () => { S.doc.settings.junctionDeviation = clamp(numberValue(value, 0.01), 0, 1); }));
  bindChange('#set-laser-on-delay', (value) => commitDoc('Задержка включения', () => { S.doc.settings.laserOnDelay = clamp(numberValue(value, 0), 0, 5); }));
  bindChange('#set-laser-off-delay', (value) => commitDoc('Задержка выключения', () => { S.doc.settings.laserOffDelay = clamp(numberValue(value, 0), 0, 5); }));
  bindChange('#set-start-x', (value) => commitDoc('Стартовая точка', () => { S.doc.settings.startX = numberValue(value, 0); }));
  bindChange('#set-start-y', (value) => commitDoc('Стартовая точка', () => { S.doc.settings.startY = numberValue(value, 0); }));
  bindChange('#set-return', () => {});
  $('#set-return')?.addEventListener('change', (event) => {
    commitDoc('Возврат в начало', () => {
      S.doc.settings.returnToOrigin = event.target.checked;
    });
  });
  $('#set-power-comp')?.addEventListener('change', (event) => {
    commitDoc('Компенсация мощности', () => {
      S.doc.settings.powerCompensation = event.target.checked;
    });
  });
  $('#set-rotary')?.addEventListener('change', (event) => {
    commitDoc('Ротационная ось', () => {
      S.doc.settings.rotary = { ...(S.doc.settings.rotary || {}), enabled: event.target.checked };
    });
  });
  bindChange('#set-rotary-diameter', (value) => commitDoc('Диаметр ротационной оси', () => {
    S.doc.settings.rotary = { ...(S.doc.settings.rotary || {}), diameter: clamp(numberValue(value, 50), 1, 500) };
  }));
  bindChange('#set-rotary-units', (value) => commitDoc('Единицы ротационной оси', () => {
    S.doc.settings.rotary = { ...(S.doc.settings.rotary || {}), units: value === 'mm' ? 'mm' : 'deg' };
  }));
  $('#set-focus-enabled')?.addEventListener('change', (event) => {
    commitDoc('Карта фокуса', () => {
      S.doc.settings.focusMap = { ...(S.doc.settings.focusMap || {}), enabled: event.target.checked };
    });
  });
  on($('#btn-focus-map'), 'click', openFocusMapDialog);
  on($('#btn-estimate'), 'click', estimateTime);
  on($('#btn-export-svg'), 'click', exportSvgFile);
}

function renderObjectProperties(body, object) {
  if (!object) return;
  const layer = layerById(object.layerId) || S.doc.layers[0];
  const bbox = objectBBox(object);
  if (!bbox) return;
  const angle = ((matrixAngle(object.m) % 360) + 540) % 360 - 180;
  const typeName = object.type === 'text' ? 'текст' : object.type === 'image' ? 'картинка' : 'контур';
  let specific = '';
  if (object.type === 'text') {
    specific = `<div class="card">
      <div class="card-title">Текст</div>
      <button id="btn-edit-text" class="btn ghost" style="width:100%">Редактировать текст…</button>
      <div class="form-grid" style="margin-top:7px">
        <label class="field"><span>Кегль, мм</span><input id="text-size" type="number" min="0.5" step="0.5" value="${fmt(object.fontSize)}"></label>
        <label class="field"><span>Межбукв., мм</span><input id="text-spacing" type="number" step="0.05" value="${fmt(object.letterSpacing)}"></label>
      </div>
      <label class="field" style="margin-top:7px"><span>Выравнивание</span>
        <select id="text-align">
          <option value="left" ${object.align === 'left' ? 'selected' : ''}>По левому краю</option>
          <option value="center" ${object.align === 'center' ? 'selected' : ''}>По центру</option>
          <option value="right" ${object.align === 'right' ? 'selected' : ''}>По правому краю</option>
        </select>
      </label>
      <button id="btn-text-outline" class="btn ghost" style="width:100%;margin-top:7px">Преобразовать в контур</button>
      <button id="btn-variable-data" class="btn ghost" style="width:100%;margin-top:6px">Переменные данные (CSV)…</button>
    </div>`;
  } else if (object.type === 'image') {
    const profile = IMAGE_PROFILES.find((entry) => entry.id === object.imgMode) || IMAGE_PROFILES[0];
    specific = `<div class="card">
      <div class="card-title">Растровая гравировка</div>
      <label class="field"><span>Профиль</span>
        <select id="img-mode">
          ${IMAGE_PROFILES.map((entry) => `<option value="${entry.id}" ${object.imgMode === entry.id || (object.imgMode === 'dither' && entry.id === 'floyd') ? 'selected' : ''}>${entry.name}</option>`).join('')}
        </select>
      </label>
      <div class="tiny dim" style="margin-top:4px">${escapeHtml(profile.hint)}</div>
      <div class="form-grid" style="margin-top:7px">
        <label class="field"><span>Разрешение, dpi</span><input id="img-dpi" type="number" min="50" max="600" step="1" value="${object.dpi}"></label>
        <label class="field"><span>Порог</span><input id="img-threshold" type="number" min="0" max="255" step="1" value="${object.threshold ?? 128}"></label>
      </div>
      <div class="range-row" style="margin-top:7px">
        <label>Яркость</label>
        <input id="img-brightness" type="range" min="-100" max="100" step="1" value="${object.imgBrightness || 0}">
        <input id="img-brightness-num" type="number" min="-100" max="100" step="1" value="${object.imgBrightness || 0}">
      </div>
      <div class="range-row">
        <label>Контраст</label>
        <input id="img-contrast" type="range" min="-90" max="90" step="1" value="${object.imgContrast || 0}">
        <input id="img-contrast-num" type="number" min="-90" max="90" step="1" value="${object.imgContrast || 0}">
      </div>
      <div class="range-row">
        <label>Гамма</label>
        <input id="img-gamma" type="range" min="0.3" max="2.5" step="0.05" value="${object.imgGamma || 1}">
        <input id="img-gamma-num" type="number" min="0.3" max="2.5" step="0.05" value="${object.imgGamma || 1}">
      </div>
      <div class="form-grid" style="margin-top:7px">
        <label class="field"><span>Точка, мм</span><input id="img-dot" type="number" min="0.1" max="5" step="0.1" value="${object.imgDot ?? 0.6}"></label>
        <label class="field"><span>Угол растра, °</span><input id="img-angle" type="number" min="0" max="180" step="1" value="${object.imgAngle ?? 45}"></label>
      </div>
      <label class="check" style="margin-top:8px"><input id="img-invert" type="checkbox" ${object.invert ? 'checked' : ''}> Инвертировать</label>
      <button id="btn-preview-raster" class="btn ghost" style="width:100%;margin-top:8px">${icon('image', 13)} Предпросмотр растра</button>
      <button id="btn-trace-raster" class="btn ghost" style="width:100%;margin-top:6px">${icon('pen', 13)} Трассировать в контур</button>
      <div class="tiny dim" style="margin-top:6px">Шаг строк берётся из параметра «Интервал заливки» слоя. Для фото используйте слой-заливку.</div>
    </div>`;
  }
  body.innerHTML = `
    <div class="prop-title">
      <span class="swatch" style="background:${layer.color};color:${layer.color}"></span>
      <b>${escapeHtml(object.name)}</b>
      <span class="type-badge">${typeName}</span>
    </div>
    ${S.nodeEdit?.objectId === object.id ? `<div class="card" style="border-color:rgba(90,209,255,.45)">
      <div class="card-title">Редактирование узлов <span class="hint">${S.nodeEdit.selected.size ? `выбрано ${S.nodeEdit.selected.size}` : 'кликните узел'}</span></div>
      <div class="btn-grid">
        <button id="node-add" class="btn ghost">＋ Узел</button>
        <button id="node-delete" class="btn ghost">Удалить узел</button>
        <button id="node-close" class="btn ghost">Замкнуть</button>
        <button id="node-open" class="btn ghost">Разомкнуть</button>
        <button id="node-smooth" class="btn ghost">Сгладить (Безье)</button>
        <button id="node-line" class="btn ghost">В линию</button>
      </div>
      <div class="tiny dim" style="margin-top:6px">Двойной клик по линии добавляет узел. Delete удаляет выбранные. Shift — несколько узлов. У выбранного узла после «Сгладить» появляются управляющие точки Безье: тяните голубую/оранжевую точку.</div>
      <button id="node-done" class="btn accent" style="width:100%;margin-top:7px">Готово</button>
    </div>` : ''}
    <div class="card">
      <div class="card-title">Основное</div>
      <label class="field"><span>Имя</span><input id="obj-name" type="text" value="${escapeHtml(object.name)}"></label>
      <label class="field" style="margin-top:7px"><span>Слой</span><select id="obj-layer">${layerOptionsHtml(object.layerId)}</select></label>
      <div class="icon-row" style="margin-top:8px">
        <button class="icon-btn" data-obj-act="duplicate" title="Дублировать">${icon('duplicate', 15)}</button>
        <button class="icon-btn" data-obj-act="center" title="Центр стола">${icon('target', 15)}</button>
        <button class="icon-btn" data-obj-act="flip-h" title="Отразить по горизонтали">${icon('flip-h', 15)}</button>
        <button class="icon-btn" data-obj-act="flip-v" title="Отразить по вертикали">${icon('flip-v', 15)}</button>
        <button class="icon-btn" data-obj-act="delete" title="Удалить" style="margin-left:auto;color:#ff7770">${icon('trash', 15)}</button>
      </div>
    </div>
    <div class="card">
      <div class="card-title">Положение <span class="hint">левый нижний угол</span></div>
      <div class="form-grid">
        <label class="field"><span>X, мм</span><input id="obj-x" type="number" step="0.1" value="${fmt(bbox.minX)}"></label>
        <label class="field"><span>Y, мм</span><input id="obj-y" type="number" step="0.1" value="${fmt(bbox.minY)}"></label>
        <label class="field"><span>Ширина, мм</span><input id="obj-w" type="number" step="0.1" min="0.1" value="${fmt(bbox.width)}"></label>
        <label class="field"><span>Высота, мм</span><input id="obj-h" type="number" step="0.1" min="0.1" value="${fmt(bbox.height)}"></label>
        <label class="field"><span>Поворот, °</span><input id="obj-angle" type="number" step="1" value="${fmt(angle, 1)}"></label>
        <label class="field"><span>Слой</span><div class="chip" style="border-radius:7px;padding:6px 8px;color:${layer.color}">${escapeHtml(layer.name)}</div></label>
      </div>
    </div>
    <div class="card">
      <div class="card-title">Работа с контуром</div>
      <div class="btn-grid">
        <button id="btn-split-contours" class="btn ghost">${icon('split', 14)} Разбить на контуры</button>
        <button id="btn-make-offset" class="btn ghost">${icon('offset', 14)} Наружу / внутрь</button>
      </div>
      <div class="tiny dim" style="margin-top:6px">Разбейте сложный объект на части, затем выделяйте нужные куски и переносите их на другой слой — например, часть на резку, часть на гравировку.</div>
    </div>
    ${specific}
    <div class="card">
      <div class="card-title">Слой</div>
      <div class="stat-line"><span>Режим</span><b>${layer.mode === 'fill' ? 'Заливка' : 'Линия'}</b></div>
      <div class="stat-line"><span>Мощность / скорость</span><b>${layer.power}% · ${layer.speed} мм/мин</b></div>
      <button id="btn-goto-layer" class="btn ghost" style="width:100%;margin-top:7px">Настроить слой</button>
    </div>`;

  bindChange('#obj-name', (value) => {
    const name = value.trim() || 'Объект';
    if (name === object.name) return;
    commitDoc('Имя объекта', () => {
      object.name = name;
    });
  });
  bindChange('#obj-layer', (value) => {
    commitDoc('Слой объекта', () => {
      object.layerId = value;
    });
  });
  bindChange('#obj-x', (value) => {
    const target = numberValue(value, bbox.minX);
    const delta = target - bbox.minX;
    if (Math.abs(delta) < 1e-9) return;
    commitDoc('Положение', () => {
      object.m = multiply(translation(delta, 0), object.m);
    });
  });
  bindChange('#obj-y', (value) => {
    const target = numberValue(value, bbox.minY);
    const delta = target - bbox.minY;
    if (Math.abs(delta) < 1e-9) return;
    commitDoc('Положение', () => {
      object.m = multiply(translation(0, delta), object.m);
    });
  });
  bindChange('#obj-w', (value) => {
    const target = Math.max(0.1, numberValue(value, bbox.width));
    if (bbox.width < 1e-6 || Math.abs(target - bbox.width) < 1e-9) return;
    const k = target / bbox.width;
    const Sx = multiply(translation(bbox.minX, bbox.minY), multiply(scaling(k, 1), translation(-bbox.minX, -bbox.minY)));
    commitDoc('Ширина', () => {
      object.m = multiply(Sx, object.m);
    });
  });
  bindChange('#obj-h', (value) => {
    const target = Math.max(0.1, numberValue(value, bbox.height));
    if (bbox.height < 1e-6 || Math.abs(target - bbox.height) < 1e-9) return;
    const k = target / bbox.height;
    const Sy = multiply(translation(bbox.minX, bbox.minY), multiply(scaling(1, k), translation(-bbox.minX, -bbox.minY)));
    commitDoc('Высота', () => {
      object.m = multiply(Sy, object.m);
    });
  });
  bindChange('#obj-angle', (value) => {
    const target = numberValue(value, angle);
    const delta = target - angle;
    if (Math.abs(delta) < 1e-9) return;
    const R = rotateAbout(bbox.cx, bbox.cy, delta);
    commitDoc('Поворот', () => {
      object.m = multiply(R, object.m);
    });
  });
  $$('[data-obj-act]').forEach((button) => button.addEventListener('click', () => handleObjectAction(button.dataset.objAct, object)));
  on($('#btn-goto-layer'), 'click', () => {
    setActiveLayer(object.layerId);
    setTab('layer');
  });
  on($('#btn-split-contours'), 'click', () => splitObjectsToContours([object]));
  on($('#btn-make-offset'), 'click', () => openOffsetDialog());
  if (S.nodeEdit?.objectId === object.id) {
    on($('#node-add'), 'click', addNodeAfterSelected);
    on($('#node-delete'), 'click', deleteSelectedNodes);
    on($('#node-close'), 'click', () => setSelectedSubpathClosed(true));
    on($('#node-open'), 'click', () => setSelectedSubpathClosed(false));
    on($('#node-smooth'), 'click', () => smoothSelectedNodes());
    on($('#node-line'), 'click', () => lineSelectedNodes());
    on($('#node-done'), 'click', () => {
      S.nodeEdit = null;
      setTool('select');
      renderAll();
    });
  }

  if (object.type === 'text') {
    on($('#btn-edit-text'), 'click', () => openTextDialog(object));
    on($('#btn-text-outline'), 'click', () => convertTextToPath(object));
    on($('#btn-variable-data'), 'click', openVariableDataDialog);
    bindChange('#text-size', (value) => updateTextProperties(object, { fontSize: Math.max(0.5, numberValue(value, object.fontSize)) }));
    bindChange('#text-spacing', (value) => updateTextProperties(object, { letterSpacing: numberValue(value, 0) }));
    bindChange('#text-align', (value) => updateTextProperties(object, { align: value }));
  }
  if (object.type === 'image') {
    bindChange('#img-mode', (value) => commitDoc('Профиль изображения', () => { object.imgMode = value; }));
    bindChange('#img-dpi', (value) => commitDoc('Разрешение', () => { object.dpi = clamp(Math.round(numberValue(value, 254)), 50, 600); }));
    bindChange('#img-threshold', (value) => commitDoc('Порог', () => { object.threshold = clamp(Math.round(numberValue(value, 128)), 0, 255); }));
    bindChange('#img-dot', (value) => commitDoc('Точка растра', () => { object.imgDot = clamp(numberValue(value, 0.6), 0.1, 5); }));
    bindChange('#img-angle', (value) => commitDoc('Угол растра', () => { object.imgAngle = clamp(numberValue(value, 45), 0, 180); }));
    bindImageRange('#img-brightness', '#img-brightness-num', 'Яркость', (value) => { object.imgBrightness = value; }, -100, 100, 1);
    bindImageRange('#img-contrast', '#img-contrast-num', 'Контраст', (value) => { object.imgContrast = value; }, -90, 90, 1);
    bindImageRange('#img-gamma', '#img-gamma-num', 'Гамма', (value) => { object.imgGamma = value; }, 0.3, 2.5, 0.05);
    $('#img-invert')?.addEventListener('change', (event) => commitDoc('Инверсия', () => { object.invert = event.target.checked; }));
    on($('#btn-preview-raster'), 'click', () => openRasterPreview(object));
    on($('#btn-trace-raster'), 'click', () => openTraceDialog(object));
  }
}

function bindImageRange(rangeSelector, numberSelector, label, setter, min, max, step) {
  const range = $(rangeSelector);
  const number = $(numberSelector);
  if (!range) return;
  let before = null;
  const apply = (value) => {
    const normalized = clamp(numberValue(value, 0), min, max);
    setter(normalized);
    if (range.value !== String(normalized)) range.value = String(normalized);
    if (number && number.value !== String(normalized)) number.value = String(normalized);
    S.plan = null;
    markDirty();
    requestDraw();
  };
  range.addEventListener('pointerdown', () => { before = cloneDoc(); });
  range.addEventListener('input', () => apply(range.value));
  range.addEventListener('change', () => {
    if (before) { pushUndo(before, label); before = null; }
    afterChange();
  });
  number?.addEventListener('change', () => commitDoc(label, () => setter(clamp(numberValue(number.value, 0), min, max))));
}

function renderMultiProperties(body) {
  const bbox = currentBBox();
  body.innerHTML = `
    <div class="prop-title"><b>Выбрано объектов: ${S.selection.length}</b><span class="type-badge">группа</span></div>
    ${bbox ? `<div class="card"><div class="stat-line"><span>Габарит</span><b>${fmt(bbox.width, 2)} × ${fmt(bbox.height, 2)} мм</b></div><div class="stat-line"><span>Позиция</span><b>X ${fmt(bbox.minX)} · Y ${fmt(bbox.minY)}</b></div></div>` : ''}
    <div class="card">
      <div class="card-title">Выравнивание</div>
      <div class="icon-row">
        <button class="icon-btn" data-align="left" title="По левому краю">${icon('align-left', 16)}</button>
        <button class="icon-btn" data-align="center-x" title="По центру по X">${icon('align-center', 16)}</button>
        <button class="icon-btn" data-align="right" title="По правому краю">${icon('align-right', 16)}</button>
        <button class="icon-btn" data-align="bottom" title="По низу">${icon('align-bottom', 16)}</button>
        <button class="icon-btn" data-align="middle-y" title="По центру по Y">${icon('align-middle', 16)}</button>
        <button class="icon-btn" data-align="top" title="По верху">${icon('align-top', 16)}</button>
      </div>
      <div class="btn-grid" style="margin-top:7px">
        <button id="distribute-h" class="btn ghost">Распределить по X</button>
        <button id="distribute-v" class="btn ghost">Распределить по Y</button>
      </div>
    </div>
    <div class="card">
      <div class="card-title">Контуры</div>
      <div class="btn-grid three">
        <button class="btn ghost" id="bool-union" title="Объединить">${icon('union', 14)}</button>
        <button class="btn ghost" id="bool-difference" title="Вычесть">${icon('subtract', 14)}</button>
        <button class="btn ghost" id="bool-intersection" title="Пересечение">${icon('intersect', 14)}</button>
      </div>
      <div class="tiny dim" style="margin-top:6px">Первый выделенный объект — основа для вычитания и пересечения.</div>
    </div>
    <div class="card">
      <div class="card-title">Части и контуры</div>
      <div class="btn-grid">
        <button id="multi-split" class="btn ghost">${icon('split', 14)} Разбить на части</button>
        <button id="multi-merge" class="btn ghost">${icon('merge', 14)} В один объект</button>
      </div>
      <button id="multi-offset" class="btn ghost" style="width:100%;margin-top:6px">${icon('offset', 14)} Наружный / внутренний контур…</button>
      <div class="tiny dim" style="margin-top:6px">Разбейте объект на контуры, выделите нужный кусок и смените ему слой — он будет резаться или гравироваться отдельно.</div>
    </div>
    <div class="card">
      <div class="card-title">Действия</div>
      <div class="btn-grid">
        <button id="multi-array" class="btn ghost">Массив…</button>
        <button id="multi-nest" class="btn ghost">Разложить</button>
        <button id="multi-flip-h" class="btn ghost">Отразить H</button>
        <button id="multi-flip-v" class="btn ghost">Отразить V</button>
        <button id="multi-center" class="btn ghost">В центр стола</button>
        <button id="multi-layer" class="btn ghost">Слой…</button>
        <button id="multi-duplicate" class="btn ghost">Дублировать</button>
      </div>
      <button id="multi-delete" class="btn danger" style="width:100%;margin-top:7px">Удалить выделенные</button>
    </div>
    <div class="card">
      <div class="card-title">Общий слой</div>
      <select id="multi-layer-select">${layerOptionsHtml(activeLayer()?.id)}</select>
      <button id="multi-assign-layer" class="btn ghost" style="width:100%;margin-top:6px">Перенести на выбранный слой</button>
    </div>`;
  $$('[data-align]').forEach((button) => button.addEventListener('click', () => alignSelection(button.dataset.align)));
  on($('#distribute-h'), 'click', () => distributeSelection('h'));
  on($('#distribute-v'), 'click', () => distributeSelection('v'));
  on($('#bool-union'), 'click', () => doBoolean('union'));
  on($('#bool-difference'), 'click', () => doBoolean('difference'));
  on($('#bool-intersection'), 'click', () => doBoolean('intersection'));
  on($('#multi-split'), 'click', () => splitObjectsToContours(selectedObjects()));
  on($('#multi-merge'), 'click', mergeSelectedObjects);
  on($('#multi-offset'), 'click', () => openOffsetDialog());
  on($('#multi-array'), 'click', openArrayDialog);
  on($('#multi-nest'), 'click', openNestDialog);
  on($('#multi-flip-h'), 'click', () => flipSelection('h'));
  on($('#multi-flip-v'), 'click', () => flipSelection('v'));
  on($('#multi-center'), 'click', centerSelection);
  on($('#multi-duplicate'), 'click', () => duplicateSelection());
  on($('#multi-delete'), 'click', deleteSelection);
  on($('#multi-layer'), 'click', () => setTab('layer'));
  on($('#multi-assign-layer'), 'click', () => {
    const target = $('#multi-layer-select')?.value;
    if (!target) return;
    commitDoc('Перенос на слой', () => {
      for (const object of selectedObjects()) object.layerId = target;
    });
  });
}

function renderLayerEditor(body) {
  const layer = activeLayer();
  if (!layer) return;
  const count = S.doc.objects.filter((object) => object.layerId === layer.id).length;
  body.innerHTML = `
    <div class="prop-title"><span class="swatch" style="background:${layer.color};color:${layer.color}"></span><b>${escapeHtml(layer.name)}</b><span class="type-badge">слой</span></div>
    <div class="card">
      <div class="card-title">Настройки слоя</div>
      <label class="field"><span>Имя слоя</span><input id="layer-name" type="text" value="${escapeHtml(layer.name)}"></label>
      <div class="row between" style="margin-top:8px">
        <span class="field"><span>Цвет</span><input id="layer-color" type="color" value="${layer.color}"></span>
        <label class="check"><input id="layer-visible" type="checkbox" ${layer.visible !== false ? 'checked' : ''}> Показать</label>
        <label class="check"><input id="layer-output" type="checkbox" ${layer.output !== false ? 'checked' : ''}> Выводить</label>
      </div>
      <div class="segmented" style="margin-top:9px">
        <button data-mode="line" class="${layer.mode !== 'fill' ? 'active' : ''}">Линия</button>
        <button data-mode="fill" class="${layer.mode === 'fill' ? 'active' : ''}">Заливка</button>
      </div>
    </div>
    <div class="card">
      <div class="card-title">Режим резания</div>
      <div class="range-row">
        <label>Мощность</label>
        <input id="layer-power-range" type="range" min="0" max="100" step="1" value="${layer.power}">
        <input id="layer-power" type="number" min="0" max="100" step="1" value="${layer.power}">
      </div>
      <div class="range-row">
        <label>Скорость</label>
        <input id="layer-speed-range" type="range" min="10" max="10000" step="10" value="${layer.speed}">
        <input id="layer-speed" type="number" min="10" max="10000" step="10" value="${layer.speed}">
      </div>
      <div class="range-row">
        <label>Проходы</label>
        <input id="layer-passes-range" type="range" min="1" max="30" step="1" value="${layer.passes}">
        <input id="layer-passes" type="number" min="1" max="30" step="1" value="${layer.passes}">
      </div>
      <div class="tiny dim" style="margin-top:6px">Скорость — мм/мин, мощность — % от $30.</div>
    </div>
    <div class="card">
      <div class="card-title">Компенсация края и реза</div>
      <div class="range-row">
        <label>Overscan</label>
        <input id="layer-overscan-range" type="range" min="0" max="10" step="0.1" value="${layer.overscan ?? 0}">
        <input id="layer-overscan" type="number" min="0" max="10" step="0.1" value="${layer.overscan ?? 0}">
      </div>
      <div class="tiny dim">0 = авто для растра (по ускорению и задержке лазера)</div>
      <div class="range-row">
        <label>Kerf</label>
        <input id="layer-kerf-range" type="range" min="0" max="0.5" step="0.01" value="${layer.kerf ?? 0}">
        <input id="layer-kerf" type="number" min="0" max="0.5" step="0.01" value="${layer.kerf ?? 0}">
      </div>
      <label class="field" style="margin-top:7px"><span>Режим kerf</span>
        <select id="layer-kerf-mode">
          <option value="compensation" ${(layer.kerfMode || 'compensation') === 'compensation' ? 'selected' : ''}>Автокомпенсация реза</option>
          <option value="designer" ${layer.kerfMode === 'designer' ? 'selected' : ''}>Дизайнерский отступ</option>
          <option value="none" ${layer.kerfMode === 'none' ? 'selected' : ''}>Не применять</option>
        </select>
      </label>
      <div class="range-row" style="margin-top:7px">
        <label>Мощность в углу, %</label>
        <input id="layer-corner-range" type="range" min="0" max="100" step="1" value="${layer.cornerPower ?? 80}">
        <input id="layer-corner" type="number" min="0" max="100" step="1" value="${layer.cornerPower ?? 80}">
      </div>
      <div class="range-row">
        <label>Длина угла, мм</label>
        <input id="layer-corner-length-range" type="range" min="0.1" max="5" step="0.1" value="${layer.cornerLength ?? 0.6}">
        <input id="layer-corner-length" type="number" min="0.1" max="5" step="0.1" value="${layer.cornerLength ?? 0.6}">
      </div>
      <div class="tiny dim" style="margin-top:6px">Kerf смещает внешние контуры наружу и отверстия внутрь. Overscan задаёт выезд для растра в мм.</div>
    </div>
    <div class="card">
      <div class="card-title">Bridge / перемычки</div>
      <label class="check"><input id="layer-tabs" type="checkbox" ${layer.tabsEnabled ? 'checked' : ''}> Добавлять перемычки на замкнутых контурах</label>
      <div class="range-row" style="margin-top:7px">
        <label>Количество</label>
        <input id="layer-tabs-count-range" type="range" min="2" max="6" step="1" value="${layer.tabsCount ?? 3}">
        <input id="layer-tabs-count" type="number" min="2" max="6" step="1" value="${layer.tabsCount ?? 3}">
      </div>
      <div class="range-row">
        <label>Ширина, мм</label>
        <input id="layer-tabs-width-range" type="range" min="0.2" max="3" step="0.1" value="${layer.tabsWidth ?? 1}">
        <input id="layer-tabs-width" type="number" min="0.2" max="3" step="0.1" value="${layer.tabsWidth ?? 1}">
      </div>
      <div class="tiny dim" style="margin-top:6px">Лазер выключается на участке перемычки; детали остаются на листе до последнего прохода.</div>
    </div>
    <div class="card">
      <div class="card-title">Многопроходный рез</div>
      <div class="range-row">
        <label>Z-shift, мм</label>
        <input id="layer-z-range" type="range" min="0" max="10" step="0.01" value="${layer.zStep ?? 0}">
        <input id="layer-z" type="number" min="0" max="10" step="0.01" value="${layer.zStep ?? 0}">
      </div>
      <div class="range-row">
        <label>Пауза, с</label>
        <input id="layer-pass-pause-range" type="range" min="0" max="60" step="0.1" value="${layer.passPause ?? 0}">
        <input id="layer-pass-pause" type="number" min="0" max="60" step="0.1" value="${layer.passPause ?? 0}">
      </div>
      <label class="check" style="margin-top:8px"><input id="layer-power-ramp" type="checkbox" ${layer.powerRamp ? 'checked' : ''}> Плавно нарастать мощность по проходам</label>
      <div class="tiny dim" style="margin-top:6px">Z-shift используется только если станок поддерживает управляющие Z-команды.</div>
    </div>
    <div class="card" ${layer.mode === 'fill' ? '' : 'style="opacity:.75"'}>
      <div class="card-title">Заливка</div>
      <div class="range-row">
        <label>Интервал</label>
        <input id="layer-interval-range" type="range" min="0.02" max="1" step="0.01" value="${layer.interval}">
        <input id="layer-interval" type="number" min="0.02" max="1" step="0.01" value="${layer.interval}">
      </div>
      <div class="range-row">
        <label>Угол</label>
        <input id="layer-angle-range" type="range" min="0" max="180" step="1" value="${layer.angle}">
        <input id="layer-angle" type="number" min="0" max="180" step="1" value="${layer.angle}">
      </div>
      <label class="check" style="margin-top:8px"><input id="layer-outline" type="checkbox" ${layer.outline ? 'checked' : ''}> Дополнительно обвести контуром</label>
    </div>
    <div class="card">
      <div class="card-title">Информация</div>
      <div class="stat-line"><span>Объектов на слое</span><b>${count}</b></div>
      <div class="stat-line"><span>Режим</span><b>${layer.mode === 'fill' ? 'Заливка' : 'Линия'}</b></div>
      <div class="stat-line"><span>Порядок резки</span><b>${S.doc.layers.findIndex((entry) => entry.id === layer.id) + 1} из ${S.doc.layers.length}</b></div>
      <div class="btn-grid" style="margin-top:8px">
        <button id="layer-materials" class="btn ghost">Материалы</button>
        <button id="layer-delete-btn" class="btn danger">Удалить слой</button>
      </div>
    </div>`;

  bindChange('#layer-name', (value) => {
    const name = value.trim() || 'Слой';
    if (name === layer.name) return;
    commitDoc('Имя слоя', () => {
      layer.name = name;
    });
  });
  bindChange('#layer-color', (value) => commitDoc('Цвет слоя', () => { layer.color = value.toUpperCase(); }));
  on($('#layer-visible'), 'change', (event) => {
    commitDoc('Видимость слоя', () => {
      layer.visible = event.target.checked;
    });
  });
  on($('#layer-output'), 'change', (event) => {
    commitDoc('Вывод слоя', () => {
      layer.output = event.target.checked;
    });
  });
  $$('[data-mode]').forEach((button) => button.addEventListener('click', () => {
    if (button.dataset.mode === layer.mode) return;
    commitDoc('Режим слоя', () => {
      layer.mode = button.dataset.mode;
    });
  }));
  bindLiveRange('#layer-power-range', '#layer-power', (value) => clamp(Math.round(numberValue(value, layer.power)), 0, 100), (value) => { layer.power = value; }, 'Мощность');
  bindLiveRange('#layer-speed-range', '#layer-speed', (value) => clamp(Math.round(numberValue(value, layer.speed)), 10, 10000), (value) => { layer.speed = value; }, 'Скорость');
  bindLiveRange('#layer-passes-range', '#layer-passes', (value) => clamp(Math.round(numberValue(value, layer.passes)), 1, 30), (value) => { layer.passes = value; }, 'Проходы');
  bindLiveRange('#layer-interval-range', '#layer-interval', (value) => clamp(numberValue(value, layer.interval), 0.02, 1), (value) => { layer.interval = value; }, 'Интервал');
  bindLiveRange('#layer-angle-range', '#layer-angle', (value) => clamp(numberValue(value, layer.angle), 0, 180), (value) => { layer.angle = value; }, 'Угол');
  bindLiveRange('#layer-overscan-range', '#layer-overscan', (value) => clamp(numberValue(value, 0), 0, 10), (value) => { layer.overscan = value; }, 'Overscan');
  bindLiveRange('#layer-kerf-range', '#layer-kerf', (value) => clamp(numberValue(value, 0), 0, 0.5), (value) => { layer.kerf = value; }, 'Kerf');
  bindLiveRange('#layer-corner-range', '#layer-corner', (value) => clamp(Math.round(numberValue(value, 30)), 0, 100), (value) => { layer.cornerPower = value; }, 'Мощность в углу');
  bindLiveRange('#layer-corner-length-range', '#layer-corner-length', (value) => clamp(numberValue(value, 0.6), 0.1, 5), (value) => { layer.cornerLength = value; }, 'Длина угла');
  bindLiveRange('#layer-tabs-count-range', '#layer-tabs-count', (value) => clamp(Math.round(numberValue(value, 3)), 2, 6), (value) => { layer.tabsCount = value; }, 'Количество перемычек');
  bindLiveRange('#layer-tabs-width-range', '#layer-tabs-width', (value) => clamp(numberValue(value, 1), 0.2, 3), (value) => { layer.tabsWidth = value; }, 'Ширина перемычки');
  on($('#layer-tabs'), 'change', (event) => commitDoc('Перемычки', () => { layer.tabsEnabled = event.target.checked; }));
  bindLiveRange('#layer-z-range', '#layer-z', (value) => clamp(numberValue(value, 0), 0, 10), (value) => { layer.zStep = value; }, 'Z-shift');
  bindLiveRange('#layer-pass-pause-range', '#layer-pass-pause', (value) => clamp(numberValue(value, 0), 0, 60), (value) => { layer.passPause = value; }, 'Пауза');
  on($('#layer-power-ramp'), 'change', (event) => commitDoc('Ramp мощности', () => { layer.powerRamp = event.target.checked; }));
  bindChange('#layer-kerf-mode', (value) => commitDoc('Режим kerf', () => { layer.kerfMode = ['compensation', 'designer', 'none'].includes(value) ? value : 'compensation'; }));
  on($('#layer-outline'), 'change', (event) => commitDoc('Обводка заливки', () => { layer.outline = event.target.checked; }));
  on($('#layer-materials'), 'click', () => setTab('materials'));
  on($('#layer-delete-btn'), 'click', () => deleteLayer(layer.id));
}

function bindLiveRange(rangeSelector, numberSelector, normalize, setter, label) {
  const range = $(rangeSelector);
  const number = $(numberSelector);
  if (!range) return;
  let before = null;
  const apply = (value, fromNumber) => {
    const normalized = normalize(value);
    setter(normalized);
    if (range.value !== String(normalized)) range.value = String(normalized);
    if (number && number.value !== String(normalized)) number.value = String(normalized);
    S.plan = null;
    S.planVersion++;
    markDirty();
    requestDraw();
    updateChips();
    updateStatus();
  };
  range.addEventListener('pointerdown', () => {
    before = cloneDoc();
  });
  range.addEventListener('input', () => apply(range.value));
  range.addEventListener('change', () => {
    if (before) {
      pushUndo(before, label);
      before = null;
    }
    afterChange();
  });
  number?.addEventListener('change', () => {
    const value = normalize(number.value);
    if (value === (Number(range.value) || 0)) {
      number.value = String(value);
      return;
    }
    commitDoc(label, () => {
      setter(value);
    });
  });
}

function renderMaterials(body) {
  const layer = activeLayer();
  body.innerHTML = `
    <div class="card">
      <div class="card-title">Библиотека материалов</div>
      <div class="tiny muted" style="line-height:1.55">Значения для диодного лазера ~10 Вт. Это отправная точка: подбирайте режим на тестовом образце.</div>
      <div class="chip" style="margin-top:8px;display:inline-block;color:${layer?.color || '#fff'}">Слой: ${escapeHtml(layer?.name || '—')}</div>
    </div>
    ${MATERIALS.map((group) => `
      <div class="material-group card">
        <div class="card-title">${escapeHtml(group.group)}</div>
        ${group.items.map((item) => `
          <div class="material-item">
            <div class="material-name">${escapeHtml(item.name)}${item.engrave?.note ? `<small>${escapeHtml(item.engrave.note)}</small>` : ''}</div>
            <div class="material-actions">
              ${item.cut ? `<button data-material="${item.id}" data-kind="cut">Резка</button>` : ''}
              ${item.engrave ? `<button data-material="${item.id}" data-kind="engrave">Гравировка</button>` : ''}
            </div>
          </div>`).join('')}
      </div>`).join('')}
    <div class="material-note">Мощность указана в процентах, скорость — мм/мин. Для резки фанеры и МДФ может потребоваться несколько проходов. Всегда проверяйте фокус и обдув.</div>`;
  $$('[data-material]').forEach((button) => {
    button.addEventListener('click', () => {
      const group = MATERIALS.find((entry) => entry.items.some((item) => item.id === button.dataset.material));
      const item = group?.items.find((entry) => entry.id === button.dataset.material);
      const layerEntry = activeLayer();
      if (!item || !layerEntry) return;
      const preset = item[button.dataset.kind];
      commitDoc('Материал', () => {
        Object.assign(layerEntry, applyMaterialToLayer(layerEntry, item, button.dataset.kind));
      });
      toast(`Применено: ${item.name}`, 'ok', `${button.dataset.kind === 'cut' ? 'Резка' : 'Гравировка'} · ${preset.power}% · ${preset.speed} мм/мин · ${preset.passes || 1} прох.`);
      setTab('layer');
    });
  });
}

// ── Действия с объектами ───────────────────────────────────
function handleObjectAction(action, object) {
  if (action === 'delete') {
    deleteSelection();
    return;
  }
  if (action === 'duplicate') {
    const before = cloneDoc();
    const clone = structuredClone(object);
    clone.id = uid('obj');
    clone.m = multiply(translation(5, 5), object.m);
    clone.name = `${object.name} копия`;
    S.doc.objects.push(clone);
    pushUndo(before, 'Дублировать');
    S.selection = [clone.id];
    afterChange();
    return;
  }
  if (action === 'center') {
    centerSelection();
    return;
  }
  if (action === 'flip-h') {
    flipSelection('h');
    return;
  }
  if (action === 'flip-v') {
    flipSelection('v');
  }
}

function configureObjectHistory(label, mutate) {
  commitDoc(label, mutate);
}

function updateTextProperties(object, changes) {
  const merged = {
    text: object.text,
    fontSize: object.fontSize,
    letterSpacing: object.letterSpacing,
    align: object.align,
    ...changes,
  };
  const rendered = renderText(merged.text, merged);
  if (!rendered.subs.length) return;
  commitDoc('Текст', () => {
    Object.assign(object, changes, { subs: rendered.subs, width: rendered.width, height: rendered.height });
    if (changes.text !== undefined) object.text = merged.text;
    if (changes.fontSize !== undefined) object.fontSize = merged.fontSize;
    if (changes.letterSpacing !== undefined) object.letterSpacing = merged.letterSpacing;
    if (changes.align !== undefined) object.align = merged.align;
  });
}

function convertTextToPath(object) {
  commitDoc('Текст в контур', () => {
    object.type = 'path';
    object.name = object.name || 'Текст';
    delete object.text;
    delete object.fontSize;
    delete object.letterSpacing;
    delete object.align;
  });
  toast('Текст преобразован в контур', 'ok');
}

function deleteSelection() {
  if (!S.selection.length) return;
  const ids = new Set(S.selection);
  commitDoc('Удалить', () => {
    S.doc.objects = S.doc.objects.filter((object) => !ids.has(object.id));
    S.selection = [];
  });
}

function duplicateSelection() {
  if (!S.selection.length) return;
  const clones = [];
  for (const object of selectedObjects()) {
    const clone = structuredClone(object);
    clone.id = uid(object.type === 'text' ? 'txt' : object.type === 'image' ? 'img' : 'obj');
    clone.m = multiply(translation(5, 5), object.m);
    clone.name = `${object.name} копия`;
    clones.push(clone);
  }
  commitDoc('Дублировать', () => {
    S.doc.objects.push(...clones);
    S.selection = clones.map((object) => object.id);
  });
}

function splitObjectsToContours(objects = selectedObjects()) {
  const candidates = objects.filter((object) => object.type !== 'image' && object.subs?.length > 1);
  if (!candidates.length) {
    toast('Нечего разбивать', 'info', 'Выделите объект, в котором больше одного контура.');
    return;
  }
  const before = cloneDoc();
  const created = [];
  const removed = new Set();
  for (const object of candidates) {
    removed.add(object.id);
    object.subs.forEach((subpath, index) => {
      const clone = structuredClone(object);
      clone.id = uid('obj');
      clone.type = 'path';
      clone.subs = [{ closed: subpath.closed, pts: subpath.pts.map((point) => point.slice()) }];
      clone.name = `${object.name} · часть ${index + 1}`;
      delete clone.text;
      delete clone.fontSize;
      delete clone.letterSpacing;
      delete clone.align;
      created.push(clone);
    });
  }
  S.doc.objects = S.doc.objects.filter((object) => !removed.has(object.id));
  S.doc.objects.push(...created);
  S.selection = created.map((object) => object.id);
  pushUndo(before, 'Разбить на контуры');
  afterChange();
  toast(`Разбито на контуры: ${created.length}`, 'ok', 'Теперь можно выделять отдельные части и менять им слой.');
  setTab('props');
}

function mergeSelectedObjects() {
  const objects = selectedObjects().filter((object) => object.type !== 'image' && object.subs?.length);
  if (objects.length < 2) {
    toast('Выделите два контура или больше', 'info');
    return;
  }
  const before = cloneDoc();
  const subs = objects.flatMap((object) => transformSubs(object.subs, object.m));
  const merged = createPathObject({
    subs,
    layerId: objects[0].layerId,
    name: 'Объединённый контур',
    matrix: IDENTITY,
  });
  const ids = new Set(objects.map((object) => object.id));
  S.doc.objects = S.doc.objects.filter((object) => !ids.has(object.id));
  S.doc.objects.push(merged);
  S.selection = [merged.id];
  pushUndo(before, 'Объединить в один объект');
  afterChange();
  toast('Объекты объединены', 'ok', 'Все контуры теперь в одном объекте на одном слое.');
}

function openOffsetDialog() {
  const objects = selectedObjects().filter((object) => object.type !== 'image' && object.subs?.some((subpath) => subpath.closed));
  if (!objects.length) {
    toast('Выделите замкнутую фигуру', 'info', 'Наружный/внутренний контур строится по замкнутым контурам.');
    return;
  }
  const fallbackLayer = S.doc.layers.find((layer) => layer.mode === 'line') || S.doc.layers[0];
  const activeLine = activeLayer()?.mode === 'line' ? activeLayer() : fallbackLayer;
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Отступ строится вокруг выбранной фигуры. Обычно 2–15 мм: наружный — для вырезания по контуру с припуском, внутренний — для кармана или уменьшения детали.</p>
    <div class="segmented" id="offset-direction">
      <button data-dir="outer" class="active">Наружу +</button>
      <button data-dir="inner">Внутрь −</button>
    </div>
    <div class="range-row" style="margin-top:10px">
      <label>Отступ</label>
      <input id="offset-distance-range" type="range" min="0.5" max="50" step="0.5" value="5">
      <input id="offset-distance" type="number" min="0.5" max="50" step="0.5" value="5">
    </div>
    <div class="form-grid" style="margin-top:9px">
      <label class="field"><span>Углы</span>
        <select id="offset-join"><option value="round">Скруглённые</option><option value="miter">Прямые</option><option value="square">Квадратные</option></select>
      </label>
      <label class="field"><span>Слой</span><select id="offset-layer">${layerOptionsHtml(activeLine?.id)}</select></label>
    </div>
    <label class="check" style="margin-top:9px"><input id="offset-hide" type="checkbox"> Скрыть исходный контур</label>
    <div class="dialog-note">Контур создаётся в мировых координатах и попадает на выбранный слой. Исходник можно скрыть или удалить вручную.</div>`;
  openModal({
    title: 'Наружный / внутренний контур',
    body,
    wide: true,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Создать контур',
        kind: 'accent',
        onClick: ({ body: content }) => {
          const direction = content.querySelector('#offset-direction button.active')?.dataset.dir || 'outer';
          const distance = clamp(numberValue(content.querySelector('#offset-distance').value, 5), 0.1, 100);
          const join = content.querySelector('#offset-join').value;
          const layerId = content.querySelector('#offset-layer').value;
          const hide = content.querySelector('#offset-hide').checked;
          const before = cloneDoc();
          const created = [];
          const errors = [];
          for (const object of objects) {
            const worldSubs = transformSubs(object.subs, object.m);
            const result = offsetSubs(worldSubs, direction === 'outer' ? distance : -distance, { join });
            if (result.error) {
              errors.push(`${object.name}: ${result.error}`);
              continue;
            }
            const offsetObject = createPathObject({
              subs: result.subs,
              layerId,
              name: `${direction === 'outer' ? 'Наружный' : 'Внутренний'} контур ${fmt(distance, 2)} мм · ${object.name}`,
              matrix: IDENTITY,
            });
            if (hide) object.hidden = true;
            created.push(offsetObject);
          }
          if (!created.length) {
            toast('Контур не построен', 'error', errors[0] || 'Проверьте фигуру и отступ.');
            return false;
          }
          S.doc.objects.push(...created);
          S.selection = created.map((object) => object.id);
          pushUndo(before, 'Контур со смещением');
          afterChange();
          toast(`Создано контуров: ${created.length}`, 'ok', errors.length ? errors[0] : `Отступ ${direction === 'outer' ? 'наружу' : 'внутрь'} ${fmt(distance, 2)} мм`);
          setTab('props');
        },
      },
    ],
    onMount: ({ body: content }) => {
      content.querySelectorAll('#offset-direction button').forEach((button) => {
        button.addEventListener('click', () => {
          content.querySelectorAll('#offset-direction button').forEach((entry) => entry.classList.toggle('active', entry === button));
        });
      });
      const range = content.querySelector('#offset-distance-range');
      const number = content.querySelector('#offset-distance');
      const apply = (value) => {
        const normalized = clamp(numberValue(value, 5), 0.5, 50);
        range.value = String(normalized);
        number.value = String(normalized);
      };
      range.addEventListener('input', () => { number.value = range.value; });
      number.addEventListener('input', () => { range.value = number.value; });
      apply(5);
    },
  });
}

async function openRasterPreview(object) {
  const layer = layerById(object.layerId);
  if (!layer) return;
  try {
    toast('Готовлю предпросмотр растра…', 'info');
    const dataUrl = await rasterPreview(object, layer, S.doc);
    const body = document.createElement('div');
    body.innerHTML = `<div class="tiny dim" style="margin-bottom:7px">Так будет выглядеть выжигание при профиле «${escapeHtml(IMAGE_PROFILES.find((p) => p.id === object.imgMode)?.name || object.imgMode)}».</div>
      <img src="${dataUrl}" alt="Предпросмотр растра" style="width:100%;max-height:60vh;object-fit:contain;background:#fff;border-radius:8px;border:1px solid var(--line)">`;
    openModal({ title: 'Предпросмотр растра', body, wide: true, buttons: [{ label: 'Закрыть', kind: 'accent' }] });
  } catch (error) {
    toast('Не удалось построить предпросмотр', 'error', error.message);
  }
}

async function openCameraDialog() {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Камера недоступна', 'error', 'Нужен браузер/Electron с поддержкой getUserMedia.');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (error) {
    toast('Не удалось открыть камеру', 'error', error.message);
    return;
  }
  const body = document.createElement('div');
  body.innerHTML = `<video id="camera-video" autoplay playsinline style="width:100%;border-radius:8px;background:#000"></video>
    <div class="dialog-note">Снимок будет добавлен как обычное изображение. Для точного совмещения со столом используйте маркеры и калибровку объектива — это отдельный этап.</div>`;
  const modal = openModal({
    title: 'Снимок с камеры',
    body,
    wide: true,
    buttons: [
      { label: 'Отмена', kind: 'ghost', onClick: () => true },
      {
        label: 'Снять кадр',
        kind: 'accent',
        onClick: async ({ body: content }) => {
          const video = content.querySelector('#camera-video');
          if (!video.videoWidth) {
            toast('Кадр ещё не готов', 'error');
            return false;
          }
          const canvas = document.createElement('canvas');
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          canvas.getContext('2d').drawImage(video, 0, 0);
          stream.getTracks().forEach((track) => track.stop());
          await addImageData(canvas.toDataURL('image/png'), 'Камера', null);
        },
      },
    ],
    onMount: ({ body: content }) => {
      const video = content.querySelector('#camera-video');
      video.srcObject = stream;
      video.play().catch(() => {});
    },
    onClose: () => stream.getTracks().forEach((track) => track.stop()),
  });
  return modal;
}

async function openCameraCalibrationDialog() {
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('Камера недоступна', 'error', 'Нужен браузер/Electron с поддержкой getUserMedia.');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (error) {
    toast('Не удалось открыть камеру', 'error', error.message);
    return;
  }
  let captured = null;
  let sourcePoints = [];
  let dragIndex = -1;
  let canvas;
  let context;
  let imageBox = null;
  const body = document.createElement('div');
  body.innerHTML = `<div class="tiny dim" style="margin-bottom:7px">Снимите кадр, затем поставьте четыре точки в углы рабочего поля на фото. Порядок: левый нижний → правый нижний → правый верхний → левый верхний.</div>
    <video id="camera-cal-video" autoplay playsinline style="width:100%;max-height:48vh;border-radius:8px;background:#000"></video>
    <canvas id="camera-cal-canvas" width="1000" height="620" style="display:none;width:100%;border-radius:8px;background:#05070a;touch-action:none"></canvas>
    <div class="form-grid" style="margin-top:8px">
      <label class="field"><span>Прозрачность, %</span><input id="camera-opacity" type="range" min="5" max="85" step="1" value="35"></label>
      <label class="field"><span>Порядок точек</span><div class="chip" style="border-radius:7px;padding:6px 8px">4 угла</div></label>
    </div>
    <div class="dialog-note">Точки — это углы стола на изображении. Совмещение работает для плоской поверхности; для высоких объектов нужна отдельная калибровка.</div>`;
  const drawCalibration = () => {
    if (!canvas || !captured) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const padding = 22;
    const scale = Math.min((canvas.width - padding * 2) / captured.width, (canvas.height - padding * 2) / captured.height);
    const drawW = captured.width * scale;
    const drawH = captured.height * scale;
    const offsetX = (canvas.width - drawW) / 2;
    const offsetY = (canvas.height - drawH) / 2;
    imageBox = { scale, offsetX, offsetY, drawW, drawH };
    context.fillStyle = '#05070a';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(captured, offsetX, offsetY, drawW, drawH);
    context.strokeStyle = 'rgba(255,157,46,.9)';
    context.lineWidth = 2;
    context.beginPath();
    sourcePoints.forEach((point, index) => {
      const x = offsetX + point[0] * scale;
      const y = offsetY + point[1] * scale;
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.closePath();
    context.stroke();
    sourcePoints.forEach((point, index) => {
      const x = offsetX + point[0] * scale;
      const y = offsetY + point[1] * scale;
      context.beginPath();
      context.arc(x, y, 9, 0, Math.PI * 2);
      context.fillStyle = index === 0 ? '#ff9d2e' : '#5ad1ff';
      context.fill();
      context.strokeStyle = '#fff1d6';
      context.lineWidth = 2;
      context.stroke();
      context.fillStyle = '#081018';
      context.font = 'bold 11px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(String(index + 1), x, y + 0.5);
    });
  };
  const screenToImage = (event) => {
    if (!imageBox) return null;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    return [
      Math.max(0, Math.min(captured.width, (x - imageBox.offsetX) / imageBox.scale)),
      Math.max(0, Math.min(captured.height, (y - imageBox.offsetY) / imageBox.scale)),
    ];
  };
  const modal = openModal({
    title: 'Калибровка камеры по 4 маркерам',
    body,
    wide: true,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Снять кадр',
        kind: 'ghost',
        onClick: () => {
          const video = body.querySelector('#camera-cal-video');
          if (!video.videoWidth) {
            toast('Кадр ещё не готов', 'error');
            return false;
          }
          captured = document.createElement('canvas');
          captured.width = video.videoWidth;
          captured.height = video.videoHeight;
          captured.getContext('2d').drawImage(video, 0, 0);
          sourcePoints = [[0, 0], [captured.width, 0], [captured.width, captured.height], [0, captured.height]];
          canvas = body.querySelector('#camera-cal-canvas');
          context = canvas.getContext('2d');
          canvas.style.display = 'block';
          video.style.display = 'none';
          drawCalibration();
          return false;
        },
      },
      {
        label: 'Наложить на стол',
        kind: 'accent',
        onClick: async () => {
          if (!captured || sourcePoints.length !== 4) {
            toast('Сначала снимите кадр', 'error');
            return false;
          }
          const destination = [[0, 0], [S.doc.w, 0], [S.doc.w, S.doc.h], [0, S.doc.h]];
          const homography = fitAffineHomography(sourcePoints, destination);
          if (!homography) {
            toast('Точки вырождены', 'error', 'Расставьте четыре точки по углам, не в линию.');
            return false;
          }
          try {
            const image = await loadImage(captured.toDataURL('image/png'));
            S.camera = {
              visible: true,
              dataUrl: captured.toDataURL('image/png'),
              homography,
              opacity: clamp(numberValue(body.querySelector('#camera-opacity').value, 35), 5, 85) / 100,
              image,
            };
            requestDraw();
            toast('Камера совмещена со столом', 'ok', 'Слой камеры можно скрыть в меню «Вид».');
          } catch (error) {
            toast('Не удалось наложить камеру', 'error', error.message);
            return false;
          }
        },
      },
    ],
    onMount: ({ body: content }) => {
      const video = content.querySelector('#camera-cal-video');
      video.srcObject = stream;
      video.play().catch(() => {});
      const canvasEl = content.querySelector('#camera-cal-canvas');
      canvasEl.addEventListener('pointerdown', (event) => {
        const point = screenToImage(event);
        if (!point || !captured) return;
        let nearest = -1;
        let distance = 18;
        sourcePoints.forEach((current, index) => {
          const screenX = imageBox.offsetX + current[0] * imageBox.scale;
          const screenY = imageBox.offsetY + current[1] * imageBox.scale;
          const rect = canvasEl.getBoundingClientRect();
          const px = ((event.clientX - rect.left) / rect.width) * canvasEl.width;
          const py = ((event.clientY - rect.top) / rect.height) * canvasEl.height;
          const d = Math.hypot(px - screenX, py - screenY);
          if (d < distance) {
            distance = d;
            nearest = index;
          }
        });
        if (nearest >= 0) {
          dragIndex = nearest;
          canvasEl.setPointerCapture(event.pointerId);
        }
      });
      canvasEl.addEventListener('pointermove', (event) => {
        if (dragIndex < 0) return;
        const point = screenToImage(event);
        if (point) {
          sourcePoints[dragIndex] = point;
          drawCalibration();
        }
      });
      const stopDrag = () => { dragIndex = -1; };
      canvasEl.addEventListener('pointerup', stopDrag);
      canvasEl.addEventListener('pointercancel', stopDrag);
      content.querySelector('#camera-opacity').addEventListener('input', () => {});
    },
    onClose: () => stream.getTracks().forEach((track) => track.stop()),
  });
  return modal;
}

async function openTraceDialog(object) {
  const layer = layerById(object.layerId) || activeLayer();
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Растр будет обведён по границам чёрного. Это контурная трассировка, не «центральная линия».</p>
    <div class="range-row">
      <label>Порог</label>
      <input id="trace-threshold-range" type="range" min="0" max="255" step="1" value="${object.threshold || 128}">
      <input id="trace-threshold" type="number" min="0" max="255" step="1" value="${object.threshold || 128}">
    </div>
    <div class="form-grid" style="margin-top:8px">
      <label class="field"><span>Упрощение, мм</span><input id="trace-simplify" type="number" min="0.05" max="5" step="0.05" value="0.25"></label>
      <label class="field"><span>Макс. размер, px</span><input id="trace-size" type="number" min="100" max="2400" step="50" value="1200"></label>
    </div>
    <label class="check" style="margin-top:8px"><input id="trace-invert" type="checkbox" ${object.invert ? 'checked' : ''}> Инвертировать</label>
    <label class="check"><input id="trace-hide" type="checkbox" checked> Скрыть исходное изображение</label>
    <div class="dialog-note">Создаётся один объект с замкнутыми контурами на текущем слое. Проверьте результат в узловом редакторе.</div>`;
  openModal({
    title: 'Трассировка изображения',
    body,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Трассировать',
        kind: 'accent',
        onClick: async ({ body: content }) => {
          try {
            const threshold = clamp(Math.round(numberValue(content.querySelector('#trace-threshold').value, 128)), 0, 255);
            const simplifyMm = clamp(numberValue(content.querySelector('#trace-simplify').value, 0.25), 0.05, 5);
            const maxSize = clamp(Math.round(numberValue(content.querySelector('#trace-size').value, 1200)), 100, 2400);
            const img = await loadImage(object.src);
            const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
            const width = Math.max(2, Math.round(img.width * scale));
            const height = Math.max(2, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            const pixels = ctx.getImageData(0, 0, width, height).data;
            const pxPerMm = width / Math.max(0.01, object.w);
            const contours = traceBinaryContours(width, height, pixels, {
              threshold,
              invert: content.querySelector('#trace-invert').checked,
              simplify: Math.max(0.3, simplifyMm * pxPerMm),
            });
            if (!contours.length) {
              toast('Контуры не найдены', 'error', 'Попробуйте другой порог или инвертирование.');
              return false;
            }
            const subs = [];
            for (const contour of contours) {
              const pts = contour.map(([x, y]) => {
                const localX = (x / width) * object.w;
                const localY = object.h - (y / height) * object.h;
                return apply(object.m, localX, localY);
              });
              if (pts.length >= 4) subs.push({ closed: true, pts });
            }
            if (!subs.length) {
              toast('Контуры слишком короткие', 'error');
              return false;
            }
            const before = cloneDoc();
            const traced = createPathObject({
              subs,
              layerId: layer.id,
              name: `${object.name} · трассировка`,
              matrix: IDENTITY,
            });
            if (content.querySelector('#trace-hide').checked) object.hidden = true;
            S.doc.objects.push(traced);
            S.selection = [traced.id];
            pushUndo(before, 'Трассировка растра');
            afterChange();
            toast('Трассировка готова', 'ok', `Контуров: ${subs.length}`);
          } catch (error) {
            toast('Не удалось трассировать', 'error', error.message);
            return false;
          }
        },
      },
    ],
    onMount: ({ body: content }) => {
      const range = content.querySelector('#trace-threshold-range');
      const number = content.querySelector('#trace-threshold');
      range.addEventListener('input', () => { number.value = range.value; });
      number.addEventListener('input', () => { range.value = number.value; });
    },
  });
}


function alignSelection(kind) {
  const objects = selectedObjects();
  if (objects.length < 2) return;
  const bbox = selectionBBox(S.doc.objects, S.selection);
  if (!bbox) return;
  commitDoc('Выравнивание', () => {
    for (const object of objects) {
      const box = objectBBox(object);
      if (!box) continue;
      let dx = 0;
      let dy = 0;
      if (kind === 'left') dx = bbox.minX - box.minX;
      else if (kind === 'right') dx = bbox.maxX - box.maxX;
      else if (kind === 'center-x') dx = bbox.cx - box.cx;
      else if (kind === 'bottom') dy = bbox.minY - box.minY;
      else if (kind === 'top') dy = bbox.maxY - box.maxY;
      else if (kind === 'middle-y') dy = bbox.cy - box.cy;
      if (dx || dy) object.m = multiply(translation(dx, dy), object.m);
    }
  });
}

function distributeSelection(axis) {
  const objects = selectedObjects();
  if (objects.length < 3) {
    toast('Нужно минимум три объекта', 'info');
    return;
  }
  const entries = objects
    .map((object) => ({ object, box: objectBBox(object) }))
    .filter((entry) => entry.box)
    .sort((a, b) => (axis === 'h' ? a.box.cx - b.box.cx : a.box.cy - b.box.cy));
  if (entries.length < 3) return;
  const first = entries[0].box;
  const last = entries[entries.length - 1].box;
  const start = axis === 'h' ? first.cx : first.cy;
  const end = axis === 'h' ? last.cx : last.cy;
  const step = (end - start) / (entries.length - 1);
  commitDoc('Распределение', () => {
    entries.forEach((entry, index) => {
      const current = axis === 'h' ? entry.box.cx : entry.box.cy;
      const target = start + step * index;
      const delta = target - current;
      if (Math.abs(delta) < 1e-9) return;
      entry.object.m = multiply(axis === 'h' ? translation(delta, 0) : translation(0, delta), entry.object.m);
    });
  });
}

function flipSelection(axis) {
  if (!S.selection.length) return;
  const bbox = currentBBox();
  if (!bbox) return;
  const Sx = multiply(translation(bbox.cx, bbox.cy), multiply(axis === 'h' ? scaling(-1, 1) : scaling(1, -1), translation(-bbox.cx, -bbox.cy)));
  commitDoc('Отразить', () => {
    for (const object of selectedObjects()) object.m = multiply(Sx, object.m);
  });
}

function centerSelection() {
  if (!S.selection.length) return;
  const bbox = currentBBox();
  if (!bbox) return;
  const dx = S.doc.w / 2 - bbox.cx;
  const dy = S.doc.h / 2 - bbox.cy;
  commitDoc('Центр стола', () => {
    for (const object of selectedObjects()) object.m = multiply(translation(dx, dy), object.m);
  });
}

function doBoolean(operation) {
  const objects = selectedObjects();
  if (objects.length < 2) {
    toast('Выделите два объекта или больше', 'info');
    return;
  }
  const result = booleanObjects(objects, operation);
  if (result.error) {
    toast('Не удалось выполнить операцию', 'error', result.error);
    return;
  }
  const ids = new Set(objects.map((object) => object.id));
  const names = { union: 'Объединение', difference: 'Вычитание', intersection: 'Пересечение' };
  const newObject = createPathObject({
    subs: result.subs,
    layerId: objects[0].layerId,
    name: names[operation] || 'Булева операция',
    matrix: IDENTITY,
  });
  commitDoc(names[operation] || 'Булева операция', () => {
    S.doc.objects = S.doc.objects.filter((object) => !ids.has(object.id));
    S.doc.objects.push(newObject);
    S.selection = [newObject.id];
  });
  toast(`${names[operation]}: готово`, 'ok', `${result.subs.length} контуров`);
}

function openNestDialog() {
  const selected = selectedObjects();
  const objects = (selected.length ? selected : S.doc.objects).filter((object) => !object.hidden && !object.locked);
  if (!objects.length) {
    toast('Нет объектов для раскладки', 'info');
    return;
  }
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Раскладка по сетке с поворотом на 90°. Это не промышленный no-fit-polygon nesting, но заметно экономит лист для наборов деталей.</p>
    <div class="form-grid">
      <label class="field"><span>Зазор, мм</span><input id="nest-gap" type="number" min="0" max="50" step="0.5" value="3"></label>
      <label class="field"><span>Объектов</span><div class="chip" style="border-radius:7px;padding:6px 8px">${objects.length}</div></label>
    </div>
    <label class="check" style="margin-top:9px"><input id="nest-rotate" type="checkbox" checked> Разрешить поворот на 90°</label>
    <label class="check" style="margin-top:6px"><input id="nest-polygon" type="checkbox" checked> Полигональная проверка пересечений (no-fit, медленнее)</label>
    <div class="dialog-note">Полигональный режим проверяет реальные контуры, а не только прямоугольники. Для десятков сложных деталей раскладка может занять несколько секунд.</div>
    <div class="dialog-note">Будут перемещены ${selected.length ? 'выделенные объекты' : 'все объекты макета'}. Не поместившиеся останутся на месте, в отчёте будет предупреждение.</div>`;
  openModal({
    title: 'Разложить на столе',
    body,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Разложить',
        kind: 'accent',
        onClick: ({ body: content }) => {
          const gap = clamp(numberValue(content.querySelector('#nest-gap').value, 3), 0, 50);
          const rotate = content.querySelector('#nest-rotate').checked;
          const polygonMode = content.querySelector('#nest-polygon').checked;
          const result = polygonMode
            ? nestPolygons(objects, S.doc.w, S.doc.h, { gap, rotations: rotate ? [0, 90, 180, 270] : [0], grid: 2 })
            : nestGrid(objects, S.doc.w, S.doc.h, { gap, rotations: rotate ? [0, 90] : [0] });
          if (!result.placed.length) {
            toast('Не удалось разложить объекты', 'error', 'Возможно, деталь больше стола.');
            return false;
          }
          const before = cloneDoc();
          for (const placed of result.placed) {
            const object = placed.object;
            const box = objectBBox(object);
            if (!box) continue;
            if (placed.angle) {
              object.m = multiply(rotation(placed.angle, box.cx, box.cy), object.m);
            }
            const nextBox = objectBBox(object);
            if (!nextBox) continue;
            object.m = multiply(
              translation(placed.bbox.minX - nextBox.minX, placed.bbox.minY - nextBox.minY),
              object.m,
            );
          }
          pushUndo(before, 'Раскладка на столе');
          afterChange();
          toast('Раскладка готова', result.overflow ? 'error' : 'ok', `Заполнение стола: ${Math.round(result.utilization * 100)}%${result.overflow ? ` · не поместилось: ${result.overflow}` : ''}`);
        },
      },
    ],
  });
}

function openVariableDataDialog() {
  const templateObject = selectedObjects().find((object) => object.type === 'text');
  if (!templateObject) {
    toast('Выделите текстовый объект-шаблон', 'info', 'Используйте {{Поле}} или {{#}} для нумерации.');
    return;
  }
  const body = document.createElement('div');
  body.innerHTML = `
    <p>CSV с заголовками. В тексте подставляются <code>{{Поле}}</code>, а <code>{{#}}</code> или <code>{{#3}}</code> — номер строки.</p>
    <label class="field"><span>CSV (разделитель — запятая)</span><textarea id="data-csv" rows="7" placeholder="name,serial\nИван,001\nПётр,002">${escapeHtml('name,serial\nИван,001\nПётр,002')}</textarea></label>
    <div class="form-grid" style="margin-top:8px">
      <label class="field"><span>Шаг X, мм</span><input id="data-step-x" type="number" step="1" value="30"></label>
      <label class="field"><span>Шаг Y, мм</span><input id="data-step-y" type="number" step="1" value="15"></label>
      <label class="field"><span>Колонок</span><input id="data-cols" type="number" min="1" max="20" value="1"></label>
      <label class="field"><span>Строк</span><div class="chip" style="border-radius:7px;padding:6px 8px" id="data-count">—</div></label>
    </div>
    <label class="check" style="margin-top:8px"><input id="data-hide-template" type="checkbox"> Скрыть исходный шаблон</label>
    <div class="dialog-note">Объект-шаблон: «${escapeHtml(templateObject.text.slice(0, 60))}». Будет создано до 200 копий.</div>`;
  openModal({
    title: 'Переменные данные из CSV',
    body,
    wide: true,
    focus: '#data-csv',
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Создать копии',
        kind: 'accent',
        onClick: ({ body: content }) => {
          const rows = parseCsv(content.querySelector('#data-csv').value);
          if (!rows.length) {
            toast('CSV пуст или без заголовков', 'error');
            return false;
          }
          if (rows.length > 200) {
            toast('Слишком много строк', 'error', 'Максимум 200.');
            return false;
          }
          const stepX = numberValue(content.querySelector('#data-step-x').value, 30);
          const stepY = numberValue(content.querySelector('#data-step-y').value, 15);
          const cols = clamp(Math.round(numberValue(content.querySelector('#data-cols').value, 1)), 1, 20);
          const hideTemplate = content.querySelector('#data-hide-template').checked;
          const templateBox = objectBBox(templateObject);
          if (!templateBox) return false;
          const before = cloneDoc();
          const created = [];
          const layer = layerById(templateObject.layerId) || activeLayer();
          rows.forEach((row, index) => {
            const text = expandTemplate(templateObject.text, row, index);
            const rendered = renderText(text, {
              size: templateObject.fontSize,
              letterSpacing: templateObject.letterSpacing,
              align: templateObject.align,
            });
            if (!rendered.subs.length) return;
            const col = index % cols;
            const line = Math.floor(index / cols);
            const object = createTextObject({
              text,
              layerId: layer.id,
              size: templateObject.fontSize,
              letterSpacing: templateObject.letterSpacing,
              align: templateObject.align,
              subs: rendered.subs,
              width: rendered.width,
              height: rendered.height,
              matrix: translation(templateBox.minX + col * stepX, templateBox.minY - line * stepY),
              name: text.slice(0, 32),
            });
            created.push(object);
          });
          if (!created.length) return false;
          if (hideTemplate) templateObject.hidden = true;
          S.doc.objects.push(...created);
          S.selection = created.map((object) => object.id);
          pushUndo(before, 'Переменные данные');
          afterChange();
          toast(`Создано: ${created.length}`, 'ok', 'Шаблон: {{Поле}} / {{#}}');
        },
      },
    ],
    onMount: ({ body: content }) => {
      const updateCount = () => {
        const rows = parseCsv(content.querySelector('#data-csv').value);
        content.querySelector('#data-count').textContent = String(rows.length);
      };
      content.querySelector('#data-csv').addEventListener('input', updateCount);
      updateCount();
    },
  });
}

function openArrayDialog() {
  if (!S.selection.length) return;
  const bbox = currentBBox();
  const modal = openModal({
    title: 'Массив копий',
    body: `<p>Размножить выделенные объекты по сетке.</p>
      <div class="form-grid">
        <label class="field"><span>Колонок</span><input id="array-cols" type="number" min="1" max="30" value="3"></label>
        <label class="field"><span>Строк</span><input id="array-rows" type="number" min="1" max="30" value="2"></label>
        <label class="field"><span>Шаг X, мм</span><input id="array-dx" type="number" step="0.5" value="${bbox ? fmt(bbox.width + 5) : 10}"></label>
        <label class="field"><span>Шаг Y, мм</span><input id="array-dy" type="number" step="0.5" value="${bbox ? fmt(bbox.height + 5) : 10}"></label>
      </div>
      <div class="dialog-note">Копии создаются вместе с исходными объектами. Всего новых объектов: <b id="array-total">—</b>.</div>`,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Создать',
        kind: 'accent',
        onClick: ({ body }) => {
          const cols = clamp(Math.round(numberValue(body.querySelector('#array-cols').value, 3)), 1, 30);
          const rows = clamp(Math.round(numberValue(body.querySelector('#array-rows').value, 2)), 1, 30);
          const dx = numberValue(body.querySelector('#array-dx').value, 10);
          const dy = numberValue(body.querySelector('#array-dy').value, 10);
          if (cols * rows * S.selection.length > 400) {
            toast('Слишком много копий', 'error', 'Максимум 400 объектов. Уменьшите сетку или выделение.');
            return false;
          }
          const originals = selectedObjects().map((object) => ({ object, m: object.m.slice() }));
          const clones = [];
          commitDoc('Массив', () => {
            for (let row = 0; row < rows; row++) {
              for (let col = 0; col < cols; col++) {
                if (row === 0 && col === 0) continue;
                for (const { object, m } of originals) {
                  const clone = structuredClone(object);
                  clone.id = uid('obj');
                  clone.m = multiply(translation(dx * col, dy * row), m);
                  clone.name = `${object.name} ${row + 1}-${col + 1}`;
                  clones.push(clone);
                }
              }
            }
            S.doc.objects.push(...clones);
            S.selection = [...new Set([...S.selection, ...clones.map((clone) => clone.id)])];
          });
          toast(`Создано объектов: ${clones.length}`, 'ok');
        },
      },
    ],
    focus: '#array-cols',
    onMount: ({ body }) => {
      const update = () => {
        const cols = Math.max(1, Math.round(numberValue(body.querySelector('#array-cols').value, 1)));
        const rows = Math.max(1, Math.round(numberValue(body.querySelector('#array-rows').value, 1)));
        body.querySelector('#array-total').textContent = String(Math.max(0, cols * rows - 1) * S.selection.length);
      };
      body.querySelectorAll('input').forEach((input) => input.addEventListener('input', update));
      update();
    },
  });
  return modal;
}

// ── Слои и диалоги ─────────────────────────────────────────
function addLayer() {
  const used = new Set(S.doc.layers.map((layer) => layer.color.toUpperCase()));
  const color = LAYER_COLORS.find((entry) => !used.has(entry.toUpperCase())) || LAYER_COLORS[S.doc.layers.length % LAYER_COLORS.length];
  const layer = {
    id: uid('layer'),
    name: `Слой ${S.doc.layers.length + 1}`,
    color,
    mode: 'line',
    speed: 2400,
    power: 25,
    passes: 1,
    interval: 0.1,
    angle: 0,
    outline: false,
    visible: true,
    output: true,
    note: '',
  };
  commitDoc('Добавить слой', () => {
    S.doc.layers.push(layer);
    S.activeLayerId = layer.id;
    S.selection = [];
  });
  setTab('layer');
}

async function deleteLayer(id) {
  if (S.doc.layers.length <= 1) {
    toast('Нельзя удалить последний слой', 'info');
    return;
  }
  const layer = layerById(id);
  if (!layer) return;
  const count = S.doc.objects.filter((object) => object.layerId === id).length;
  const index = S.doc.layers.findIndex((entry) => entry.id === id);
  const replacement = S.doc.layers[index - 1] || S.doc.layers[index + 1];
  const ok = await confirmDialog({
    title: 'Удалить слой?',
    message: count
      ? `Слой «${escapeHtml(layer.name)}» будет удалён. ${count} объект(ов) перейдут на слой «${escapeHtml(replacement.name)}».`
      : `Слой «${escapeHtml(layer.name)}» пуст и будет удалён.`,
    confirmLabel: 'Удалить',
    danger: true,
  });
  if (!ok) return;
  commitDoc('Удалить слой', () => {
    S.doc.objects.forEach((object) => {
      if (object.layerId === id) object.layerId = replacement.id;
    });
    S.doc.layers = S.doc.layers.filter((entry) => entry.id !== id);
    S.activeLayerId = replacement.id;
  });
}

function moveLayer(delta) {
  const index = S.doc.layers.findIndex((layer) => layer.id === S.activeLayerId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= S.doc.layers.length) return;
  commitDoc('Порядок слоёв', () => {
    const [layer] = S.doc.layers.splice(index, 1);
    S.doc.layers.splice(target, 0, layer);
  });
}

function renameLayerDialog(layer) {
  const body = document.createElement('div');
  body.innerHTML = `<label class="field"><span>Имя слоя</span><input id="rename-layer" type="text" value="${escapeHtml(layer.name)}"></label>`;
  openModal({
    title: 'Переименовать слой',
    body,
    focus: '#rename-layer',
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Сохранить',
        kind: 'accent',
        onClick: ({ body: content }) => {
          const value = content.querySelector('#rename-layer').value.trim();
          if (!value) return false;
          commitDoc('Имя слоя', () => {
            layer.name = value;
          });
        },
      },
    ],
  });
}

function openTextDialog(existing = null, atWorld = null) {
  const object = existing;
  const body = document.createElement('div');
  body.innerHTML = `
    <label class="field"><span>Текст</span><textarea id="dlg-text" rows="3" placeholder="Введите надпись…">${escapeHtml(object?.text || '')}</textarea></label>
    <div class="form-grid" style="margin-top:9px">
      <label class="field"><span>Кегль, мм</span><input id="dlg-size" type="number" min="0.5" step="0.5" value="${fmt(object?.fontSize || 12)}"></label>
      <label class="field"><span>Межбуквенный интервал, мм</span><input id="dlg-spacing" type="number" step="0.05" value="${fmt(object?.letterSpacing || 0)}"></label>
      <label class="field"><span>Шрифт</span><select disabled><option>Roboto (встроенный)</option></select></label>
      <label class="field"><span>Выравнивание</span><select id="dlg-align">
        <option value="left" ${object?.align !== 'center' && object?.align !== 'right' ? 'selected' : ''}>По левому краю</option>
        <option value="center" ${object?.align === 'center' ? 'selected' : ''}>По центру</option>
        <option value="right" ${object?.align === 'right' ? 'selected' : ''}>По правому краю</option>
      </select></label>
    </div>
    <div class="dialog-note">Текст автоматически переводится в контуры. Кириллица и латиница поддерживаются. Для резки используйте кегль от 5 мм.</div>`;
  openModal({
    title: object ? 'Редактировать текст' : 'Добавить текст',
    body,
    wide: true,
    focus: '#dlg-text',
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: object ? 'Сохранить' : 'Добавить',
        kind: 'accent',
        onClick: ({ body: content }) => {
          const text = content.querySelector('#dlg-text').value.trim();
          if (!text) {
            toast('Введите текст', 'error');
            return false;
          }
          const size = Math.max(0.5, numberValue(content.querySelector('#dlg-size').value, 12));
          const letterSpacing = numberValue(content.querySelector('#dlg-spacing').value, 0);
          const align = content.querySelector('#dlg-align').value;
          const rendered = renderText(text, { size, letterSpacing, align });
          if (!rendered.subs.length) {
            toast('Не удалось построить контуры текста', 'error');
            return false;
          }
          if (object) {
            const oldBox = objectBBox(object);
            const oldText = object.text;
            commitDoc('Изменить текст', () => {
              object.text = text;
              object.fontSize = size;
              object.letterSpacing = letterSpacing;
              object.align = align;
              object.subs = rendered.subs;
              object.width = rendered.width;
              object.height = rendered.height;
              if (object.name === oldText || object.name.startsWith('Текст') || object.name.length < 2) object.name = text.slice(0, 32);
              if (oldBox) {
                const newBox = objectBBox(object);
                if (newBox) object.m = multiply(translation(oldBox.minX - newBox.minX, oldBox.minY - newBox.minY), object.m);
              }
            });
          } else {
            const center = atWorld || { x: S.doc.w / 2, y: S.doc.h / 2 };
            const matrix = translation(center.x - rendered.width / 2, center.y - rendered.height / 2);
            const layer = activeLayer();
            const newObject = createTextObject({
              text,
              layerId: layer.id,
              size,
              letterSpacing,
              align,
              subs: rendered.subs,
              width: rendered.width,
              height: rendered.height,
              matrix,
              name: text.slice(0, 32),
            });
            commitDoc('Добавить текст', () => {
              S.doc.objects.push(newObject);
              select([newObject.id]);
            });
            setTool('select');
            setTab('props');
          }
        },
      },
    ],
    onMount: ({ body: content }) => {
      setTimeout(() => content.querySelector('#dlg-text')?.focus(), 20);
    },
  });
}

function openFocusMapDialog() {
  const map = S.doc.settings.focusMap || {};
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Z-поправка в четырёх углах стола. LUCH интерполирует её по площади и вставляет Z в рабочие ходы.</p>
    <div class="form-grid">
      <label class="field"><span>Передний левый, Z</span><input id="focus-z00" type="number" step="0.01" value="${map.z00 ?? 0}"></label>
      <label class="field"><span>Передний правый, Z</span><input id="focus-z10" type="number" step="0.01" value="${map.z10 ?? 0}"></label>
      <label class="field"><span>Задний правый, Z</span><input id="focus-z11" type="number" step="0.01" value="${map.z11 ?? 0}"></label>
      <label class="field"><span>Задний левый, Z</span><input id="focus-z01" type="number" step="0.01" value="${map.z01 ?? 0}"></label>
    </div>
    <label class="check" style="margin-top:10px"><input id="focus-enabled" type="checkbox" ${map.enabled ? 'checked' : ''}> Включить карту фокуса</label>
    <div class="dialog-note">Это не измерение поверхности: задайте Z по краям материала вручную или по щупу. Начните с сухого прогона без лазера.</div>`;
  openModal({
    title: 'Карта фокуса',
    body,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Применить',
        kind: 'accent',
        onClick: ({ body: content }) => {
          commitDoc('Карта фокуса', () => {
            S.doc.settings.focusMap = {
              enabled: content.querySelector('#focus-enabled').checked,
              z00: numberValue(content.querySelector('#focus-z00').value, 0),
              z10: numberValue(content.querySelector('#focus-z10').value, 0),
              z11: numberValue(content.querySelector('#focus-z11').value, 0),
              z01: numberValue(content.querySelector('#focus-z01').value, 0),
            };
          });
          toast('Карта фокуса обновлена', 'ok');
        },
      },
    ],
  });
}

function openCalibrationDialog() {
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Создаст отдельный проект с тестовыми элементами. Результат можно сохранить как проект или экспортировать в SVG/G-code.</p>
    <label class="field"><span>Тип теста</span>
      <select id="calibration-type">
        <option value="power-speed">Матрица мощность × скорость</option>
        <option value="kerf">Тест щели kerf</option>
      </select>
    </label>
    <div class="form-grid" style="margin-top:8px">
      <label class="field"><span>Мощность мин., %</span><input id="calibration-power-min" type="number" min="1" max="100" value="20"></label>
      <label class="field"><span>Мощность макс., %</span><input id="calibration-power-max" type="number" min="1" max="100" value="100"></label>
      <label class="field"><span>Скорость мин., мм/мин</span><input id="calibration-speed-min" type="number" min="10" max="10000" value="300"></label>
      <label class="field"><span>Скорость макс., мм/мин</span><input id="calibration-speed-max" type="number" min="10" max="10000" value="1800"></label>
    </div>
    <div class="dialog-note">Для точной калибровки сначала проверьте фокус и используйте тот же материал и толщину листа.</div>`;
  openModal({
    title: 'Калибровочная тест-карта',
    body,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Создать',
        kind: 'accent',
        onClick: async ({ body: content }) => {
          const type = content.querySelector('#calibration-type')?.value;
          const powerMin = clamp(numberValue(content.querySelector('#calibration-power-min')?.value, 20), 1, 100);
          const powerMax = clamp(numberValue(content.querySelector('#calibration-power-max')?.value, 100), 1, 100);
          const speedMin = clamp(numberValue(content.querySelector('#calibration-speed-min')?.value, 300), 10, 10000);
          const speedMax = clamp(numberValue(content.querySelector('#calibration-speed-max')?.value, 1800), 10, 10000);
          const powerValues = [powerMin, Math.round((powerMin + powerMax) / 2), powerMax];
          const speedValues = [speedMin, Math.round((speedMin + speedMax) / 2), speedMax];
          const doc = type === 'kerf'
            ? createKerfTestDoc({ speed: speedMin, power: powerMin })
            : createPowerSpeedCalibrationDoc({ powerValues, speedValues });
          resetProject(doc, { dirty: true });
          toast('Тест-карта создана', 'ok', doc.name);
        },
      },
    ],
  });
}

function openWorkareaDialog() {
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Размер рабочего поля станка. Начало координат — левый нижний угол.</p>
    <div class="form-grid">
      <label class="field"><span>Ширина, мм</span><input id="work-w" type="number" min="20" max="3000" value="${S.doc.w}"></label>
      <label class="field"><span>Высота, мм</span><input id="work-h" type="number" min="20" max="3000" value="${S.doc.h}"></label>
    </div>
    <div class="workarea-presets" style="margin-top:10px">
      <button data-preset="300x200">300×200</button>
      <button data-preset="400x400">400×400</button>
      <button data-preset="500x300">500×300</button>
      <button data-preset="600x400">600×400</button>
    </div>`;
  openModal({
    title: 'Параметры стола',
    body,
    focus: '#work-w',
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Применить',
        kind: 'accent',
        onClick: ({ body: content }) => {
          const w = clamp(numberValue(content.querySelector('#work-w').value, S.doc.w), 20, 3000);
          const h = clamp(numberValue(content.querySelector('#work-h').value, S.doc.h), 20, 3000);
          commitDoc('Размер стола', () => {
            S.doc.w = w;
            S.doc.h = h;
          });
          fitView(true);
        },
      },
    ],
    onMount: ({ body: content }) => {
      content.querySelectorAll('[data-preset]').forEach((button) => {
        button.addEventListener('click', () => {
          const [w, h] = button.dataset.preset.split('x');
          content.querySelector('#work-w').value = w;
          content.querySelector('#work-h').value = h;
        });
      });
    },
  });
}

const pluginHost = createPluginApi({
  getDoc: () => S.doc,
  getSelection: () => [...S.selection],
  addObjects: (objects) => {
    if (!Array.isArray(objects) || !objects.length) return;
    const before = cloneDoc();
    S.doc.objects.push(...objects);
    S.selection = objects.map((object) => object.id);
    pushUndo(before, 'Плагин');
    afterChange();
  },
  addPath: (subs, name = 'Плагин') => {
    const layer = activeLayer();
    const object = createPathObject({ subs, layerId: layer.id, name });
    const before = cloneDoc();
    S.doc.objects.push(object);
    S.selection = [object.id];
    pushUndo(before, 'Плагин');
    afterChange();
    return object;
  },
  toast,
  refresh: () => afterChange(),
});
window.LUCHPlugins = pluginHost;

function openPluginsDialog() {
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Плагины регистрируются через <code>LUCHPlugins.registerTool({ id, name, run })</code>. API доступен в консоли разработчика и в локальных расширениях.</p>
    <pre class="code-block" style="white-space:pre-wrap">LUCHPlugins.registerTool({
  id: 'frame', name: 'Рамка',
  run: ({ addPath, getDoc, toast }) => {
    const r = 10;
    addPath([{ closed: true, pts: [[r,r],[getDoc().w-r,r],[getDoc().w-r,getDoc().h-r],[r,getDoc().h-r]] }], 'Рамка');
    toast('Рамка добавлена', 'ok');
  }
});</pre>
    <div class="card"><div class="card-title">Зарегистрированные инструменты</div><div id="plugin-list" class="tiny dim">—</div></div>
    <div class="dialog-note">Плагин получает управляемый API и не должен обращаться к DOM напрямую. Запускайте только свой код.</div>
    <div class="form-grid" style="margin-top:8px">
      <label class="field"><span>Загрузить .js/.mjs плагин</span><input id="plugin-file" type="file" accept=".js,.mjs,text/javascript"></label>
    </div>`;
  openModal({
    title: 'Плагины',
    body,
    wide: true,
    buttons: [{ label: 'Закрыть', kind: 'accent' }],
    onMount: ({ body: content }) => {
      const list = content.querySelector('#plugin-list');
      const render = () => {
        const items = pluginHost.list();
        if (!items.tools.length && !items.macros.length) {
          list.innerHTML = '<span>Пока нет плагинов. Зарегистрируйте инструмент через консоль или загрузите .js-файл.</span>';
          return;
        }
        list.innerHTML = items.tools.map((id) => `<div class="stat-line"><span>${escapeHtml(id)}</span><button class="btn ghost" data-run="${escapeHtml(id)}">Запустить</button></div>`).join('');
        list.querySelectorAll('[data-run]').forEach((button) => {
          button.addEventListener('click', async () => {
            try {
              await pluginHost.runTool(button.dataset.run, {});
              render();
            } catch (error) {
              toast('Ошибка плагина', 'error', error.message);
            }
          });
        });
      };
      content.querySelector('#plugin-list').addEventListener('dblclick', render);
      content.querySelector('#plugin-file').addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        const confirmed = await confirmDialog({
          title: 'Загрузить плагин?',
          message: 'JS-файл выполнится в контексте LUCH. Загружайте только собственный проверенный код.',
          confirmLabel: 'Загрузить',
          danger: true,
        });
        if (!confirmed) return;
        const url = URL.createObjectURL(file);
        try {
          await import(/* webpackIgnore: true */ url);
          toast('Плагин загружен', 'ok', file.name);
          render();
        } catch (error) {
          toast('Не удалось загрузить плагин', 'error', error.message);
        } finally {
          URL.revokeObjectURL(url);
        }
      });
      const refresh = document.createElement('button');
      refresh.className = 'btn ghost';
      refresh.textContent = 'Обновить';
      refresh.style.marginTop = '8px';
      refresh.addEventListener('click', render);
      content.appendChild(refresh);
      render();
    },
  });
}

function openShortcuts() {
  openModal({
    title: 'Горячие клавиши',
    wide: true,
    body: `
      <div class="kbd-list">
        <div class="kbd-row"><span>Выбор / перенос</span><kbd>V / W</kbd></div>
        <div class="kbd-row"><span>Поворот / масштаб</span><kbd>E / R</kbd></div>
        <div class="kbd-row"><span>Узлы / контур</span><kbd>N / O</kbd></div>
        <div class="kbd-row"><span>Фигуры</span><kbd>⇧R ⇧E S L P T I M</kbd></div>
        <div class="kbd-row"><span>Вписать стол</span><kbd>F или Ctrl+0</kbd></div>
        <div class="kbd-row"><span>Панорама</span><kbd>Пробел + ЛКМ</kbd></div>
        <div class="kbd-row"><span>Масштаб</span><kbd>Колесо</kbd></div>
        <div class="kbd-row"><span>Масштаб 1:1</span><kbd>Ctrl+1</kbd></div>
        <div class="kbd-row"><span>Отменить / повторить</span><kbd>Ctrl+Z / Ctrl+Y</kbd></div>
        <div class="kbd-row"><span>Дублировать</span><kbd>Ctrl+D</kbd></div>
        <div class="kbd-row"><span>Копировать / вставить</span><kbd>Ctrl+C / Ctrl+V</kbd></div>
        <div class="kbd-row"><span>Выделить всё</span><kbd>Ctrl+A</kbd></div>
        <div class="kbd-row"><span>Удалить</span><kbd>Delete</kbd></div>
        <div class="kbd-row"><span>Сдвиг на 0,1 мм</span><kbd>Стрелки</kbd></div>
        <div class="kbd-row"><span>Сдвиг на 1 мм</span><kbd>Shift + стрелки</kbd></div>
        <div class="kbd-row"><span>Сохранить проект</span><kbd>Ctrl+S</kbd></div>
        <div class="kbd-row"><span>Открыть проект</span><kbd>Ctrl+O</kbd></div>
        <div class="kbd-row"><span>Симуляция</span><kbd>Ctrl+P</kbd></div>
        <div class="kbd-row"><span>Справка</span><kbd>F1 или /</kbd></div>
        <div class="kbd-row"><span>Отмена действия / выделения</span><kbd>Esc</kbd></div>
        <div class="kbd-row"><span>Привязка временно</span><kbd>Alt</kbd></div>
      </div>
      <div class="dialog-note">Совет: наведите курсор на кнопку — появится подсказка. Панель справа переключается между свойствами, слоем, материалами и станком.</div>`,
    buttons: [{ label: 'Понятно', kind: 'accent' }],
  });
}

function openAbout() {
  openModal({
    title: 'LUCH — лазерная студия',
    body: `
      <div style="display:flex;gap:14px;align-items:center;margin-bottom:12px">
        <span>${LOGO}</span>
        <div><div style="font-size:16px;font-weight:600">LUCH 2.3</div><div class="dim tiny">бесплатный редактор для лазерной резки и гравировки</div></div>
      </div>
      <p>Локальное приложение для подготовки макетов и G-code под GRBL-станки. Без подписки и облака: все файлы остаются на компьютере.</p>
      <p class="tiny dim">Поддерживается импорт SVG, DXF и растровых изображений; слои с мощностью, скоростью, проходами и заливкой; булевы операции; предпросмотр; отправка по Web Serial.</p>
      <p class="tiny dim">Шрифт Roboto распространяется по лицензии Apache License 2.0. Программа использует polygon-clipping (MIT).</p>`,
    buttons: [{ label: 'Закрыть', kind: 'accent' }],
  });
}

// ── Меню ───────────────────────────────────────────────────
function closeMenu() {
  const root = $('#menu-root');
  if (root) root.innerHTML = '';
}
function openMenuAt(x, y, items) {
  closeMenu();
  const root = $('#menu-root');
  const pop = document.createElement('div');
  pop.className = 'menu-pop';
  for (const item of items) {
    if (!item) continue;
    if (item.separator) {
      const sep = document.createElement('div');
      sep.className = 'menu-sep';
      pop.appendChild(sep);
      continue;
    }
    if (item.label && !item.action) {
      const label = document.createElement('div');
      label.className = 'menu-label';
      label.textContent = item.label;
      pop.appendChild(label);
      continue;
    }
    const button = document.createElement('button');
    button.className = 'menu-item';
    button.disabled = Boolean(item.disabled);
    button.innerHTML = `${item.icon ? icon(item.icon, 14) : ''}<span>${escapeHtml(item.label)}</span>${item.shortcut ? `<span class="shortcut">${item.shortcut}</span>` : ''}`;
    button.addEventListener('click', async () => {
      closeMenu();
      try {
        await item.action?.();
      } catch (error) {
        toast('Ошибка', 'error', error.message);
      }
    });
    pop.appendChild(button);
  }
  pop.style.left = '0px';
  pop.style.top = '0px';
  root.appendChild(pop);
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  const left = clamp(x, 8, window.innerWidth - width - 8);
  const top = clamp(y, 8, window.innerHeight - height - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  const outside = (event) => {
    if (!pop.contains(event.target)) closeMenu();
    else document.addEventListener('pointerdown', outside, { once: true });
  };
  setTimeout(() => document.addEventListener('pointerdown', outside, { once: true }), 0);
}
function openMenuAtAnchor(anchor, items) {
  const rect = anchor.getBoundingClientRect();
  openMenuAt(rect.left, rect.bottom + 6, items);
}

function fileMenuItems() {
  return [
    { label: 'Файл', separator: false },
    { label: 'Новый макет', shortcut: 'Ctrl+N', icon: 'plus', action: newProject },
    { label: 'Открыть проект…', shortcut: 'Ctrl+O', icon: 'folder', action: openProjectFile },
    { separator: true },
    { label: 'Импорт файла…', icon: 'import', action: importAnyFile },
    { label: 'Импорт SVG/SVGZ…', icon: 'import', action: importSvgFile },
    { label: 'Импорт DXF…', icon: 'import', action: importDxfFile },
    { label: 'Импорт PDF (растр)…', icon: 'import', action: importAnyFile },
    { label: 'Снимок с камеры…', icon: 'image', action: openCameraDialog },
    { label: 'Изображение…', icon: 'image', action: () => importImageAt(null) },
    { separator: true },
    { label: 'Сохранить проект', shortcut: 'Ctrl+S', icon: 'save', action: () => saveProject() },
    { label: 'Сохранить как…', icon: 'save', action: () => saveProject(true) },
    { label: 'Экспорт G-code…', icon: 'device', action: exportGcodeFile },
    { label: 'Экспорт SVG…', icon: 'pen', action: exportSvgFile },
    { separator: true },
    { label: 'Калибровочная тест-карта…', icon: 'grid', action: openCalibrationDialog },
    { label: 'Параметры стола…', icon: 'settings', action: openWorkareaDialog },
  ];
}

function editMenuItems() {
  return [
    { label: 'Правка' },
    { label: 'Отменить', shortcut: 'Ctrl+Z', icon: 'undo', disabled: !S.history.undo.length, action: undo },
    { label: 'Повторить', shortcut: 'Ctrl+Y', icon: 'redo', disabled: !S.history.redo.length, action: redo },
    { separator: true },
    { label: 'Дублировать', shortcut: 'Ctrl+D', icon: 'duplicate', disabled: !S.selection.length, action: duplicateSelection },
    { label: 'Копировать', shortcut: 'Ctrl+C', icon: 'duplicate', disabled: !S.selection.length, action: copySelection },
    { label: 'Вставить', shortcut: 'Ctrl+V', icon: 'plus', disabled: !S.clipboard.length, action: pasteClipboard },
    { label: 'Удалить', shortcut: 'Delete', icon: 'trash', disabled: !S.selection.length, action: deleteSelection },
    { label: 'Выделить всё', shortcut: 'Ctrl+A', disabled: !S.doc.objects.length, action: selectAllObjects },
    { label: 'Снять выделение', shortcut: 'Esc', disabled: !S.selection.length, action: clearSelection },
    { separator: true },
    { label: 'Массив копий…', icon: 'array', disabled: !S.selection.length, action: openArrayDialog },
    { label: 'Разложить на столе…', icon: 'grid', disabled: !S.doc.objects.length, action: openNestDialog },
    { label: 'Переменные данные…', icon: 'type', disabled: !S.selection.length, action: openVariableDataDialog },
    { label: 'Разбить на контуры', icon: 'split', disabled: !S.selection.length, action: () => splitObjectsToContours() },
    { label: 'Наружный / внутренний контур…', icon: 'offset', disabled: !S.selection.length, action: openOffsetDialog },
    { label: 'Правка узлов', icon: 'nodes', disabled: S.selection.length !== 1, action: () => setTool('node') },
    { separator: true },
    { label: 'Объединить', icon: 'union', disabled: S.selection.length < 2, action: () => doBoolean('union') },
    { label: 'Вычесть', icon: 'subtract', disabled: S.selection.length < 2, action: () => doBoolean('difference') },
    { label: 'Пересечение', icon: 'intersect', disabled: S.selection.length < 2, action: () => doBoolean('intersection') },
  ];
}

function viewMenuItems() {
  return [
    { label: 'Вид' },
    { label: 'Вписать стол', shortcut: 'Ctrl+0', icon: 'fit', action: () => fitView(true) },
    { label: 'Масштаб 1:1', shortcut: 'Ctrl+1', icon: 'zoom-in', action: setZoom100 },
    { separator: true },
    { label: S.grid ? 'Скрыть сетку' : 'Показать сетку', icon: 'grid', action: toggleGrid },
    { label: S.snap ? 'Отключить привязку' : 'Включить привязку', action: toggleSnap },
    { separator: true },
    { label: S.camera.visible ? 'Скрыть камеру' : 'Показать камеру', icon: 'image', action: () => { S.camera.visible = !S.camera.visible; requestDraw(); } },
    { label: 'Калибровка камеры…', icon: 'image', action: openCameraCalibrationDialog },
    { separator: true },
    { label: 'Симуляция', shortcut: 'Ctrl+P', icon: 'play', action: startPreview },
    { label: 'Панель станка', icon: 'device', action: () => setTab('device') },
  ];
}

function helpMenuItems() {
  return [
    { label: 'Справка' },
    { label: 'Горячие клавиши', shortcut: 'F1', icon: 'help', action: openShortcuts },
    { label: 'Плагины…', icon: 'zap', action: openPluginsDialog },
    { label: 'О программе', icon: 'zap', action: openAbout },
  ];
}

function openImportMenu(anchor) {
  openMenuAtAnchor(anchor, [
    { label: 'Импорт' },
    { label: 'Все форматы…', icon: 'import', action: importAnyFile },
    { label: 'SVG / SVGZ…', icon: 'import', action: importSvgFile },
    { label: 'DXF…', icon: 'import', action: importDxfFile },
    { label: 'HPGL / PLT…', icon: 'import', action: importAnyFile },
    { label: 'PDF / AI…', icon: 'import', action: importAnyFile },
    { label: 'EPS…', icon: 'import', action: importAnyFile },
    { label: 'Снимок с камеры…', icon: 'image', action: openCameraDialog },
    { label: 'Изображение…', icon: 'image', action: () => importImageAt(null) },
    { separator: true },
    { label: 'Проект LUCH…', icon: 'folder', action: openProjectFile },
  ]);
}

// ── Импорт / экспорт ───────────────────────────────────────
function pickFile(input, mode = 'text') {
  return new Promise((resolve) => {
    input.value = '';
    input.onchange = () => {
      const file = input.files?.[0];
      input.onchange = null;
      if (!file) {
        resolve({ canceled: true });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const value = String(reader.result || '');
        resolve(mode === 'text' ? { canceled: false, name: file.name, content: value } : { canceled: false, name: file.name, dataUrl: value });
      };
      reader.onerror = () => resolve({ canceled: true, error: 'Не удалось прочитать файл' });
      if (mode === 'text') reader.readAsText(file);
      else reader.readAsDataURL(file);
    };
    input.click();
  });
}

async function openSvgDialog() {
  if (window.luch?.openText) {
    return window.luch.openText({
      title: 'Импорт SVG',
      filters: [{ name: 'SVG', extensions: ['svg'] }],
    });
  }
  return pickFile($('#file-svg'), 'text');
}

async function openDxfDialog() {
  if (window.luch?.openText) {
    return window.luch.openText({
      title: 'Импорт DXF',
      filters: [{ name: 'DXF', extensions: ['dxf'] }],
    });
  }
  return pickFile($('#file-dxf'), 'text');
}

async function openProjectDialog() {
  if (window.luch?.openText) {
    return window.luch.openText({
      title: 'Открыть проект LUCH',
      filters: [{ name: 'Проект LUCH', extensions: ['luch'] }, { name: 'Все файлы', extensions: ['*'] }],
    });
  }
  return pickFile($('#file-project'), 'text');
}

async function openImageDialog() {
  if (window.luch?.openImage) return window.luch.openImage();
  return pickFile($('#file-image'), 'dataUrl');
}

function colorDistance(a, b) {
  const parse = (hex) => {
    const value = String(hex).replace('#', '');
    return [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16));
  };
  const ca = parse(a);
  const cb = parse(b);
  return Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]);
}

function ensureLayerForColor(color, suggestedName = 'Импорт') {
  const existing = S.doc.layers.find((layer) => colorDistance(layer.color, color) < 45);
  if (existing) return existing;
  const layer = {
    id: uid('layer'),
    name: suggestedName,
    color: color || '#FF8A3D',
    mode: 'line',
    speed: 2400,
    power: 25,
    passes: 1,
    interval: 0.1,
    angle: 0,
    outline: false,
    visible: true,
    output: true,
    note: '',
  };
  S.doc.layers.push(layer);
  return layer;
}

function importSvgContent(text, sourceName = 'SVG') {
  try {
    const parsed = importSvg(text);
    return applyVectorImport(parsed, sourceName, 'SVG', { structure: 'layers', fit: false });
  } catch (error) {
    toast('Не удалось импортировать SVG', 'error', error.message);
    return null;
  }
}

function importDxfContent(text, sourceName = 'DXF') {
  try {
    const parsed = importDxf(text);
    return applyVectorImport(parsed, sourceName, 'DXF', { structure: 'layers', fit: false });
  } catch (error) {
    toast('Не удалось импортировать DXF', 'error', error.message);
    return null;
  }
}

async function importSvgFile() {
  await importAnyFile();
}

async function importDxfFile() {
  await importAnyFile();
}

// ── Универсальный импорт ───────────────────────────────────
const IMPORT_EXTENSIONS = ['svg', 'svgz', 'dxf', 'plt', 'hpgl', 'pdf', 'ai', 'eps', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'];
const IMPORT_FILTERS = [
  { name: 'Все поддерживаемые', extensions: IMPORT_EXTENSIONS },
  { name: 'Векторные', extensions: ['svg', 'svgz', 'dxf', 'plt', 'hpgl', 'pdf', 'ai', 'eps'] },
  { name: 'Изображения', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'] },
  { name: 'Все файлы', extensions: ['*'] },
];

function colorDisplayName(hex) {
  const names = {
    '#000000': 'Чёрный', '#FFFFFF': 'Белый', '#FF0000': 'Красный', '#00FF00': 'Зелёный',
    '#0000FF': 'Синий', '#FFFF00': 'Жёлтый', '#00FFFF': 'Голубой', '#FF00FF': 'Пурпурный',
    '#FFA500': 'Оранжевый', '#808080': 'Серый',
  };
  return names[String(hex).toUpperCase()] || `Цвет ${hex}`;
}

function normalizeImportItems(parsed) {
  if (parsed.items?.length) return parsed.items;
  return (parsed.groups || []).map((group, index) => ({
    ...group,
    layerName: group.name || `Слой ${index + 1}`,
    layerKey: `color:${group.color}`,
    layerColor: group.color,
  }));
}

function findLayerByName(name) {
  const target = String(name || '').trim().toLowerCase();
  if (!target) return null;
  return S.doc.layers.find((layer) => layer.name.trim().toLowerCase() === target) || null;
}

function ensureImportLayer(name, color) {
  const cleanName = String(name || 'Импорт').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60).trim() || 'Импорт';
  const existing = findLayerByName(cleanName);
  if (existing) return existing;
  const layer = {
    id: uid('layer'),
    name: cleanName,
    color: /^#[0-9a-fA-F]{6}$/.test(color || '') ? color.toUpperCase() : LAYER_COLORS[S.doc.layers.length % LAYER_COLORS.length],
    mode: 'line',
    speed: 2400,
    power: 25,
    passes: 1,
    interval: 0.1,
    angle: 0,
    outline: false,
    visible: true,
    output: true,
    note: '',
  };
  S.doc.layers.push(layer);
  return layer;
}

function groupImportItems(items, structure, sourceName) {
  const groups = new Map();
  for (const item of items) {
    let key;
    let name;
    let color;
    if (structure === 'single') {
      key = 'single';
      name = sourceName;
      color = item.layerColor || item.color;
    } else if (structure === 'colors') {
      key = `color:${item.color}`;
      name = `${sourceName} · ${colorDisplayName(item.color)}`;
      color = item.color;
    } else {
      key = item.layerKey || `layer:${item.layerName || item.color}`;
      name = item.layerName || item.name || sourceName;
      color = item.layerColor || item.color;
    }
    if (!groups.has(key)) groups.set(key, { key, name, color, subs: [] });
    groups.get(key).subs.push(...item.subs);
  }
  return [...groups.values()].filter((group) => group.subs.length);
}

function applyVectorImport(parsed, sourceName, format, options = {}) {
  const items = normalizeImportItems(parsed);
  if (!items.length) {
    toast('В файле не найдено контуров', 'error', parsed.warnings?.[0] || '');
    return null;
  }
  const structure = options.structure || 'layers';
  const groups = groupImportItems(items, structure, sourceName);
  const bbox = parsed.bbox || bboxOfSubs(items.flatMap((item) => item.subs));
  if (!bbox || bbox.width < 1e-9 || bbox.height < 1e-9) {
    toast('Пустая геометрия', 'error');
    return null;
  }
  let scale = Math.max(0.01, (Number(options.scalePercent) || 100) / 100);
  if (options.fit === true) {
    scale = Math.min((S.doc.w * 0.92) / bbox.width, (S.doc.h * 0.92) / bbox.height, 25);
  } else if (bbox.width * scale > S.doc.w * 0.98 || bbox.height * scale > S.doc.h * 0.98) {
    scale = Math.min((S.doc.w * 0.92) / bbox.width, (S.doc.h * 0.92) / bbox.height);
  }
  const dx = (S.doc.w - bbox.width * scale) / 2 - bbox.minX * scale;
  const dy = (S.doc.h - bbox.height * scale) / 2 - bbox.minY * scale;
  const common = [scale, 0, 0, scale, dx, dy];
  const created = [];
  const newLayers = [];
  commitDoc(`Импорт ${format}`, () => {
    for (const group of groups) {
      const before = S.doc.layers.length;
      const layer = options.structure === 'colors'
        ? ensureLayerForColor(group.color, group.name)
        : ensureImportLayer(group.name, group.color);
      if (S.doc.layers.length > before) newLayers.push(layer);
      const object = createPathObject({
        subs: group.subs,
        layerId: layer.id,
        name: `${sourceName} · ${group.name}`,
        matrix: common,
      });
      S.doc.objects.push(object);
      created.push(object);
    }
    S.selection = created.map((object) => object.id);
    S.activeLayerId = created[0]?.layerId || S.activeLayerId;
  });
  const details = [
    `Объектов: ${created.length}`,
    `Размер: ${fmt(bbox.width * scale, 1)} × ${fmt(bbox.height * scale, 1)} мм`,
  ];
  if (newLayers.length) details.push(`Новых слоёв: ${newLayers.length}`);
  toast(`Импорт ${format}: ${sourceName}`, 'ok', details.join(' · '));
  if (parsed.warnings?.length) setTimeout(() => toast('Замечания импорта', 'info', parsed.warnings[0]), 700);
  setTab('props');
  return { objects: created, warnings: parsed.warnings, bbox };
}

function openVectorImportOptions(parsed, sourceName, format) {
  const items = normalizeImportItems(parsed);
  if (!items.length) {
    toast('В файле не найдено контуров', 'error', parsed.warnings?.[0] || '');
    return;
  }
  const sourceLayers = new Set(items.map((item) => item.layerKey || item.layerName));
  const hasNamedLayers = items.some((item) => item.layerKey && !String(item.layerKey).startsWith('color:'));
  let savedStructure = null;
  try {
    savedStructure = localStorage.getItem('luch.import.structure');
  } catch {
    savedStructure = null;
  }
  const defaultStructure = savedStructure || (hasNamedLayers ? 'layers' : 'colors');
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Найдено контуров: <b>${items.reduce((sum, item) => sum + item.subs.length, 0)}</b> · групп/слоёв в файле: <b>${sourceLayers.size}</b>.</p>
    <label class="field"><span>Как разложить по слоям LUCH</span>
      <select id="import-structure">
        <option value="layers" ${defaultStructure === 'layers' ? 'selected' : ''}>По слоям файла — сохранить имена групп (рекомендуется)</option>
        <option value="colors" ${defaultStructure === 'colors' ? 'selected' : ''}>По цветам — каждый цвет отдельным слоем</option>
        <option value="single" ${defaultStructure === 'single' ? 'selected' : ''}>Один слой — весь файл вместе</option>
      </select>
    </label>
    <div class="tiny dim" style="margin-top:5px">${hasNamedLayers ? 'В файле есть именованные группы/слои — они станут слоями LUCH.' : 'В файле нет именованных групп — по умолчанию контуры разделятся по цветам.'}</div>
    <div class="form-grid" style="margin-top:10px">
      <label class="field"><span>Масштаб, %</span><input id="import-scale" type="number" min="1" max="2000" step="1" value="100"></label>
      <label class="field" style="justify-content:flex-end"><span>&nbsp;</span><label class="check"><input id="import-fit" type="checkbox"> Вписать в стол</label></label>
    </div>
    ${parsed.warnings?.length ? `<div class="dialog-note">${escapeHtml(parsed.warnings.slice(0, 2).join(' · '))}</div>` : ''}
    <div class="dialog-note">«Разбить на контуры» в свойствах объекта позволяет отделить часть рисунка и перенести её на другой слой — например, часть на резку, часть на гравировку.</div>`;
  openModal({
    title: `Импорт ${format}`,
    body,
    wide: true,
    focus: '#import-structure',
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Импортировать',
        kind: 'accent',
        onClick: ({ body: content }) => {
          const structure = content.querySelector('#import-structure').value;
          const fit = content.querySelector('#import-fit').checked;
          const scalePercent = clamp(numberValue(content.querySelector('#import-scale').value, 100), 1, 2000);
          try {
            localStorage.setItem('luch.import.structure', structure);
          } catch {
            /* локальное хранилище может быть недоступно */
          }
          applyVectorImport(parsed, sourceName, format, { structure, fit, scalePercent });
        },
      },
    ],
    onMount: ({ body: content }) => {
      const fit = content.querySelector('#import-fit');
      const scale = content.querySelector('#import-scale');
      fit.addEventListener('change', () => { scale.disabled = fit.checked; });
      scale.disabled = fit.checked;
    },
  });
}

async function openImportDialog() {
  if (window.luch?.openBinary) {
    return window.luch.openBinary({ title: 'Импорт файла', filters: IMPORT_FILTERS });
  }
  return pickFile($('#file-any'), 'dataUrl');
}

function bytesFromDataUrl(dataUrl) {
  if (!dataUrl) return new Uint8Array();
  return base64ToBytes(dataUrl);
}

function decodeBytes(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

async function gunzipBytes(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function fileExtension(name = '') {
  const match = String(name).toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

async function importAnyFile() {
  try {
    const payload = await openImportDialog();
    if (!payload || payload.canceled) return;
    await importPayload(payload);
  } catch (error) {
    toast('Не удалось импортировать файл', 'error', error.message);
  }
}

async function importPayload(payload) {
  const name = payload.name || 'Импорт';
  const extension = fileExtension(name);
  let bytes = payload.dataUrl ? bytesFromDataUrl(payload.dataUrl) : new Uint8Array();
  if (!bytes.length && payload.content) bytes = new TextEncoder().encode(payload.content);

  if (extension === 'luch') {
    openProjectContent(decodeBytes(bytes), name, payload.path || null);
    return;
  }
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tif', 'tiff'].includes(extension)) {
    await addImageData(payload.dataUrl, name, null);
    return;
  }
  if (looksLikePdf(bytes) || extension === 'pdf' || extension === 'ai') {
    if (!looksLikePdf(bytes)) {
      throw new Error('AI без PDF-совместимости не поддерживается. Сохраните файл как PDF или SVG.');
    }
    await importPdfBytes(bytes, name);
    return;
  }
  if (extension === 'svgz') {
    bytes = await gunzipBytes(bytes);
    const text = decodeBytes(bytes);
    openVectorImportOptions(importSvg(text), name, 'SVGZ');
    return;
  }
  if (extension === 'svg') {
    openVectorImportOptions(importSvg(decodeBytes(bytes)), name, 'SVG');
    return;
  }
  if (extension === 'dxf') {
    openVectorImportOptions(importDxf(decodeBytes(bytes)), name, 'DXF');
    return;
  }
  if (extension === 'plt' || extension === 'hpgl') {
    openVectorImportOptions(importHpgl(decodeBytes(bytes)), name, 'HPGL');
    return;
  }
  if (extension === 'eps') {
    openVectorImportOptions(importEps(decodeBytes(bytes)), name, 'EPS');
    return;
  }
  // Последняя попытка: SVG с неверным расширением.
  const text = decodeBytes(bytes);
  if (/<svg[\s>]/i.test(text.slice(0, 500))) {
    openVectorImportOptions(importSvg(text), name, 'SVG');
    return;
  }
  throw new Error('Формат не распознан. Поддерживаются SVG/SVGZ, DXF, HPGL/PLT, PDF, AI (PDF), EPS и изображения.');
}

async function importPdfBytes(bytes, name) {
  const count = await pdfPageCount(bytes);
  if (!count) throw new Error('В PDF нет страниц');
  const body = document.createElement('div');
  body.innerHTML = `
    <p>PDF будет импортирован как растровое изображение (векторные контуры PDF не переводятся). Страниц в файле: <b>${count}</b>.</p>
    <div class="form-grid">
      <label class="field"><span>Страница</span><input id="pdf-page" type="number" min="1" max="${count}" value="1"></label>
      <label class="field"><span>DPI растра</span><select id="pdf-dpi"><option value="150">150</option><option value="254" selected>254</option><option value="300">300</option><option value="400">400</option></select></label>
    </div>
    <label class="check" style="margin-top:9px"><input id="pdf-all" type="checkbox" ${count === 1 ? 'checked disabled' : ''}> Импортировать все страницы</label>
    <div class="dialog-note">Для резки PDF лучше открыть в Illustrator/Inkscape и сохранить как SVG — там сохраняются контуры. PDF в LUCH подходит для гравировки растра.</div>`;
  openModal({
    title: 'Импорт PDF',
    body,
    buttons: [
      { label: 'Отмена', kind: 'ghost' },
      {
        label: 'Импортировать',
        kind: 'accent',
        onClick: async ({ body: content }) => {
          const dpi = numberValue(content.querySelector('#pdf-dpi').value, 254);
          const all = content.querySelector('#pdf-all').checked;
          const page = clamp(Math.round(numberValue(content.querySelector('#pdf-page').value, 1)), 1, count);
          const pages = all ? Array.from({ length: count }, (_, index) => index + 1) : [page];
          try {
            const rendered = await pdfToImages(bytes, { dpi, pages });
            addPdfPages(rendered.pages, name);
          } catch (error) {
            toast('Не удалось прочитать PDF', 'error', error.message);
            return false;
          }
        },
      },
    ],
    onMount: ({ body: content }) => {
      const all = content.querySelector('#pdf-all');
      const page = content.querySelector('#pdf-page');
      all.addEventListener('change', () => { page.disabled = all.checked; });
    },
  });
}

function addPdfPages(pages, name) {
  if (!pages.length) return;
  const created = [];
  const gap = 5;
  let scale = 1;
  const cols = pages.length === 1 ? 1 : 2;
  const rows = Math.ceil(pages.length / cols);
  const cellW = Math.max(...pages.map((page) => page.widthMm));
  const cellH = Math.max(...pages.map((page) => page.heightMm));
  scale = Math.min(1, (S.doc.w * 0.9) / Math.max(1, cols * cellW + (cols - 1) * gap), (S.doc.h * 0.9) / Math.max(1, rows * cellH + (rows - 1) * gap));
  const totalW = cols * cellW * scale + (cols - 1) * gap;
  const totalH = rows * cellH * scale + (rows - 1) * gap;
  const startX = (S.doc.w - totalW) / 2;
  const startY = (S.doc.h + totalH) / 2;
  const layer = activeLayer()?.mode === 'fill'
    ? activeLayer()
    : S.doc.layers.find((entry) => entry.mode === 'fill') || activeLayer();
  pages.forEach((page, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const w = page.widthMm * scale;
    const h = page.heightMm * scale;
    const x = startX + col * (cellW * scale + gap) + (cellW * scale - w) / 2;
    const y = startY - row * (cellH * scale + gap) - h;
    const object = createImageObject({
      src: page.dataUrl,
      pxW: page.pxWidth,
      pxH: page.pxHeight,
      w,
      h,
      layerId: layer.id,
      name: `${name.replace(/\.pdf$/i, '')} · стр. ${page.page}`,
      matrix: translation(x, y),
    });
    object.dpi = 254;
    object.imgMode = 'grayscale';
    created.push(object);
  });
  commitDoc('Импорт PDF', () => {
    S.doc.objects.push(...created);
    S.selection = created.map((object) => object.id);
  });
  created.forEach(ensureImage);
  setTab('props');
  toast('PDF импортирован', 'ok', `Страниц: ${created.length}. Это растр — настройте профиль гравировки.`);
}


async function addImageData(dataUrl, name = 'Изображение', atWorld = null, size = null) {
  const img = await loadImage(dataUrl);
  let w = size?.widthMm || (img.width * 25.4) / 96;
  let h = size?.heightMm || (img.height * 25.4) / 96;
  const maxW = S.doc.w * 0.8;
  const maxH = S.doc.h * 0.8;
  const k = Math.min(1, maxW / w, maxH / h);
  w *= k;
  h *= k;
  const center = atWorld || { x: S.doc.w / 2, y: S.doc.h / 2 };
  const layer = activeLayer();
  const object = createImageObject({
    src: dataUrl,
    pxW: img.width,
    pxH: img.height,
    w,
    h,
    layerId: layer.id,
    name: name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Изображение',
    matrix: translation(center.x - w / 2, center.y - h / 2),
  });
  commitDoc('Добавить изображение', () => {
    S.doc.objects.push(object);
    S.selection = [object.id];
  });
  ensureImage(object);
  setTool('select');
  setTab('props');
  toast('Изображение добавлено', 'ok', `${fmt(w, 1)} × ${fmt(h, 1)} мм. Настройте режим в «Свойствах».`);
}

async function importImageAt(atWorld) {
  try {
    const payload = await openImageDialog();
    if (!payload || payload.canceled) return;
    await addImageData(payload.dataUrl || payload.content, payload.name || 'Изображение', atWorld);
  } catch (error) {
    toast('Не удалось добавить изображение', 'error', error.message);
  }
}

async function handleExternalPath(filePath) {
  try {
    if (!window.luch?.readPath) return;
    const payload = await window.luch.readPath(filePath);
    if (!payload || payload.canceled) return;
    if (payload.kind === 'image') {
      await addImageData(payload.dataUrl, payload.name);
      return;
    }
    if (payload.kind === 'binary') {
      await importPayload(payload);
      return;
    }
    if (payload.name?.toLowerCase().endsWith('.luch')) openProjectContent(payload.content, payload.name, payload.path);
    else handleImportedText(payload.content, payload.name);
  } catch (error) {
    toast('Не удалось открыть файл', 'error', error.message);
  }
}

function handleImportedText(content, name = '') {
  const lower = name.toLowerCase();
  if (lower.endsWith('.luch') || /"app"\s*:\s*"luch-studio"/.test(content.slice(0, 200))) {
    openProjectContent(content, name);
  } else if (lower.endsWith('.dxf')) {
    openVectorImportOptions(importDxf(content), name, 'DXF');
  } else if (lower.endsWith('.svg')) {
    openVectorImportOptions(importSvg(content), name, 'SVG');
  } else if (lower.endsWith('.plt') || lower.endsWith('.hpgl')) {
    openVectorImportOptions(importHpgl(content), name, 'HPGL');
  } else if (lower.endsWith('.eps')) {
    openVectorImportOptions(importEps(content), name, 'EPS');
  } else {
    toast('Неизвестный формат', 'error', 'Поддерживаются SVG, DXF, HPGL/PLT, EPS, PDF, AI и изображения.');
  }
}

async function handleDroppedFile(file) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.luch')) {
    openProjectContent(await file.text(), file.name);
    return;
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  await importPayload({ name: file.name, dataUrl });
}

async function saveTextPayload(content, { defaultName = 'LUCH.txt', filters = [{ name: 'Все файлы', extensions: ['*'] }], title = 'Сохранить файл' } = {}) {
  if (window.luch?.saveText) {
    return window.luch.saveText({ content, defaultName, filters, title });
  }
  downloadText(content, defaultName);
  return { canceled: false, name: defaultName, path: defaultName };
}

async function saveProject(saveAs = false) {
  try {
    const content = serializeProject(S.doc);
    if (!saveAs && S.projectPath && window.luch?.writeText) {
      const result = await window.luch.writeText({ path: S.projectPath, content });
      S.dirty = false;
      updateDirtyUi();
      toast('Проект сохранён', 'ok', result?.name || S.projectPath);
      return;
    }
    const defaultName = `${safeName(S.doc.name, 'LUCH-проект')}.luch`;
    const result = await saveTextPayload(content, {
      defaultName,
      title: 'Сохранить проект LUCH',
      filters: [{ name: 'Проект LUCH', extensions: ['luch'] }, { name: 'Все файлы', extensions: ['*'] }],
    });
    if (result?.canceled) return;
    if (result?.path) S.projectPath = result.path;
    S.dirty = false;
    updateDirtyUi();
    toast('Проект сохранён', 'ok', result?.name || defaultName);
  } catch (error) {
    toast('Не удалось сохранить проект', 'error', error.message);
  }
}

async function openProjectFile() {
  if (S.dirty && S.doc.objects.length) {
    const ok = await confirmDialog({
      title: 'Открыть другой проект?',
      message: 'Текущий макет содержит несохранённые изменения. Открыть файл без сохранения?',
      confirmLabel: 'Открыть',
      danger: true,
    });
    if (!ok) return;
  }
  try {
    const payload = await openProjectDialog();
    if (!payload || payload.canceled) return;
    openProjectContent(payload.content, payload.name, payload.path);
  } catch (error) {
    toast('Не удалось открыть проект', 'error', error.message);
  }
}

function openProjectContent(content, name = '', path = null) {
  try {
    const doc = parseProject(content);
    resetProject(doc, { dirty: false });
    S.projectPath = path || null;
    toast('Проект открыт', 'ok', name || doc.name);
  } catch (error) {
    toast('Не удалось открыть проект', 'error', error.message);
  }
}

function resetProject(doc, options = {}) {
  if (S.preview.active) closePreview();
  S.doc = normalizeDoc(doc);
  S.projectPath = null;
  S.camera.visible = false;
  S.selection = [];
  S.history.undo = [];
  S.history.redo = [];
  S.activeLayerId = S.doc.layers[0]?.id;
  S.plan = null;
  S.dirty = options.dirty ?? false;
  imageCache.clear();
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
  } catch {
    /* ignore */
  }
  S.view.initialized = false;
  renderAll();
  resizeCanvas();
  fitView(false);
  updateDirtyUi();
  if (S.dirty) scheduleAutosave();
}

async function newProject() {
  if (S.dirty && S.doc.objects.length) {
    const ok = await confirmDialog({
      title: 'Новый макет?',
      message: 'Несохранённые изменения будут потеряны. Продолжить?',
      confirmLabel: 'Создать',
    });
    if (!ok) return;
  }
  const doc = createDoc();
  resetProject(doc, { dirty: false });
  setTool('select');
  setTab('props');
  toast('Новый макет создан', 'info');
}

async function generatePlan() {
  const warnings = [];
  const imageMoves = new Map();
  const images = S.doc.objects.filter((object) => {
    if (object.type !== 'image' || object.hidden) return false;
    const layer = layerById(object.layerId);
    return layer && layer.visible !== false && layer.output !== false;
  });
  for (const object of images) {
    const layer = layerById(object.layerId);
    try {
      const job = await rasterizeImageObject(object, layer, S.doc);
      imageMoves.set(object.id, job.moves);
      if (job.warnings?.length) warnings.push(...job.warnings);
    } catch (error) {
      warnings.push(`Изображение «${object.name}»: ${error.message}`);
    }
  }
  const plan = buildPlan(S.doc, { imageMoves, warnings });
  S.plan = plan;
  updateStatus();
  return plan;
}

async function estimateTime() {
  const button = $('#btn-estimate');
  if (button) {
    button.disabled = true;
    button.textContent = 'Считаю…';
  }
  try {
    const plan = await generatePlan();
    const target = $('#estimate-time');
    if (target) target.textContent = formatTime(plan.stats.seconds);
    toast('Расчёт готов', 'ok', `${formatTime(plan.stats.seconds)} · ${Math.round(plan.stats.cutLength)} мм реза`);
    if (S.plan) updateStatus();
  } catch (error) {
    toast('Ошибка расчёта', 'error', error.message);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = 'Рассчитать';
    }
  }
}

async function exportGcodeFile() {
  try {
    const plan = await generatePlan();
    if (!plan.moves.some((move) => move.on)) {
      toast('Нет траекторий для экспорта', 'info', 'Проверьте слои и объекты.');
      return;
    }
    const rawText = serializePlan(plan, S.doc);
    const text = postprocessGcode(rawText, S.doc.settings.protocol, {
      header: S.doc.settings.postHeader,
      footer: S.doc.settings.postFooter,
    });
    const result = await saveTextPayload(text, {
      defaultName: `${safeName(S.doc.name, 'LUCH')}.nc`,
      title: 'Экспорт G-code',
      filters: [{ name: 'G-code', extensions: ['nc', 'gcode', 'txt'] }, { name: 'Все файлы', extensions: ['*'] }],
    });
    if (result?.canceled) return;
    toast('G-code сохранён', 'ok', `${result?.name || 'LUCH.nc'} · ${formatTime(plan.stats.seconds)} · ${plan.moves.length} блоков`);
  } catch (error) {
    toast('Не удалось экспортировать G-code', 'error', error.message);
  }
}

async function exportSvgFile() {
  try {
    const svg = exportSvg(S.doc);
    const result = await saveTextPayload(svg, {
      defaultName: `${safeName(S.doc.name, 'LUCH')}.svg`,
      title: 'Экспорт SVG',
      filters: [{ name: 'SVG', extensions: ['svg'] }],
    });
    if (result?.canceled) return;
    toast('SVG сохранён', 'ok', result?.name || 'LUCH.svg');
  } catch (error) {
    toast('Не удалось экспортировать SVG', 'error', error.message);
  }
}

// ── Предпросмотр: управление ───────────────────────────────
function toggleSimPlay() {
  if (!S.preview.active) return;
  if (S.preview.playing) {
    S.preview.playing = false;
    cancelAnimationFrame(S.preview.raf);
  } else {
    if (S.preview.time >= S.preview.total - 1e-6) {
      S.preview.time = 0;
      rebuildPreviewProgress(0);
      $('#sim-range').value = '0';
    }
    S.preview.playing = true;
    S.preview.lastFrame = performance.now();
    cancelAnimationFrame(S.preview.raf);
    S.preview.raf = requestAnimationFrame(previewTick);
  }
  updateSimPlayButton();
}
function simReset() {
  if (!S.preview.active) return;
  S.preview.time = 0;
  S.preview.playing = false;
  rebuildPreviewProgress(0);
  cancelAnimationFrame(S.preview.raf);
  $('#sim-range').value = '0';
  updatePreviewTime();
  updateSimPlayButton();
  requestDraw();
}

// ── Станок ─────────────────────────────────────────────────
const DEVICE_LABELS = {
  disconnected: 'Не подключён',
  connected: 'Подключён',
  idle: 'Готов',
  busy: 'Выполняет программу',
  paused: 'Пауза',
  stopped: 'Остановлен',
  error: 'Ошибка',
  alarm: 'Авария',
};

function updateDeviceDot() {
  const dot = $('#device-dot');
  if (!dot) return;
  const state = S.deviceState || 'disconnected';
  dot.classList.toggle('on', ['connected', 'idle', 'busy', 'paused'].includes(state));
  dot.classList.toggle('busy', state === 'busy');
}

function handleDeviceState({ state, detail }) {
  S.deviceState = state;
  updateDeviceDot();
  if (state === 'connected') toast('Станок подключён', 'ok');
  if (state === 'error') toast('Ошибка станка', 'error', detail || '');
  if (state === 'alarm') toast('Контроллер в аварии', 'error', 'Нажмите «Разблокировать» после устранения причины.');
  if (S.tab === 'device') renderDevice($('#right-body'));
}

function appendDeviceLog(kind, text) {
  S.deviceLogs.push({ kind, text, at: Date.now() });
  if (S.deviceLogs.length > 400) S.deviceLogs.shift();
  const consoleEl = $('#device-console');
  if (consoleEl) {
    const line = document.createElement('div');
    line.className = kind;
    line.textContent = `${kind === 'send' ? '→' : kind === 'err' ? '!' : kind === 'ok' ? '✓' : '←'} ${text}`;
    consoleEl.appendChild(line);
    while (consoleEl.children.length > 400) consoleEl.firstElementChild.remove();
    consoleEl.scrollTop = consoleEl.scrollHeight;
  }
}

function handleDeviceStatus(status) {
  S.deviceStatus = status;
  const stateEl = $('#device-state');
  if (stateEl) stateEl.textContent = status.state || '—';
  const posEl = $('#device-position');
  if (posEl) {
    const x = status.x == null ? '—' : Number(status.x).toFixed(2);
    const y = status.y == null ? '—' : Number(status.y).toFixed(2);
    posEl.textContent = `${x} / ${y} мм`;
  }
}

function handleDeviceProgress(progress) {
  S.deviceProgress = progress;
  const bar = $('#device-progress-fill');
  const text = $('#device-progress-text');
  if (bar && progress.total) bar.style.width = `${Math.min(100, (progress.sent / progress.total) * 100)}%`;
  if (text) text.textContent = progress.done ? 'Отправлено' : `${progress.sent} / ${progress.total}`;
  if (progress.done) {
    toast('Программа отправлена на станок', 'ok');
    S.deviceBusy = false;
    if (S.tab === 'device') renderDevice($('#right-body'));
  }
}

function deviceProgramModal() {
  return `<div class="modal-body-inner"></div>`;
}

function renderConsoleHtml() {
  return S.deviceLogs
    .map((entry) => {
      const prefix = entry.kind === 'send' ? '→' : entry.kind === 'err' ? '!' : entry.kind === 'ok' ? '✓' : '←';
      return `<div class="${entry.kind}">${escapeHtml(prefix)} ${escapeHtml(entry.text)}</div>`;
    })
    .join('');
}

function openHardwareTestDialog() {
  const body = document.createElement('div');
  body.innerHTML = `
    <p>Пошаговая проверка станка. Физическую безопасность и луч обеспечивает оператор — LUCH только отправляет команды.</p>
    <div class="dialog-note">Наденьте защитные очки. Уберите руки от каретки. Для импульса положите тестовую пластину/фанеру под лазер и включите вытяжку.</div>
    <div class="stat-line"><span>Соединение</span><b>${serial.connected ? 'подключено' : 'нет'}</b></div>
    <div class="stat-line"><span>Состояние</span><b>${escapeHtml(serial.status?.state || '—')}</b></div>
    <div class="btn-grid" style="margin-top:8px">
      <button class="btn ghost" data-test="status">Статус ?</button>
      <button class="btn ghost" data-test="jog" ${serial.connected ? '' : 'disabled'}>Jog X +10 мм</button>
      <button class="btn ghost" data-test="home" ${serial.connected ? '' : 'disabled'}>Домой</button>
      <button class="btn ghost" data-test="unlock" ${serial.connected ? '' : 'disabled'}>Разблокировать</button>
      <button class="btn ghost" data-test="pulse" ${serial.connected ? '' : 'disabled'}>Импульс 1% / 100 мс</button>
      <button class="btn ghost" data-test="log">Сохранить лог</button>
    </div>
    <div class="dialog-note">Импульс выполняется на мощности 1% от $30. Если лазер не реагирует — проверьте $30, режим M3/M4, аварийную цепь и подключение.</div>`;
  openModal({
    title: 'Тест станка и лазера',
    body,
    wide: true,
    buttons: [{ label: 'Закрыть', kind: 'accent' }],
    onMount: ({ body: content }) => {
      content.querySelectorAll('[data-test]').forEach((button) => {
        button.addEventListener('click', async () => {
          const action = button.dataset.test;
          try {
            if (action === 'status') {
              await serial.poll();
              toast('Статус запрошен', 'info', serial.status?.state || '');
            } else if (action === 'jog') {
              await serial.jog('X', 10, 1000);
              toast('Jog X+10 отправлен', 'ok');
            } else if (action === 'home') {
              await serial.home();
            } else if (action === 'unlock') {
              await serial.unlock();
            } else if (action === 'pulse') {
              const ok = await confirmDialog({
                title: 'Импульс лазера?',
                message: 'Лазер включится на 1% примерно на 100 мс. Убедитесь, что под головкой тестовая пластина, крышка закрыта, очки надеты.',
                confirmLabel: 'Импульс',
                danger: true,
              });
              if (ok) {
                await serial.sendProgram('G21\nG90\nM3 S10\nG4 P0.1\nM5\n');
                toast('Импульс выполнен', 'ok', 'Проверьте точку на пластине.');
              }
            } else if (action === 'log') {
              const text = S.deviceLogs.map((entry) => `[${new Date(entry.at).toISOString()}] ${entry.kind}: ${entry.text}`).join('\n');
              const result = await saveTextPayload(text, {
                defaultName: `luch-device-${new Date().toISOString().slice(0, 10)}.log`,
                title: 'Сохранить лог станка',
                filters: [{ name: 'Журнал', extensions: ['log', 'txt'] }],
              });
              if (!result?.canceled) toast('Лог сохранён', 'ok');
            }
          } catch (error) {
            toast('Команда не выполнена', 'error', error.message);
          }
        });
      });
    },
  });
}

function renderDevice(body) {
  if (!body) return;
  const connected = serial.connected;
  const supported = serial.supported;
  const state = S.deviceState || (connected ? 'connected' : 'disconnected');
  const busy = ['busy', 'paused'].includes(state);
  const progress = S.deviceProgress;
  body.innerHTML = `
    <div class="card">
      <div class="device-status">
        <span class="led ${['connected', 'idle', 'busy', 'paused'].includes(state) ? 'on' : ''} ${state === 'busy' ? 'busy' : ''}"></span>
        <span>${connected ? 'Станок подключён' : 'Станок не подключён'}</span>
        <span class="device-state" id="device-state">${escapeHtml(S.deviceStatus?.state || (connected ? DEVICE_LABELS[state] || state : ''))}</span>
      </div>
      <div class="stat-line" style="margin-top:7px"><span>Позиция</span><b id="device-position">${S.deviceStatus?.x != null ? `${Number(S.deviceStatus.x).toFixed(2)} / ${Number(S.deviceStatus.y).toFixed(2)} мм` : '—'}</b></div>
      <div class="btn-grid" style="margin-top:8px">
        <button id="device-connect" class="btn ${connected ? 'ghost' : 'accent'}">${connected ? 'Отключить' : 'Подключить'}</button>
        <button id="device-send" class="btn ghost" ${connected && !busy ? '' : 'disabled'}>${icon('play', 13)} Программа</button>
      </div>
      ${!supported ? `<div class="serial-support">Web Serial недоступен. Запустите приложение в Chrome/Edge или в установленной версии LUCH.</div>` : ''}
      ${busy ? `<div class="progress"><div id="device-progress-fill" style="width:${progress?.total ? (progress.sent / progress.total) * 100 : 0}%"></div></div><div class="tiny dim" id="device-progress-text">${progress?.sent || 0} / ${progress?.total || 0}</div>
        <div class="btn-grid" style="margin-top:6px"><button id="device-pause" class="btn ghost">${state === 'paused' ? 'Продолжить' : 'Пауза'}</button><button id="device-stop" class="btn danger">Стоп</button></div>` : ''}
      <div class="tiny dim" style="margin-top:8px">115200 8N1 · GRBL. Перед отправкой проверьте кадр и фокус.</div>
    </div>
    <div class="card">
      <div class="card-title">Позиционирование</div>
      <div class="row" style="justify-content:space-between">
        <span class="tiny muted">Шаг, мм</span>
        <select id="device-step" style="width:90px">
          <option value="1">1</option><option value="10" selected>10</option><option value="50">50</option>
        </select>
      </div>
      <div class="jog" style="margin-top:8px">
        <span></span><button data-jog="y+">Y+</button><span></span>
        <button data-jog="x-">X−</button><button class="center" id="jog-zero">0</button><button data-jog="x+">X+</button>
        <span></span><button data-jog="y-">Y−</button><span></span>
      </div>
      <div class="btn-grid" style="margin-top:8px">
        <button id="device-home" class="btn ghost" ${connected ? '' : 'disabled'}>${icon('home', 13)} Домой</button>
        <button id="device-unlock" class="btn ghost" ${connected ? '' : 'disabled'}>${icon('unlock', 13)} Разблок.</button>
        <button id="device-zero" class="btn ghost" ${connected ? '' : 'disabled'}>Ноль здесь</button>
        <button id="device-frame" class="btn ghost" ${connected && !busy ? '' : 'disabled'}>${icon('target', 13)} Рамка</button>
      </div>
      <button id="device-test" class="btn ghost" style="width:100%;margin-top:6px">Проверка станка и лазера…</button>
    </div>
    <div class="card">
      <div class="card-title">Консоль</div>
      <div class="console" id="device-console">${renderConsoleHtml()}</div>
      <input id="device-command" type="text" placeholder="Команда GRBL, например $$" style="margin-top:6px">
      <div class="tiny dim" style="margin-top:5px">Enter — отправить. Не отправляйте команды во время программы.</div>
    </div>`;
  on($('#device-connect'), 'click', async () => {
    if (serial.connected) {
      await serial.disconnect();
      renderDevice(body);
      return;
    }
    try {
      await serial.connect();
      renderDevice(body);
    } catch (error) {
      toast('Не удалось подключить станок', 'error', error.message);
    }
  });
  on($('#device-send'), 'click', sendProgramToDevice);
  on($('#device-home'), 'click', () => serial.home().catch((error) => toast('Команда не выполнена', 'error', error.message)));
  on($('#device-test'), 'click', openHardwareTestDialog);
  on($('#device-unlock'), 'click', () => serial.unlock().catch((error) => toast('Команда не выполнена', 'error', error.message)));
  on($('#device-zero'), 'click', () => serial.zero().catch((error) => toast('Команда не выполнена', 'error', error.message)));
  on($('#jog-zero'), 'click', () => serial.zero().catch((error) => toast('Команда не выполнена', 'error', error.message)));
  on($('#device-frame'), 'click', frameSelection);
  $$('[data-jog]').forEach((button) => {
    button.addEventListener('click', () => {
      const [axis, sign] = button.dataset.jog;
      const step = numberValue($('#device-step')?.value, 10);
      serial.jog(axis, sign === '+' ? step : -step, 2500).catch((error) => toast('Не удалось сдвинуть', 'error', error.message));
    });
  });
  on($('#device-pause'), 'click', async () => {
    if (state === 'paused') await serial.resume();
    else await serial.pause();
    renderDevice(body);
  });
  on($('#device-stop'), 'click', async () => {
    await serial.stop();
    renderDevice(body);
  });
  on($('#device-command'), 'keydown', async (event) => {
    if (event.key !== 'Enter') return;
    const line = event.target.value.trim();
    if (!line) return;
    event.target.value = '';
    try {
      if (line === '?') await serial.poll();
      else await serial.sendCommand(line);
    } catch (error) {
      toast('Команда не отправлена', 'error', error.message);
    }
  });
  const consoleEl = $('#device-console');
  if (consoleEl) consoleEl.scrollTop = consoleEl.scrollHeight;
}

function buildFrameProgram(bbox) {
  const s = Math.max(1, Math.round((Number(S.doc.settings.maxS) || 1000) * 0.01));
  const f = 1000;
  const x0 = fmt(bbox.minX);
  const y0 = fmt(bbox.minY);
  const x1 = fmt(bbox.maxX);
  const y1 = fmt(bbox.maxY);
  return `G21\nG90\nM4 S0\nG0 X${x0} Y${y0}\nM4 S${s}\nG1 X${x1} Y${y0} F${f}\nG1 X${x1} Y${y1}\nG1 X${x0} Y${y1}\nG1 X${x0} Y${y0}\nM5\nM4 S0\n`;
}

async function frameSelection() {
  const bbox = currentBBox() || mergeBoxes(S.doc.objects.filter((object) => !object.hidden).map(objectBBox));
  if (!bbox) {
    toast('Нечего обводить', 'info');
    return;
  }
  const ok = await confirmDialog({
    title: 'Обвести рамкой?',
    message: `Лазер будет включён на малой мощности (1%), чтобы показать габарит ${fmt(bbox.width, 1)} × ${fmt(bbox.height, 1)} мм. Убедитесь, что на столе нет рук и посторонних предметов.`,
    confirmLabel: 'Обвести',
    danger: true,
  });
  if (!ok) return;
  try {
    await serial.sendProgram(buildFrameProgram(bbox));
    toast('Рамка выполнена', 'ok');
  } catch (error) {
    toast('Не удалось обвести рамку', 'error', error.message);
  }
}

async function sendProgramToDevice() {
  try {
    const plan = await generatePlan();
    if (!plan.moves.some((move) => move.on)) {
      toast('Нет траекторий', 'info');
      return;
    }
    const rawText = serializePlan(plan, S.doc);
    const text = postprocessGcode(rawText, S.doc.settings.protocol, {
      header: S.doc.settings.postHeader,
      footer: S.doc.settings.postFooter,
    });
    const safety = analyzeJobSafety(plan, S.doc, { bbox: planBBox(plan) });
    const warningHtml = safety.warnings.length
      ? `<div class="dialog-note" style="border-color:var(--warn,#d97706);color:var(--warn,#d97706)">${safety.warnings.map((warning) => escapeHtml(warning)).join('<br>')}</div>`
      : '<div class="dialog-note">Проверки безопасности: ошибок не обнаружено.</div>';
    const body = document.createElement('div');
    body.innerHTML = `<p>Программа будет отправлена на подключённый GRBL-станок.</p>
      <div class="stat-line"><span>Время (оценка)</span><b>${formatTime(plan.stats.seconds)}</b></div>
      <div class="stat-line"><span>Длина реза</span><b>${Math.round(plan.stats.cutLength)} мм</b></div>
      <div class="stat-line"><span>Строк G-code</span><b>${text.split('\n').length}</b></div>
      <div class="stat-line"><span>Мощность / режим</span><b>${S.doc.settings.laserMode}</b></div>
      ${warningHtml}
      <div class="dialog-note">Убедитесь, что материал и фокус настроены, крышка закрыта, а аварийная кнопка доступна.</div>`;
    openModal({
      title: 'Отправить программу?',
      body,
      buttons: [
        { label: 'Отмена', kind: 'ghost' },
        {
          label: 'Отправить',
          kind: 'accent',
          onClick: () => {
            S.deviceBusy = true;
            serial.setCharacterWindow(S.doc.settings.characterWindow);
            serial
              .sendProgram(text)
              .then(() => {
                S.deviceBusy = false;
                if (S.tab === 'device') renderDevice($('#right-body'));
              })
              .catch((error) => {
                S.deviceBusy = false;
                toast('Отправка прервана', 'error', error.message);
                if (S.tab === 'device') renderDevice($('#right-body'));
              });
            setTimeout(() => {
              if (S.tab === 'device') renderDevice($('#right-body'));
            }, 120);
          },
        },
      ],
    });
  } catch (error) {
    toast('Не удалось подготовить программу', 'error', error.message);
  }
}

// ── Прочее ─────────────────────────────────────────────────
function selectAllObjects() {
  S.selection = S.doc.objects.filter((object) => !object.hidden && !object.locked).map((object) => object.id);
  renderSelectionUi();
  requestDraw();
}
function toggleGrid() {
  S.grid = !S.grid;
  S.doc.settings.showGrid = S.grid;
  updateGridUi();
  markDirty();
  requestDraw();
}
function toggleSnap() {
  S.snap = !S.snap;
  S.doc.settings.snapEnabled = S.snap;
  updateGridUi();
  markDirty();
}
function nudgeSelection(dx, dy) {
  if (!S.selection.length) return;
  commitDoc('Сдвиг', () => {
    for (const object of selectedObjects()) object.m = multiply(translation(dx, dy), object.m);
  });
}

function copySelection() {
  if (!S.selection.length) return;
  S.clipboard = selectedObjects().map((object) => structuredClone(object));
  S.pasteCount = 0;
  toast(`Скопировано объектов: ${S.clipboard.length}`, 'info');
}

function pasteClipboard() {
  if (!S.clipboard.length) return;
  S.pasteCount += 1;
  const offset = 5 * S.pasteCount;
  const clones = S.clipboard.map((source) => {
    const clone = structuredClone(source);
    clone.id = uid(source.type === 'text' ? 'txt' : source.type === 'image' ? 'img' : 'obj');
    clone.m = multiply(translation(offset, -offset), source.m);
    clone.name = `${source.name} копия`;
    return clone;
  });
  commitDoc('Вставить', () => {
    S.doc.objects.push(...clones);
    S.selection = clones.map((object) => object.id);
  });
  toast(`Вставлено объектов: ${clones.length}`, 'ok');
}

// ── Контекстные меню ───────────────────────────────────────
function openObjectMenu(screen, object) {
  openMenuAt(screen.x + 6, screen.y + 6, [
    ...(object.type === 'text' ? [
      { label: 'Редактировать текст…', icon: 'type', action: () => openTextDialog(object) },
      { label: 'Преобразовать в контур', icon: 'pen', action: () => convertTextToPath(object) },
    ] : []),
    ...(object.type !== 'image' ? [{ label: 'Править узлы', icon: 'nodes', action: () => { setTool('node'); enterNodeEdit(object); } }] : []),
    { label: 'Разбить на контуры', icon: 'split', action: () => splitObjectsToContours([object]) },
    { label: 'Наружный / внутренний контур…', icon: 'offset', action: () => { select([object.id]); openOffsetDialog(); } },
    { separator: true },
    { label: 'Дублировать', shortcut: 'Ctrl+D', icon: 'duplicate', action: duplicateSelection },
    { label: 'В центр стола', icon: 'target', action: centerSelection },
    { separator: true },
    { label: 'Отразить по горизонтали', icon: 'flip-h', action: () => flipSelection('h') },
    { label: 'Отразить по вертикали', icon: 'flip-v', action: () => flipSelection('v') },
    { separator: true },
    { label: 'Удалить', shortcut: 'Delete', icon: 'trash', action: deleteSelection },
  ]);
}

function openCanvasMenu(screen) {
  openMenuAt(screen.x + 6, screen.y + 6, [
    { label: 'Выделить всё', shortcut: 'Ctrl+A', disabled: !S.doc.objects.length, action: selectAllObjects },
    { label: 'Вписать стол', shortcut: 'Ctrl+0', icon: 'fit', action: () => fitView(true) },
    { separator: true },
    { label: S.grid ? 'Скрыть сетку' : 'Показать сетку', icon: 'grid', action: toggleGrid },
    { label: S.snap ? 'Отключить привязку' : 'Включить привязку', action: toggleSnap },
    { separator: true },
    { label: 'Демо-макет', icon: 'zap', action: createDemoProject },
    { label: 'Импорт SVG…', icon: 'import', action: importSvgFile },
  ]);
}

// ── Клавиатура ─────────────────────────────────────────────
function isTypingTarget(target) {
  return target instanceof HTMLElement && (target.matches('input, textarea, select') || target.isContentEditable);
}

function handleKeyDown(event) {
  if (anyModalOpen()) return;
  if (isTypingTarget(event.target)) {
    if (event.key === 'Escape') event.target.blur();
    return;
  }
  if ($('#menu-root')?.children.length) {
    closeMenu();
    if (event.key === 'Escape') {
      event.preventDefault();
      return;
    }
  }
  const ctrl = event.ctrlKey || event.metaKey;
  const key = event.key;
  const code = event.code || '';

  if (key === 'F1') {
    event.preventDefault();
    openShortcuts();
    return;
  }
  if (ctrl) {
    const lower = key.toLowerCase();
    const isCtrlKey = (letter) => lower === letter || code === `Key${letter.toUpperCase()}`;
    if (isCtrlKey('z')) {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (isCtrlKey('y')) {
      event.preventDefault();
      redo();
      return;
    }
    if (isCtrlKey('a')) {
      event.preventDefault();
      selectAllObjects();
      return;
    }
    if (isCtrlKey('d')) {
      event.preventDefault();
      duplicateSelection();
      return;
    }
    if (isCtrlKey('c')) {
      event.preventDefault();
      copySelection();
      return;
    }
    if (isCtrlKey('v')) {
      event.preventDefault();
      pasteClipboard();
      return;
    }
    if (isCtrlKey('s')) {
      event.preventDefault();
      saveProject(event.shiftKey);
      return;
    }
    if (isCtrlKey('o')) {
      event.preventDefault();
      openProjectFile();
      return;
    }
    if (isCtrlKey('n')) {
      event.preventDefault();
      newProject();
      return;
    }
    if (isCtrlKey('p')) {
      event.preventDefault();
      startPreview();
      return;
    }
    if (isCtrlKey('e')) {
      event.preventDefault();
      exportGcodeFile();
      return;
    }
    if (lower === '0' || code === 'Digit0' || code === 'Numpad0') {
      event.preventDefault();
      fitView(true);
      return;
    }
    if (lower === '1' || code === 'Digit1' || code === 'Numpad1') {
      event.preventDefault();
      setZoom100();
      return;
    }
    return;
  }

  if (key === ' ') {
    if (S.preview.active) {
      event.preventDefault();
      toggleSimPlay();
      return;
    }
    S.spaceDown = true;
    canvas.classList.add('tool-pan');
    event.preventDefault();
    return;
  }
  if (key === 'Escape') {
    if (S.preview.active) {
      closePreview();
      return;
    }
    if (S.nodeEdit) {
      S.nodeEdit = null;
      setTool('select');
      requestDraw();
      return;
    }
    if (S.pen) {
      cancelPen();
      return;
    }
    if (S.measure) {
      cancelMeasure();
      return;
    }
    if (S.drag) {
      S.drag = null;
      requestDraw();
      return;
    }
    if (S.selection.length) {
      clearSelection();
      return;
    }
    setTool('select');
    return;
  }
  if (S.preview.active) return;

  if (key === 'Delete' || key === 'Backspace') {
    if (S.tool === 'node' && S.nodeEdit?.selected.size) {
      event.preventDefault();
      deleteSelectedNodes();
      return;
    }
    if (S.selection.length) {
      event.preventDefault();
      deleteSelection();
    }
    return;
  }
  if (S.tool === 'node' && !ctrl && key.toLowerCase() === 'c') {
    event.preventDefault();
    const object = nodeEditObject();
    if (object) {
      const anyOpen = object.subs.some((subpath) => !subpath.closed);
      setSelectedSubpathClosed(anyOpen);
    }
    return;
  }
  if (!ctrl && (key.toLowerCase() === 'f' || code === 'KeyF')) {
    event.preventDefault();
    fitView(true);
    return;
  }
  if (!ctrl && (key === '/' || code === 'Slash')) {
    event.preventDefault();
    openShortcuts();
    return;
  }
  if (!ctrl && !event.shiftKey && (key.toLowerCase() === 'w' || code === 'KeyW')) {
    event.preventDefault();
    setTransformMode('move');
    return;
  }
  if (!ctrl && !event.shiftKey && (key.toLowerCase() === 'e' || code === 'KeyE')) {
    event.preventDefault();
    setTransformMode('rotate');
    return;
  }
  if (!ctrl && !event.shiftKey && (key.toLowerCase() === 'r' || code === 'KeyR')) {
    event.preventDefault();
    setTransformMode('scale');
    return;
  }
  if (!ctrl && event.shiftKey && (key.toLowerCase() === 'r' || code === 'KeyR')) {
    event.preventDefault();
    setTool('rect');
    return;
  }
  if (!ctrl && event.shiftKey && (key.toLowerCase() === 'e' || code === 'KeyE')) {
    event.preventDefault();
    setTool('ellipse');
    return;
  }
  if (key === 'Enter') {
    if (S.pen) {
      finishPen(false);
      return;
    }
    if (S.measure) {
      S.measure = null;
      requestDraw();
      return;
    }
    if (S.tool === 'node' && S.nodeEdit) {
      S.nodeEdit = null;
      setTool('select');
      return;
    }
  }
  if (key.startsWith('Arrow')) {
    if (!S.selection.length) return;
    event.preventDefault();
    const step = event.shiftKey ? 1 : event.altKey ? 10 : 0.1;
    if (S.tool === 'node' && S.nodeEdit?.selected.size) {
      if (key === 'ArrowLeft') nudgeSelectedNodes(-step, 0);
      else if (key === 'ArrowRight') nudgeSelectedNodes(step, 0);
      else if (key === 'ArrowUp') nudgeSelectedNodes(0, step);
      else if (key === 'ArrowDown') nudgeSelectedNodes(0, -step);
      return;
    }
    if (key === 'ArrowLeft') nudgeSelection(-step, 0);
    else if (key === 'ArrowRight') nudgeSelection(step, 0);
    else if (key === 'ArrowUp') nudgeSelection(0, step);
    else if (key === 'ArrowDown') nudgeSelection(0, -step);
    return;
  }
  const codeTools = { KeyV: 'select', KeyN: 'node', KeyS: 'star', KeyL: 'line', KeyP: 'pen', KeyT: 'text', KeyI: 'image', KeyO: 'offset', KeyM: 'measure' };
  if (codeTools[code]) {
    event.preventDefault();
    setTool(codeTools[code]);
    return;
  }
  const tool = TOOLS.find((entry) => entry.key.toLowerCase() === key.toLowerCase());
  if (tool) {
    event.preventDefault();
    setTool(tool.id);
  }
}

function handleKeyUp(event) {
  if (event.key === ' ') {
    S.spaceDown = false;
    canvas.classList.remove('tool-pan');
  }
}

// ── Демо-макет ─────────────────────────────────────────────
function createDemoProject() {
  const doc = createDoc();
  doc.name = 'Демо · брелок LUCH';
  doc.w = 300;
  doc.h = 200;
  const cut = doc.layers[0];
  const engrave = doc.layers[1];
  const score = doc.layers[2];
  engrave.interval = 0.12;
  engrave.power = 30;
  engrave.speed = 2800;
  score.power = 16;
  score.speed = 2200;

  const addPath = (kind, w, h, x, y, layerId, options = {}, name = 'Фигура') => {
    const geometry = shapeSubs(kind, w, h, options);
    doc.objects.push(createPathObject({ subs: geometry.subs, layerId, name, matrix: translation(x, y) }));
    return doc.objects[doc.objects.length - 1];
  };
  const addText = (text, size, x, y, layerId, align = 'left', letterSpacing = 0) => {
    const rendered = renderText(text, { size, align, letterSpacing });
    doc.objects.push(
      createTextObject({
        text,
        layerId,
        size,
        align,
        letterSpacing,
        subs: rendered.subs,
        width: rendered.width,
        height: rendered.height,
        matrix: translation(x - rendered.width / 2, y),
        name: text.slice(0, 32),
      }),
    );
    return doc.objects[doc.objects.length - 1];
  };

  const outer = addPath('rect', 180, 120, 60, 40, cut.id, { radius: 9 }, 'Основа брелока');
  const inner = addPath('rect', 168, 108, 66, 46, score.id, { radius: 6 }, 'Внутренняя рамка');
  addPath('ellipse', 6, 6, 225, 145, cut.id, {}, 'Отверстие');
  addPath('star', 24, 24, 76, 54, cut.id, { points: 5, inner: 0.45 }, 'Звезда');
  addPath('ellipse', 4, 4, 205, 55, score.id, {}, 'Точка 1');
  addPath('ellipse', 4, 4, 214, 55, score.id, {}, 'Точка 2');
  const lineObject = createPathObject({
    subs: [{ closed: false, pts: [[0, 0], [30, 0]] }],
    layerId: score.id,
    name: 'Линия-акцент',
    matrix: translation(90, 62),
  });
  doc.objects.push(lineObject);
  const title = addText('LUCH', 40, 150, 100, engrave.id, 'center');
  const subtitle = addText('ЛАЗЕРНАЯ СТУДИЯ', 7.2, 150, 86, score.id, 'center', 0.35);
  const year = addText('2026', 6, 150, 52, score.id, 'center');

  resetProject(doc, { dirty: true });
  S.selection = [title.id];
  setActiveLayer(cut.id);
  renderAll();
  fitView(false);
  setTab('props');
  toast('Демо-макет загружен', 'ok', 'Брелок 180 × 120 мм: резка, гравировка и разметка.');
}

// ── Инициализация ──────────────────────────────────────────
function bindUi() {
  $('#brand-logo').innerHTML = LOGO;
  $('#empty-icon').innerHTML = icon('layers', 38);
  $('#btn-undo').innerHTML = `${icon('undo', 16)}<span>Отменить</span>`;
  $('#btn-redo').innerHTML = `${icon('redo', 16)}<span>Повторить</span>`;
  $('#btn-undo').classList.add('history-btn');
  $('#btn-redo').classList.add('history-btn');
  $('#btn-help').innerHTML = icon('help', 17);
  $('#sim-play').innerHTML = icon('play', 16);
  $('#sim-stop').innerHTML = icon('stop', 14);
  $('#sim-close').innerHTML = icon('close', 15);
  $('#btn-sim').innerHTML = `${icon('play', 14)}<span>Симуляция</span>`;
  $('#btn-device').insertAdjacentHTML('afterbegin', icon('device', 14));
  $('#btn-import').insertAdjacentHTML('afterbegin', icon('import', 14));
  $('#btn-save').insertAdjacentHTML('afterbegin', icon('save', 14));
  $('#empty-import').insertAdjacentHTML('afterbegin', icon('import', 14));
  $('#empty-text').insertAdjacentHTML('afterbegin', icon('type', 14));

  const nameInput = $('#doc-name');
  nameInput.value = S.doc.name;
  nameInput.addEventListener('input', () => {
    S.doc.name = nameInput.value.slice(0, 120);
    document.title = `${S.doc.name || 'Новый макет'} — LUCH`;
    markDirty();
  });
  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') nameInput.blur();
  });

  $$('[data-menu]').forEach((button) => {
    button.addEventListener('click', () => {
      const menu = button.dataset.menu;
      const items = menu === 'file' ? fileMenuItems() : menu === 'edit' ? editMenuItems() : menu === 'view' ? viewMenuItems() : helpMenuItems();
      openMenuAtAnchor(button, items);
    });
  });

  on($('#btn-undo'), 'click', undo);
  on($('#btn-redo'), 'click', redo);
  on($('#btn-save'), 'click', () => saveProject());
  on($('#btn-import'), 'click', () => openImportMenu($('#btn-import')));
  on($('#btn-sim'), 'click', startPreview);
  on($('#btn-help'), 'click', openShortcuts);
  on($('#btn-device'), 'click', () => {
    setTab('device');
    if (!serial.supported) toast('Web Serial недоступен', 'info', 'Откройте LUCH в установленной версии или в Chrome/Edge.');
  });

  $$('#right-tabs button').forEach((button) => button.addEventListener('click', () => setTab(button.dataset.tab)));
  $$('#tools .tool').forEach((button) => button.addEventListener('click', () => setTool(button.dataset.tool)));

  on($('#layer-add'), 'click', addLayer);
  on($('#layer-up'), 'click', () => moveLayer(-1));
  on($('#layer-down'), 'click', () => moveLayer(1));
  on($('#layer-delete'), 'click', () => deleteLayer(S.activeLayerId));
  on($('#object-clear'), 'click', deleteSelection);

  $('#layer-list').addEventListener('click', (event) => {
    const row = event.target.closest('[data-layer]');
    if (!row) return;
    const layer = layerById(row.dataset.layer);
    if (!layer) return;
    const action = event.target.closest('[data-act]');
    if (action?.dataset.act === 'visible') {
      commitDoc('Видимость слоя', () => {
        layer.visible = layer.visible === false;
      });
      return;
    }
    setActiveLayer(layer.id);
    setTab('layer');
  });
  $('#layer-list').addEventListener('dblclick', (event) => {
    const row = event.target.closest('[data-layer]');
    const layer = row && layerById(row.dataset.layer);
    if (layer) renameLayerDialog(layer);
  });

  $('#object-list').addEventListener('click', (event) => {
    const row = event.target.closest('[data-object]');
    if (!row) return;
    const object = objectById(row.dataset.object);
    if (!object) return;
    const action = event.target.closest('[data-act]');
    if (action?.dataset.act === 'visible') {
      commitDoc('Видимость объекта', () => {
        object.hidden = !object.hidden;
      });
      if (object.hidden) S.selection = S.selection.filter((id) => id !== object.id);
      return;
    }
    if (action?.dataset.act === 'lock') {
      commitDoc('Блокировка объекта', () => {
        object.locked = !object.locked;
        if (object.locked) S.selection = S.selection.filter((id) => id !== object.id);
      });
      return;
    }
    if (event.shiftKey) toggleSelect(object.id);
    else select([object.id]);
    setTab('props');
  });
  $('#object-list').addEventListener('dblclick', (event) => {
    const row = event.target.closest('[data-object]');
    const object = row && objectById(row.dataset.object);
    if (object?.type === 'text') openTextDialog(object);
  });

  on($('#toggle-grid'), 'click', () => {
    toggleGrid();
    markDirty();
  });
  on($('#toggle-snap'), 'click', () => {
    toggleSnap();
    markDirty();
  });
  on($('#zoom-in'), 'click', () => zoomAt(CW / 2, CH / 2, 1.25));
  on($('#zoom-out'), 'click', () => zoomAt(CW / 2, CH / 2, 0.8));
  on($('#zoom-fit'), 'click', () => fitView(true));
  on($('#zoom-value'), 'click', setZoom100);

  on($('#empty-import'), 'click', () => openImportMenu($('#empty-import')));
  on($('#empty-text'), 'click', () => openTextDialog(null, { x: S.doc.w / 2, y: S.doc.h / 2 }));
  on($('#empty-demo'), 'click', createDemoProject);

  on($('#sim-play'), 'click', toggleSimPlay);
  on($('#sim-stop'), 'click', simReset);
  on($('#sim-close'), 'click', closePreview);
  on($('#sim-range'), 'input', (event) => {
    if (!S.preview.active) return;
    const time = (numberValue(event.target.value, 0) / 1000) * S.preview.total;
    S.preview.time = time;
    S.preview.playing = false;
    cancelAnimationFrame(S.preview.raf);
    rebuildPreviewProgress(time);
    updatePreviewTime();
    updateSimPlayButton();
    requestDraw();
  });
  on($('#sim-speed'), 'change', (event) => {
    S.preview.speed = numberValue(event.target.value, 10);
  });

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    onPointerDown(event);
  });
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('pointerleave', () => {
    if (!S.drag) onPointerLeave();
  });
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('dblclick', onDoubleClick);

  document.addEventListener('keydown', handleKeyDown);
  document.addEventListener('keyup', handleKeyUp);

  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('drop', async (event) => {
    event.preventDefault();
    const files = [...(event.dataTransfer?.files || [])].slice(0, 8);
    for (const file of files) {
      try {
        await handleDroppedFile(file);
      } catch (error) {
        toast(`Не удалось открыть ${file.name}`, 'error', error.message);
      }
    }
  });

  window.luch?.onMenu?.((payload) => {
    if (!payload) return;
    if (payload.type === 'open-path' && payload.path) handleExternalPath(payload.path);
    else if (payload.type === 'new') newProject();
    else if (payload.type === 'open') openProjectFile();
    else if (payload.type === 'save') saveProject();
    else if (payload.type === 'simulate') startPreview();
  });

  const observer = new ResizeObserver(() => resizeCanvas());
  observer.observe(canvasWrap);
}

function initialize() {
  S.grid = S.doc.settings.showGrid !== false;
  S.snap = S.doc.settings.snapEnabled !== false;
  bindUi();
  renderAll();
  resizeCanvas();
  fitView(false);
  updateDeviceDot();
  if (restored) {
    setTimeout(() => toast('Сессия восстановлена', 'info', 'Продолжите с последнего автосохранения или создайте новый макет.'), 500);
  }
  document.title = `${S.doc.name || 'Новый макет'} — LUCH`;
  window.__LUCH__ = {
    version: '2.3.0',
    state: S,
    get doc() {
      return S.doc;
    },
    reset: () => resetProject(createDoc(), { dirty: false }),
    newProject,
    createDemo: createDemoProject,
    importSvgText: (text, name = 'test.svg') => importSvgContent(text, name),
    importDxfText: (text, name = 'test.dxf') => importDxfContent(text, name),
    addRect: (x, y, w, h, layerIndex = 0, radius = 0) => {
      const layer = S.doc.layers[layerIndex] || S.doc.layers[0];
      const shape = shapeSubs('rect', w, h, { radius });
      const object = createPathObject({ subs: shape.subs, layerId: layer.id, name: 'Прямоугольник', matrix: translation(x, y) });
      commitDoc('Тестовая фигура', () => {
        S.doc.objects.push(object);
        S.selection = [object.id];
      });
      return object.id;
    },
    addText: (text, options = {}) => {
      const rendered = renderText(text, { size: options.size || 10, letterSpacing: options.letterSpacing || 0, align: options.align || 'left' });
      const layer = S.doc.layers[options.layerIndex || 1] || S.doc.layers[0];
      const object = createTextObject({
        text,
        layerId: layer.id,
        size: options.size || 10,
        letterSpacing: options.letterSpacing || 0,
        align: options.align || 'left',
        subs: rendered.subs,
        width: rendered.width,
        height: rendered.height,
        matrix: translation(options.x ?? S.doc.w / 2 - rendered.width / 2, options.y ?? S.doc.h / 2 - rendered.height / 2),
        name: text.slice(0, 32),
      });
      commitDoc('Тестовый текст', () => {
        S.doc.objects.push(object);
        S.selection = [object.id];
      });
      return object.id;
    },
    generatePlan,
    getGcode: async () => serializePlan(await generatePlan(), S.doc),
    getStats: async () => (await generatePlan()).stats,
    getPlanWarnings: async () => (await generatePlan()).warnings,
    exportSvgText: () => exportSvg(S.doc),
    serialize: () => serializeProject(S.doc),
    select: (ids) => select(ids),
    clearSelection,
    fit: () => fitView(false),
    setTool,
    setTab,
    renderAll,
    undo,
    redo,
    toggleGrid,
    toggleSimPlay,
    closePreview,
    startPreview,
    addLayer,
    setActiveLayer,
    addImage: (dataUrl, name = 'test.png') => addImageData(dataUrl, name, null),
    openNestDialog,
    openVariableDataDialog,
    openTraceDialog,
    openCameraDialog,
    openCameraCalibrationDialog,
    openCalibrationDialog,
    openFocusMapDialog,
    openPluginsDialog,
    screenOf: (x, y) => worldToScreen(x, y),
    worldOf: (x, y) => screenToWorld(x, y),
  };
}

initialize();



