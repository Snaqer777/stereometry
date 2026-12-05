import {
  PolyhedronDef,
  PolyhedronEdge,
  PolyhedronFace,
  PolyhedronType,
  PolyhedronVertex,
  Vec3,
} from '../types/geometry';
import { centroid, cross, dot, normalize, sub, vec3 } from './vec3';

/**
 * Helper: ensure face vertex ordering has outward-pointing normal relative to polyhedron center.
 */
function buildPolyhedron(
  type: PolyhedronType,
  name: string,
  genitiveName: string,
  shortDesc: string,
  vertices: PolyhedronVertex[],
  rawFaces: { id: string; label: string; vertices: string[] }[],
  defaultCamera: PolyhedronDef['defaultCamera']
): PolyhedronDef {
  const vMap = new Map<string, Vec3>();
  vertices.forEach((v) => vMap.set(v.id, v.pos));

  const polyCenter = centroid(vertices.map((v) => v.pos));

  const faces: PolyhedronFace[] = rawFaces.map((f) => {
    const pts = f.vertices.map((id) => vMap.get(id)!);
    const faceCenter = centroid(pts);
    const n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0]));
    const outward = sub(faceCenter, polyCenter);
    const ordered = dot(n, outward) < 0 ? [...f.vertices].reverse() : [...f.vertices];
    return {
      id: f.id,
      label: f.label,
      vertices: ordered,
    };
  });

  // Extract unique edges from faces
  const edgeSet = new Map<string, PolyhedronEdge>();
  const vIndex = new Map<string, number>();
  vertices.forEach((v, idx) => vIndex.set(v.id, idx));

  for (const f of faces) {
    const m = f.vertices.length;
    for (let i = 0; i < m; i++) {
      const a = f.vertices[i];
      const b = f.vertices[(i + 1) % m];
      const ia = vIndex.get(a)!;
      const ib = vIndex.get(b)!;
      const [v1, v2] = ia < ib ? [a, b] : [b, a];
      const key = `${v1}-${v2}`;
      if (!edgeSet.has(key)) {
        edgeSet.set(key, { id: key, v1, v2 });
      }
    }
  }

  return {
    type,
    name,
    genitiveName,
    shortDesc,
    vertices,
    edges: Array.from(edgeSet.values()),
    faces,
    defaultCamera,
  };
}

export function getFaceNormal(poly: PolyhedronDef, face: PolyhedronFace): Vec3 {
  const vMap = new Map(poly.vertices.map((v) => [v.id, v.pos]));
  const p0 = vMap.get(face.vertices[0])!;
  const p1 = vMap.get(face.vertices[1])!;
  const p2 = vMap.get(face.vertices[2])!;
  return normalize(cross(sub(p1, p0), sub(p2, p0)));
}

