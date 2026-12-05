// Кривые Безье для узлового редактора.
// Подпуть может хранить curve = { anchors, handles }, где handles[i] = { in:[dx,dy], out:[dx,dy] }.
// Для вывода/геометрии используется sub.pts — уже сплющенная ломаная; она пересобирается после правок.

const ZERO = { in: [0, 0], out: [0, 0] };

export function ensureCurve(subpath) {
  if (subpath.curve?.anchors?.length) return subpath.curve;
  subpath.curve = {
    anchors: subpath.pts.map((point) => [point[0], point[1]]),
    handles: subpath.pts.map(() => ({ in: [0, 0], out: [0, 0] })),
  };
  return subpath.curve;
}

function cubicPoint(p0, p1, p2, p3, t) {
  const u = 1 - t;
  return [
    u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
    u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
  ];
}

function segmentControls(curve, i, closed) {
  const anchors = curve.anchors;
  const j = (i + 1) % anchors.length;
  if (!closed && i + 1 >= anchors.length) return null;
  const p0 = anchors[i];
  const p3 = anchors[j];
  const out = curve.handles[i]?.out || [0, 0];
  const inn = curve.handles[j]?.in || [0, 0];
  return { p0, p1: [p0[0] + out[0], p0[1] + out[1]], p2: [p3[0] + inn[0], p3[1] + inn[1]], p3, j };
}

export function flattenSub(subpath, steps = 18) {
  if (!subpath.curve?.anchors?.length) return subpath.pts.map((point) => point.slice());
  const curve = subpath.curve;
  const anchors = curve.anchors;
  if (anchors.length < 2) return anchors.map((point) => point.slice());
  const closed = Boolean(subpath.closed);
  const points = [];
  const segments = closed ? anchors.length : anchors.length - 1;
  points.push([anchors[0][0], anchors[0][1]]);
  for (let i = 0; i < segments; i++) {
    const controls = segmentControls(curve, i, closed);
    if (!controls) break;
    const { p0, p1, p2, p3 } = controls;
    const straight = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 1e-7 && Math.hypot(p2[0] - p3[0], p2[1] - p3[1]) < 1e-7;
    if (straight) {
      if (!(closed && i === segments - 1)) points.push([p3[0], p3[1]]);
      continue;
    }
    const length = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
    const count = Math.max(6, Math.min(80, Math.ceil(length / 2.5)));
    for (let step = 1; step <= count; step++) {
      const point = cubicPoint(p0, p1, p2, p3, step / count);
      if (closed && i === segments - 1 && step === count) break;
      points.push(point);
    }
  }
  return points;
}

export function rebake(subpath) {
  if (subpath.curve?.anchors?.length) subpath.pts = flattenSub(subpath, 18);
  return subpath;
}

export function subAnchors(subpath) {
  return subpath.curve?.anchors || subpath.pts;
}

export function setAnchor(subpath, index, point) {
  if (subpath.curve) {
    subpath.curve.anchors[index] = [point[0], point[1]];
    rebake(subpath);
  } else {
    subpath.pts[index] = [point[0], point[1]];
  }
}

export function splitCurveSegment(subpath, index, t = 0.5) {
  const curve = ensureCurve(subpath);
  const closed = Boolean(subpath.closed);
  const n = curve.anchors.length;
  const i = index;
  const j = (i + 1) % n;
  if (!closed && i + 1 >= n) return null;
  const tt = Math.max(0.001, Math.min(0.999, t));
  const p0 = curve.anchors[i];
  const p3 = curve.anchors[j];
  const out = curve.handles[i]?.out || [0, 0];
  const inn = curve.handles[j]?.in || [0, 0];
  const p1 = [p0[0] + out[0], p0[1] + out[1]];
  const p2 = [p3[0] + inn[0], p3[1] + inn[1]];
  const lerp = (a, b) => [a[0] + (b[0] - a[0]) * tt, a[1] + (b[1] - a[1]) * tt];
  const a = lerp(p0, p1);
  const b = lerp(p1, p2);
  const c = lerp(p2, p3);
  const d = lerp(a, b);
  const e = lerp(b, c);
  const anchor = lerp(d, e);
  curve.handles[i] = { ...(curve.handles[i] || ZERO), out: [a[0] - p0[0], a[1] - p0[1]] };
  curve.handles[j] = { ...(curve.handles[j] || ZERO), in: [c[0] - p3[0], c[1] - p3[1]] };
  const newHandle = {
    in: [d[0] - anchor[0], d[1] - anchor[1]],
    out: [e[0] - anchor[0], e[1] - anchor[1]],
  };
  curve.anchors.splice(i + 1, 0, anchor);
  curve.handles.splice(i + 1, 0, newHandle);
  rebake(subpath);
  return { anchor, index: i + 1, handle: newHandle };
}

export function smoothAnchors(subpath, indices = null) {
  const curve = ensureCurve(subpath);
  const n = curve.anchors.length;
  const closed = Boolean(subpath.closed);
  const targets = indices?.length ? indices : curve.anchors.map((_, index) => index);
  for (const i of targets) {
    if (i < 0 || i >= n) continue;
    const prev = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const next = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    const p = curve.anchors[i];
    const a = curve.anchors[prev];
    const b = curve.anchors[next];
    const tangent = [((b[0] - a[0]) / 6) || ((b[0] - p[0]) / 3), ((b[1] - a[1]) / 6) || ((b[1] - p[1]) / 3)];
    curve.handles[i] = { in: [-tangent[0], -tangent[1]], out: [tangent[0], tangent[1]] };
  }
  rebake(subpath);
}

export function straightenAnchors(subpath, indices = null) {
  if (!subpath.curve) return;
  const curve = subpath.curve;
  const targets = indices?.length ? indices : curve.anchors.map((_, index) => index);
  for (const i of targets) {
    if (curve.handles[i]) curve.handles[i] = { in: [0, 0], out: [0, 0] };
  }
  rebake(subpath);
}

export function curveSegmentInfo(subpath, index) {
  if (!subpath.curve) return null;
  const closed = Boolean(subpath.closed);
  return segmentControls(subpath.curve, index, closed);
}

export function curvePoint(subpath, index, t) {
  const controls = curveSegmentInfo(subpath, index);
  if (!controls) return null;
  return cubicPoint(controls.p0, controls.p1, controls.p2, controls.p3, Math.max(0, Math.min(1, t)));
}
