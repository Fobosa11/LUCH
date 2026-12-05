// LUCH — аффинные преобразования 2D.
// Матрица [a, b, c, d, e, f]: x' = a*x + c*y + e; y' = b*x + d*y + f.

export const IDENTITY = [1, 0, 0, 1, 0, 0];

export function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

export function compose(...matrices) {
  return matrices.reduce((acc, m) => multiply(acc, m), IDENTITY);
}

export function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function translation(x, y) {
  return [1, 0, 0, 1, x, y];
}

export function scaling(sx, sy = sx) {
  return [sx, 0, 0, sy, 0, 0];
}

export function rotation(deg, cx = 0, cy = 0) {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
}

export function determinant(m) {
  return m[0] * m[3] - m[1] * m[2];
}

export function invert(m) {
  const det = determinant(m);
  if (Math.abs(det) < 1e-12) return IDENTITY.slice();
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
}

export function matrixAngle(m) {
  return (Math.atan2(m[1], m[0]) * 180) / Math.PI;
}

export function matrixScale(m) {
  return Math.hypot(m[0], m[1]);
}