export const POLYHEDRA: Record<PolyhedronType, PolyhedronDef> = {
  cube: buildPolyhedron(
    'cube',
    'Куб ABCDA₁B₁C₁D₁',
    'куба ABCDA₁B₁C₁D₁',
    'Правильный шестигранник: все 6 граней — равные квадраты, противоположные грани параллельны.',
    [
      { id: 'A', label: 'A', pos: vec3(-1, -1, 1) },
      { id: 'B', label: 'B', pos: vec3(1, -1, 1) },
      { id: 'C', label: 'C', pos: vec3(1, -1, -1) },
      { id: 'D', label: 'D', pos: vec3(-1, -1, -1) },
      { id: 'A1', label: 'A₁', pos: vec3(-1, 1, 1) },
      { id: 'B1', label: 'B₁', pos: vec3(1, 1, 1) },
      { id: 'C1', label: 'C₁', pos: vec3(1, 1, -1) },
      { id: 'D1', label: 'D₁', pos: vec3(-1, 1, -1) },
    ],
    [
      { id: 'ABCD', label: '(ABCD)', vertices: ['A', 'B', 'C', 'D'] },
      { id: 'A1B1C1D1', label: '(A₁B₁C₁D₁)', vertices: ['A1', 'B1', 'C1', 'D1'] },
      { id: 'ABB1A1', label: '(ABB₁A₁)', vertices: ['A', 'B', 'B1', 'A1'] },
      { id: 'BCC1B1', label: '(BCC₁B₁)', vertices: ['B', 'C', 'C1', 'B1'] },
      { id: 'CDD1C1', label: '(CDD₁C₁)', vertices: ['C', 'D', 'D1', 'C1'] },
      { id: 'DAA1D1', label: '(DAA₁D₁)', vertices: ['D', 'A', 'A1', 'D1'] },
    ],
    { azimuth: 0.52, elevation: 0.36 }
  ),

  parallelepiped: buildPolyhedron(
    'parallelepiped',
    'Параллелепипед ABCDA₁B₁C₁D₁',
    'параллелепипеда ABCDA₁B₁C₁D₁',
    'Прямоугольный параллелепипед: противоположные грани равны и попарно параллельны.',
    [
      { id: 'A', label: 'A', pos: vec3(-1.35, -0.95, 0.9) },
      { id: 'B', label: 'B', pos: vec3(1.35, -0.95, 0.9) },
      { id: 'C', label: 'C', pos: vec3(1.35, -0.95, -0.9) },
      { id: 'D', label: 'D', pos: vec3(-1.35, -0.95, -0.9) },
      { id: 'A1', label: 'A₁', pos: vec3(-1.35, 0.95, 0.9) },
      { id: 'B1', label: 'B₁', pos: vec3(1.35, 0.95, 0.9) },
      { id: 'C1', label: 'C₁', pos: vec3(1.35, 0.95, -0.9) },
      { id: 'D1', label: 'D₁', pos: vec3(-1.35, 0.95, -0.9) },
    ],
    [
      { id: 'ABCD', label: '(ABCD)', vertices: ['A', 'B', 'C', 'D'] },
      { id: 'A1B1C1D1', label: '(A₁B₁C₁D₁)', vertices: ['A1', 'B1', 'C1', 'D1'] },
      { id: 'ABB1A1', label: '(ABB₁A₁)', vertices: ['A', 'B', 'B1', 'A1'] },
      { id: 'BCC1B1', label: '(BCC₁B₁)', vertices: ['B', 'C', 'C1', 'B1'] },
      { id: 'CDD1C1', label: '(CDD₁C₁)', vertices: ['C', 'D', 'D1', 'C1'] },
      { id: 'DAA1D1', label: '(DAA₁D₁)', vertices: ['D', 'A', 'A1', 'D1'] },
    ],
    { azimuth: 0.48, elevation: 0.35 }
  ),

  tetrahedron: buildPolyhedron(
    'tetrahedron',
    'Тетраэдр DABC',
    'тетраэдра DABC',
    'Треугольная пирамида: основание ABC и боковые грани DAB, DBC, DAC — треугольники.',
    [
      // Classic textbook layout: B at bottom-middlefront, A at left, C at back-right -> only back edge AC is dashed!
      { id: 'A', label: 'A', pos: vec3(-1.25, -0.95, 0.35) },
      { id: 'B', label: 'B', pos: vec3(0.25, -0.95, 1.15) },
      { id: 'C', label: 'C', pos: vec3(1.15, -0.95, -0.85) },
      { id: 'D', label: 'D', pos: vec3(-0.05, 1.25, 0.15) },
    ],
    [
      { id: 'ABC', label: '(ABC)', vertices: ['A', 'B', 'C'] },
      { id: 'DAB', label: '(DAB)', vertices: ['D', 'A', 'B'] },
      { id: 'DBC', label: '(DBC)', vertices: ['D', 'B', 'C'] },
      { id: 'DAC', label: '(DAC)', vertices: ['D', 'A', 'C'] },
    ],
    { azimuth: 0.18, elevation: 0.28 }
  ),

  quad_pyramid: buildPolyhedron(
    'quad_pyramid',
    'Четырёхугольная пирамида SABCD',
    'четырёхугольной пирамиды SABCD',
    'Правильная четырёхугольная пирамида с основанием ABCD и вершиной S.',
    [
      { id: 'A', label: 'A', pos: vec3(-1.15, -1.0, 1.15) },
      { id: 'B', label: 'B', pos: vec3(1.15, -1.0, 1.15) },
      { id: 'C', label: 'C', pos: vec3(1.15, -1.0, -1.15) },
      { id: 'D', label: 'D', pos: vec3(-1.15, -1.0, -1.15) },
      { id: 'S', label: 'S', pos: vec3(0, 1.35, 0) },
    ],
    [
      { id: 'ABCD', label: '(ABCD)', vertices: ['A', 'B', 'C', 'D'] },
      { id: 'SAB', label: '(SAB)', vertices: ['S', 'A', 'B'] },
      { id: 'SBC', label: '(SBC)', vertices: ['S', 'B', 'C'] },
      { id: 'SCD', label: '(SCD)', vertices: ['S', 'C', 'D'] },
      { id: 'SDA', label: '(SDA)', vertices: ['S', 'D', 'A'] },
    ],
    { azimuth: 0.5, elevation: 0.32 }
  ),

  tri_prism: buildPolyhedron(
    'tri_prism',
    'Треугольная призма ABCA₁B₁C₁',
    'треугольной призмы ABCA₁B₁C₁',
    'Прямая треугольная призма: основания ABC и A₁B₁C₁ параллельны, боковые грани — прямоугольники.',
    [
      // Classic textbook layout: B in front-middle, A left, C right-back -> only back edge AC is dashed!
      { id: 'A', label: 'A', pos: vec3(-1.2, -1.05, 0.35) },
      { id: 'B', label: 'B', pos: vec3(0.22, -1.05, 1.08) },
      { id: 'C', label: 'C', pos: vec3(1.12, -1.05, -0.78) },
      { id: 'A1', label: 'A₁', pos: vec3(-1.2, 1.05, 0.35) },
      { id: 'B1', label: 'B₁', pos: vec3(0.22, 1.05, 1.08) },
      { id: 'C1', label: 'C₁', pos: vec3(1.12, 1.05, -0.78) },
    ],
    [
      { id: 'ABC', label: '(ABC)', vertices: ['A', 'B', 'C'] },
      { id: 'A1B1C1', label: '(A₁B₁C₁)', vertices: ['A1', 'B1', 'C1'] },
      { id: 'ABB1A1', label: '(ABB₁A₁)', vertices: ['A', 'B', 'B1', 'A1'] },
      { id: 'BCC1B1', label: '(BCC₁B₁)', vertices: ['B', 'C', 'C1', 'B1'] },
      { id: 'CAA1C1', label: '(CAA₁C₁)', vertices: ['C', 'A', 'A1', 'C1'] },
    ],
    { azimuth: 0.2, elevation: 0.34 }
  ),

  hex_prism: buildPolyhedron(
    'hex_prism',
    'Шестиугольная призма ABCDEFA₁…F₁',
    'правильной шестиугольной призмы ABCDEFA₁B₁C₁D₁E₁F₁',
    'Правильная шестиугольная призма: основания — правильные шестиугольники, противоположные боковые грани параллельны.',
    (() => {
      const r = 1.2;
      const yLow = -1.0;
      const yHigh = 1.0;
      const baseLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
      // Angle chosen so AB is toward the front-bottom
      const startAngle = (2 * Math.PI) / 3;
      const verts: PolyhedronVertex[] = [];
      baseLetters.forEach((letter, i) => {
        const angle = startAngle - (i * Math.PI) / 3;
        const x = r * Math.cos(angle);
        const z = r * Math.sin(angle);
        verts.push({ id: letter, label: letter, pos: vec3(x, yLow, z) });
      });
      baseLetters.forEach((letter, i) => {
        const angle = startAngle - (i * Math.PI) / 3;
        const x = r * Math.cos(angle);
        const z = r * Math.sin(angle);
        verts.push({ id: `${letter}1`, label: `${letter}₁`, pos: vec3(x, yHigh, z) });
      });
      return verts;
    })(),
    [
      { id: 'ABCDEF', label: '(ABCDEF)', vertices: ['A', 'B', 'C', 'D', 'E', 'F'] },
      {
        id: 'A1B1C1D1E1F1',
        label: '(A₁B₁C₁D₁E₁F₁)',
        vertices: ['A1', 'B1', 'C1', 'D1', 'E1', 'F1'],
      },
      { id: 'ABB1A1', label: '(ABB₁A₁)', vertices: ['A', 'B', 'B1', 'A1'] },
      { id: 'BCC1B1', label: '(BCC₁B₁)', vertices: ['B', 'C', 'C1', 'B1'] },
      { id: 'CDD1C1', label: '(CDD₁C₁)', vertices: ['C', 'D', 'D1', 'C1'] },
      { id: 'DEE1D1', label: '(DEE₁D₁)', vertices: ['D', 'E', 'E1', 'D1'] },
      { id: 'EFF1E1', label: '(EFF₁E₁)', vertices: ['E', 'F', 'F1', 'E1'] },
      { id: 'FAA1F1', label: '(FAA₁F₁)', vertices: ['F', 'A', 'A1', 'F1'] },
    ],
    { azimuth: 0.35, elevation: 0.38 }
  ),
};

