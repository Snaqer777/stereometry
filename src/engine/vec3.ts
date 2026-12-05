import { Vec3 } from '../types/geometry';

export const EPS = 1e-6;

export function vec3(x: number, y: number, z: number): Vec3 {
  return { x, y, z };
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function length(v: Vec3): number {
  return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
}

export function dist(a: Vec3, b: Vec3): number {
  return length(sub(a, b));
}

export function normalize(v: Vec3): Vec3 {
  const len = length(v);
  if (len < 1e-12) return { x: 0, y: 0, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function samePoint(a: Vec3, b: Vec3, eps = 1e-4): boolean {
  return dist(a, b) < eps;
}

export function centroid(pts: Vec3[]): Vec3 {
  if (pts.length === 0) return { x: 0, y: 0, z: 0 };
  let sx = 0,
    sy = 0,
    sz = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
    sz += p.z;
  }
  return { x: sx / pts.length, y: sy / pts.length, z: sz / pts.length };
}

/**
 * Plane equation: dot(n, p) + d = 0, with |n| = 1
 */
export interface Plane {
  n: Vec3;
  d: number;
}

export function planeFromThreePoints(p1: Vec3, p2: Vec3, p3: Vec3): Plane | null {
  const u = sub(p2, p1);
  const v = sub(p3, p1);
  const rawN = cross(u, v);
  const len = length(rawN);
  if (len < 1e-7) return null;
  const n = scale(rawN, 1 / len);
  const d = -dot(n, p1);
  return { n, d };
}

export function planeFromTwoPointsAndDir(p1: Vec3, p2: Vec3, dir: Vec3): Plane | null {
  const u = sub(p2, p1);
  const rawN = cross(u, dir);
  const len = length(rawN);
  if (len < 1e-7) return null;
  const n = scale(rawN, 1 / len);
  const d = -dot(n, p1);
  return { n, d };
}

export function planeFromPointAndTwoDirs(p1: Vec3, dir1: Vec3, dir2: Vec3): Plane | null {
  const rawN = cross(dir1, dir2);
  const len = length(rawN);
  if (len < 1e-7) return null;
  const n = scale(rawN, 1 / len);
  const d = -dot(n, p1);
  return { n, d };
}

export function signedDistToPlane(plane: Plane, p: Vec3): number {
  return dot(plane.n, p) + plane.d;
}

/**
 * Intersect infinite line (A + t*(B - A)) with plane.
 * Returns parameter t, or null if line is parallel to plane.
 */
export function intersectLinePlane(a: Vec3, b: Vec3, plane: Plane): { t: number; point: Vec3 } | null {
  const dir = sub(b, a);
  const denom = dot(plane.n, dir);
  if (Math.abs(denom) < 1e-7) return null;
  const t = -(dot(plane.n, a) + plane.d) / denom;
  return { t, point: add(a, scale(dir, t)) };
}

/**
 * Intersect two coplanar infinite lines: L1 = A1 + t*(B1 - A1), L2 = A2 + s*(B2 - A2)
 * Assumes A1, B1, A2, B2 lie in the same plane (within tolerance).
 */
export function intersectCoplanarLines(
  a1: Vec3,
  b1: Vec3,
  a2: Vec3,
  b2: Vec3
): { t: number; s: number; point: Vec3 } | null {
  const d1 = sub(b1, a1);
  const d2 = sub(b2, a2);
  const c = cross(d1, d2);
  const denom = dot(c, c);
  if (denom < 1e-9) {
    // Parallel lines
    return null;
  }
  const diff = sub(a2, a1);
  const t = dot(cross(diff, d2), c) / denom;
  const s = dot(cross(diff, d1), c) / denom;
  const p1 = add(a1, scale(d1, t));
  const p2 = add(a2, scale(d2, s));
  if (dist(p1, p2) > 1e-3) {
    // Skew lines, not coplanar
    return null;
  }
  return { t, s, point: lerp(p1, p2, 0.5) };
}

/**
 * Check if point P lies on segment AB (within tolerance).
 */
export function pointOnSegment(p: Vec3, a: Vec3, b: Vec3, eps = 1e-4): boolean {
  const ab = dist(a, b);
  if (ab < 1e-8) return dist(p, a) < eps;
  const ap = dist(a, p);
  const pb = dist(p, b);
  return Math.abs(ap + pb - ab) < eps;
}

/**
 * Check if point P lies inside or on boundary of a convex 3D polygon `poly` (coplanar).
 */
export function pointInConvexPolygon3D(p: Vec3, poly: Vec3[], planeNormal: Vec3, eps = 1e-4): boolean {
  if (Math.abs(dot(sub(p, poly[0]), planeNormal)) > 1e-3) return false;
  let sign = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const edge = sub(b, a);
    const toP = sub(p, a);
    const c = dot(cross(edge, toP), planeNormal);
    if (Math.abs(c) > eps) {
      const s = c > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
  }
  return true;
}

/**
 * Format subscripted math labels nicely in Unicode/HTML text, e.g. A1 -> A₁
 */
export function formatLabel(label: string): string {
  return label
    .replace(/1/g, '₁')
    .replace(/2/g, '₂')
    .replace(/3/g, '₃');
}