export const POLYHEDRON_LIST: PolyhedronDef[] = [
  POLYHEDRA.cube,
  POLYHEDRA.tetrahedron,
  POLYHEDRA.quad_pyramid,
  POLYHEDRA.parallelepiped,
  POLYHEDRA.tri_prism,
  POLYHEDRA.hex_prism,
];

export type BaseOrientation = 'AB_front' | 'AD_front';

export function getOrientedPolyhedron(
  type: PolyhedronType,
  orientation: BaseOrientation = 'AB_front'
): PolyhedronDef {
  const base = POLYHEDRA[type];
  if (
    orientation !== 'AD_front' ||
    (type !== 'cube' && type !== 'parallelepiped' && type !== 'quad_pyramid')
  ) {
    return base;
  }

  // Remap positions of base ABCD (and A1B1C1D1 if present) so that:
  // Front-left = A, Front-right = D, Back-right = C, Back-left = B!
  // Notice: in base `POLYHEDRA`, Front-left = A, Front-right = B, Back-right = C, Back-left = D.
  // So swapping coordinates of B <-> D (and B1 <-> D1) makes front edge AD, back-left B, back-right C!
  const basePos = new Map(base.vertices.map((v) => [v.id, v.pos]));
  const swapMap: Record<string, string> = {
    B: 'D',
    D: 'B',
    B1: 'D1',
    D1: 'B1',
  };

  const swappedVertices: PolyhedronVertex[] = base.vertices.map((v) => ({
    ...v,
    pos: basePos.get(swapMap[v.id] || v.id)!,
  }));

  return buildPolyhedron(
    base.type,
    base.name,
    base.genitiveName,
    base.shortDesc,
    swappedVertices,
    base.faces.map((f) => ({ id: f.id, label: f.label, vertices: [...f.vertices] })),
    base.defaultCamera
  );
}

export function findEdgeByVertices(poly: PolyhedronDef, u: string, v: string): PolyhedronEdge | undefined {
  return poly.edges.find((e) => (e.v1 === u && e.v2 === v) || (e.v1 === v && e.v2 === u));
}
