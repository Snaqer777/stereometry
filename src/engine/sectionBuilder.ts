import {
  AuxiliaryLine,
  ConstructedPoint,
  ConstructionStep,
  GivenElement,
  PointSpec,
  PolyhedronDef,
  PolyhedronFace,
  SectionResult,
  SectionSegment,
  Vec3,
} from '../types/geometry';
import { getFaceNormal } from './polyhedra';
import {
  add,
  centroid,
  cross,
  dist,
  dot,
  formatLabel,
  intersectCoplanarLines,
  intersectLinePlane,
  lerp,
  length,
  normalize,
  Plane,
  planeFromPointAndTwoDirs,
  planeFromThreePoints,
  planeFromTwoPointsAndDir,
  pointInConvexPolygon3D,
  pointOnSegment,
  samePoint,
  scale,
  signedDistToPlane,
  sub,
} from './vec3';

const CANDIDATE_LABELS = ['E', 'K', 'P', 'T', 'H', 'L', 'Q', 'R', 'X', 'Y', 'Z', 'U', 'V', 'W', 'G', 'J'];

interface FaceMeta {
  face: PolyhedronFace;
  normal: Vec3;
  plane: Plane;
  vertices3D: Vec3[];
  edgeIds: string[];
}

function getPolygonTypeName(n: number): string {
  switch (n) {
    case 3:
      return 'треугольник';
    case 4:
      return 'четырёхугольник';
    case 5:
      return 'пятиугольник';
    case 6:
      return 'шестиугольник';
    case 7:
      return 'семиугольник';
    case 8:
      return 'восьмиугольник';
    default:
      return `${n}-угольник`;
  }
}

function describeRatio(ratio: number, v1Label: string, v2Label: string): string {
  if (Math.abs(ratio - 0.5) < 0.02) {
    return `середина ребра ${v1Label}${v2Label}`;
  }
  if (Math.abs(ratio - 1 / 3) < 0.02) {
    return `точка на ребре ${v1Label}${v2Label} (${v1Label} : ${v2Label} = 1 : 2)`;
  }
  if (Math.abs(ratio - 2 / 3) < 0.02) {
    return `точка на ребре ${v1Label}${v2Label} (${v1Label} : ${v2Label} = 2 : 1)`;
  }
  if (Math.abs(ratio - 0.25) < 0.02) {
    return `точка на ребре ${v1Label}${v2Label} (${v1Label} : ${v2Label} = 1 : 3)`;
  }
  if (Math.abs(ratio - 0.75) < 0.02) {
    return `точка на ребре ${v1Label}${v2Label} (${v1Label} : ${v2Label} = 3 : 1)`;
  }
  const pct = Math.round(ratio * 100);
  return `точка на ребре ${v1Label}${v2Label} (${pct}% от ${v1Label})`;
}

export function buildSection(poly: PolyhedronDef, elements: GivenElement[]): SectionResult {
  const vMap = new Map<string, Vec3>();
  const vLabelMap = new Map<string, string>();
  for (const v of poly.vertices) {
    vMap.set(v.id, v.pos);
    vLabelMap.set(v.id, v.label);
  }

  // Build metadata for each face
  const faceMetas: FaceMeta[] = poly.faces.map((face) => {
    const normal = getFaceNormal(poly, face);
    const p0 = vMap.get(face.vertices[0])!;
    const d = -dot(normal, p0);
    const vertices3D = face.vertices.map((vid) => vMap.get(vid)!);
    const edgeIds: string[] = [];
    for (let i = 0; i < face.vertices.length; i++) {
      const a = face.vertices[i];
      const b = face.vertices[(i + 1) % face.vertices.length];
      const edge = poly.edges.find((e) => (e.v1 === a && e.v2 === b) || (e.v1 === b && e.v2 === a));
      if (edge) edgeIds.push(edge.id);
    }
    return {
      face,
      normal,
      plane: { n: normal, d },
      vertices3D,
      edgeIds,
    };
  });

  const faceMetaById = new Map<string, FaceMeta>();
  faceMetas.forEach((fm) => faceMetaById.set(fm.face.id, fm));

  const usedLabels = new Set<string>(poly.vertices.map((v) => v.label));
  for (const el of elements) {
    if (el.kind === 'edge_point' || el.kind === 'vertex_point') {
      usedLabels.add(formatLabel(el.label));
      usedLabels.add(el.label);
    } else if (el.kind === 'given_line' || el.kind === 'parallel_line' || el.kind === 'perpendicular_line') {
      if (el.p1.kind === 'edge' && el.p1.label) usedLabels.add(formatLabel(el.p1.label));
      if (el.p2.kind === 'edge' && el.p2.label) usedLabels.add(formatLabel(el.p2.label));
    }
  }

  const nextPointLabel = (): string => {
    for (const c of CANDIDATE_LABELS) {
      if (!usedLabels.has(c)) {
        usedLabels.add(c);
        return c;
      }
    }
    let idx = 1;
    while (usedLabels.has(`P_${idx}`)) idx++;
    const lbl = `P${idx}`;
    usedLabels.add(lbl);
    return lbl;
  };

  // Helper: find which face planes contain a 3D point
  const getFacePlanesContaining = (pt: Vec3): string[] => {
    const res: string[] = [];
    for (const fm of faceMetas) {
      if (Math.abs(signedDistToPlane(fm.plane, pt)) < 1e-3) {
        res.push(fm.face.id);
      }
    }
    return res;
  };

  // Helper: is a point strictly on the surface of the polyhedron?
  const isPointOnPolyhedron = (pt: Vec3): boolean => {
    for (const fm of faceMetas) {
      if (pointInConvexPolygon3D(pt, fm.vertices3D, fm.normal, 1e-3)) {
        return true;
      }
    }
    return false;
  };

  // Helper: does point coincide with a polyhedron vertex?
  const findMatchingPolyVertex = (pt: Vec3) => {
    return poly.vertices.find((v) => samePoint(v.pos, pt, 1e-3));
  };

  // Helper: find edge if point lies strictly on a polyhedron edge segment
  const findEdgeContainingSegmentPoint = (pt: Vec3): string | undefined => {
    for (const e of poly.edges) {
      const a = vMap.get(e.v1)!;
      const b = vMap.get(e.v2)!;
      if (pointOnSegment(pt, a, b, 1e-3)) {
        return e.id;
      }
    }
    return undefined;
  };

  // 1. Convert GivenElements into initial points & direction vectors
  const knownPoints: ConstructedPoint[] = [];
  const initialGivenLines: AuxiliaryLine[] = [];
  const parallelDirs: {
    dir: Vec3;
    label: string;
    edgeId?: string;
    refP1?: Vec3;
    refP2?: Vec3;
    refP1Label?: string;
    refP2Label?: string;
  }[] = [];
  const perpNormals: { normal: Vec3; label: string }[] = [];
  const givenDescriptions: string[] = [];

  const evalSpecOnly = (spec: PointSpec): { pos: Vec3; label: string } | null => {
    if (spec.kind === 'vertex') {
      const v = poly.vertices.find((vx) => vx.id === spec.vertexId);
      if (!v) return null;
      return { pos: v.pos, label: v.label };
    } else {
      const p1 = vMap.get(spec.v1);
      const p2 = vMap.get(spec.v2);
      if (!p1 || !p2) return null;
      const pos = lerp(p1, p2, spec.ratio);
      const matchingV = findMatchingPolyVertex(pos);
      const lbl = matchingV ? matchingV.label : formatLabel(spec.label || 'P');
      return { pos, label: lbl };
    }
  };

  const resolvePointSpec = (spec: PointSpec, fallbackName: string): ConstructedPoint | null => {
    if (spec.kind === 'vertex') {
      const v = poly.vertices.find((vx) => vx.id === spec.vertexId);
      if (!v) return null;
      const existing = knownPoints.find((kp) => samePoint(kp.pos, v.pos));
      if (existing) return existing;
      const pt: ConstructedPoint = {
        id: `pt-${v.id}`,
        label: v.label,
        pos: v.pos,
        isGiven: true,
        isAuxiliary: false,
        onFaces: getFacePlanesContaining(v.pos),
        isStrictlyOnPolyhedron: true,
      };
      knownPoints.push(pt);
      return pt;
    } else {
      const p1 = vMap.get(spec.v1);
      const p2 = vMap.get(spec.v2);
      if (!p1 || !p2) return null;
      const pos = lerp(p1, p2, spec.ratio);
      const existing = knownPoints.find((kp) => samePoint(kp.pos, pos));
      if (existing) return existing;
      const matchingV = findMatchingPolyVertex(pos);
      const lbl = matchingV ? matchingV.label : formatLabel(spec.label || fallbackName);
      usedLabels.add(lbl);
      const edge = poly.edges.find(
        (e) => (e.v1 === spec.v1 && e.v2 === spec.v2) || (e.v1 === spec.v2 && e.v2 === spec.v1)
      );
      const pt: ConstructedPoint = {
        id: `pt-${lbl}-${knownPoints.length}`,
        label: lbl,
        pos,
        isGiven: true,
        isAuxiliary: false,
        onFaces: getFacePlanesContaining(pos),
        onEdge: edge?.id,
        isStrictlyOnPolyhedron: true,
      };
      knownPoints.push(pt);
      return pt;
    }
  };

  for (const el of elements) {
    if (el.kind === 'given_line') {
      const pt1 = resolvePointSpec(el.p1, 'M');
      const pt2 = resolvePointSpec(el.p2, 'N');
      if (pt1 && pt2 && !samePoint(pt1.pos, pt2.pos)) {
        const lineName = el.label ? formatLabel(el.label) : `${pt1.label}${pt2.label}`;
        initialGivenLines.push({
          id: `given-line-${pt1.label}-${pt2.label}`,
          from: pt1.pos,
          to: pt2.pos,
          fromLabel: pt1.label,
          toLabel: pt2.label,
          style: 'given_line',
        });
        givenDescriptions.push(`прямая ${lineName}`);
      }
      continue;
    }
    if (el.kind === 'vertex_point') {
      const v = poly.vertices.find((vx) => vx.id === el.vertexId);
      if (!v) continue;
      if (knownPoints.some((kp) => samePoint(kp.pos, v.pos))) continue;
      knownPoints.push({
        id: `pt-${v.id}`,
        label: v.label,
        pos: v.pos,
        isGiven: true,
        isAuxiliary: false,
        onFaces: getFacePlanesContaining(v.pos),
        isStrictlyOnPolyhedron: true,
      });
      givenDescriptions.push(`вершина ${v.label}`);
    } else if (el.kind === 'edge_point') {
      const p1 = vMap.get(el.v1);
      const p2 = vMap.get(el.v2);
      if (!p1 || !p2) continue;
      const pos = lerp(p1, p2, el.ratio);
      if (knownPoints.some((kp) => samePoint(kp.pos, pos))) continue;
      const matchingV = findMatchingPolyVertex(pos);
      const lbl = matchingV ? matchingV.label : formatLabel(el.label);
      knownPoints.push({
        id: `pt-${lbl}`,
        label: lbl,
        pos,
        isGiven: true,
        isAuxiliary: false,
        onFaces: getFacePlanesContaining(pos),
        onEdge: el.edgeId,
        isStrictlyOnPolyhedron: true,
      });
      const v1L = vLabelMap.get(el.v1) || el.v1;
      const v2L = vLabelMap.get(el.v2) || el.v2;
      if (matchingV) {
        givenDescriptions.push(`вершина ${matchingV.label}`);
      } else {
        givenDescriptions.push(`${lbl} — ${describeRatio(el.ratio, v1L, v2L)}`);
      }
    } else if (el.kind === 'face_point') {
      const fm = faceMetaById.get(el.faceId);
      if (!fm) continue;
      let pos = { x: 0, y: 0, z: 0 };
      let totalW = 0;
      for (const vid of fm.face.vertices) {
        const w = el.weights[vid] ?? 1;
        pos = add(pos, scale(vMap.get(vid)!, w));
        totalW += w;
      }
      if (totalW > 0) pos = scale(pos, 1 / totalW);
      if (knownPoints.some((kp) => samePoint(kp.pos, pos))) continue;
      const lbl = formatLabel(el.label);
      knownPoints.push({
        id: `pt-${lbl}`,
        label: lbl,
        pos,
        isGiven: true,
        isAuxiliary: false,
        onFaces: getFacePlanesContaining(pos),
        isStrictlyOnPolyhedron: true,
      });
      givenDescriptions.push(`точка ${lbl} внутри грани ${fm.face.label}`);
    } else if (el.kind === 'parallel_edge') {
      const p1 = vMap.get(el.v1);
      const p2 = vMap.get(el.v2);
      if (!p1 || !p2) continue;
      const dir = normalize(sub(p2, p1));
      const v1L = vLabelMap.get(el.v1) || el.v1;
      const v2L = vLabelMap.get(el.v2) || el.v2;
      parallelDirs.push({
        dir,
        label: `${v1L}${v2L}`,
        edgeId: el.edgeId,
        refP1: p1,
        refP2: p2,
        refP1Label: v1L,
        refP2Label: v2L,
      });
      initialGivenLines.push({
        id: `par-ref-line-${v1L}${v2L}-${initialGivenLines.length}`,
        from: p1,
        to: p2,
        fromLabel: v1L,
        toLabel: v2L,
        style: 'projection',
      });
      givenDescriptions.push(`секущая плоскость параллельна ребру ${v1L}${v2L}`);
    } else if (el.kind === 'parallel_line') {
      const r1 = evalSpecOnly(el.p1);
      const r2 = evalSpecOnly(el.p2);
      if (!r1 || !r2 || samePoint(r1.pos, r2.pos)) continue;
      const dir = normalize(sub(r2.pos, r1.pos));
      const lineLbl = el.label ? formatLabel(el.label) : `${r1.label}${r2.label}`;
      parallelDirs.push({
        dir,
        label: lineLbl,
        refP1: r1.pos,
        refP2: r2.pos,
        refP1Label: r1.label,
        refP2Label: r2.label,
      });
      initialGivenLines.push({
        id: `par-ref-line-${lineLbl}-${initialGivenLines.length}`,
        from: r1.pos,
        to: r2.pos,
        fromLabel: r1.label,
        toLabel: r2.label,
        style: 'projection',
      });
      givenDescriptions.push(`секущая плоскость параллельна прямой ${lineLbl}`);
    } else if (el.kind === 'perpendicular_line') {
      const r1 = evalSpecOnly(el.p1);
      const r2 = evalSpecOnly(el.p2);
      if (!r1 || !r2 || samePoint(r1.pos, r2.pos)) continue;
      const nVec = normalize(sub(r2.pos, r1.pos));
      const lineLbl = el.label ? formatLabel(el.label) : `${r1.label}${r2.label}`;
      perpNormals.push({ normal: nVec, label: lineLbl });
      // Also push two orthogonal basis vectors of the plane perpendicular to nVec into parallelDirs
      // so RULE 1B automatically draws perpendicular lines in faces!
      const fallbackAxis = Math.abs(nVec.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      const u1 = normalize(cross(nVec, fallbackAxis));
      const u2 = normalize(cross(nVec, u1));
      parallelDirs.push(
        { dir: u1, label: `⊥ ${lineLbl}` },
        { dir: u2, label: `⊥ ${lineLbl}` }
      );
      initialGivenLines.push({
        id: `perp-ref-line-${lineLbl}-${initialGivenLines.length}`,
        from: r1.pos,
        to: r2.pos,
        fromLabel: r1.label,
        toLabel: r2.label,
        style: 'projection',
      });
      givenDescriptions.push(`секущая плоскость перпендикулярна прямой ${lineLbl}`);
    }
  }

  const givenDescription = givenDescriptions.join('; ');

  // 2. Determine the analytical section plane (handling non-collinear triples, parallel lines, and perpendicular lines!)
  let sectionPlane: Plane | null = null;
  if (perpNormals.length >= 1 && knownPoints.length >= 1) {
    const n = perpNormals[0].normal;
    sectionPlane = { n, d: -dot(n, knownPoints[0].pos) };
  } else if (knownPoints.length >= 3) {
    // Search all triples in case 4 points are given (e.g. 2 parallel lines = 4 points) and 3 might be checked
    for (let i = 0; i < knownPoints.length && !sectionPlane; i++) {
      for (let j = i + 1; j < knownPoints.length && !sectionPlane; j++) {
        for (let k = j + 1; k < knownPoints.length && !sectionPlane; k++) {
          sectionPlane = planeFromThreePoints(knownPoints[i].pos, knownPoints[j].pos, knownPoints[k].pos);
        }
      }
    }
  }
  if (!sectionPlane && knownPoints.length >= 2 && parallelDirs.length >= 1) {
    sectionPlane = planeFromTwoPointsAndDir(knownPoints[0].pos, knownPoints[1].pos, parallelDirs[0].dir);
  }
  if (!sectionPlane && knownPoints.length >= 1 && parallelDirs.length >= 2) {
    sectionPlane = planeFromPointAndTwoDirs(knownPoints[0].pos, parallelDirs[0].dir, parallelDirs[1].dir);
  }

  if (!sectionPlane) {
    const neededMsg =
      knownPoints.length + parallelDirs.length < 3
        ? `Для однозначного задания секущей плоскости выберите 3 точки (сейчас задано: ${
            knownPoints.length + parallelDirs.length
          }).`
        : 'Заданные точки лежат на одной прямой (коллинеарны) — через них проходит бесконечно много плоскостей. Сдвиньте одну из точек.';
    return {
      success: false,
      error: neededMsg,
      polyhedron: poly,
      givenDescription,
      allPoints: knownPoints,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: initialGivenLines,
      steps: [],
      polygonTypeName: '',
    };
  }

  // Verify that no extra given points violate the plane (in case user gave 4 points)
  for (let i = 3; i < knownPoints.length; i++) {
    if (Math.abs(signedDistToPlane(sectionPlane, knownPoints[i].pos)) > 1e-2) {
      return {
        success: false,
        error: `Точка ${knownPoints[i].label} не лежит в плоскости, заданной первыми тремя точками.`,
        polyhedron: poly,
        givenDescription,
        allPoints: knownPoints,
        sectionPolygon: [],
        sectionSegments: [],
        auxLines: [],
        steps: [],
        polygonTypeName: '',
      };
    }
  }

  // Check if section plane coincides with one of the faces of the polyhedron
  for (const fm of faceMetas) {
    const parallel = Math.abs(Math.abs(dot(fm.normal, sectionPlane.n)) - 1) < 1e-4;
    if (parallel && Math.abs(signedDistToPlane(sectionPlane, fm.vertices3D[0])) < 1e-3) {
      return {
        success: false,
        error: `Все выбранные точки лежат в плоскости одной грани ${fm.face.label}. Выберите хотя бы одну точку вне грани ${fm.face.label}, чтобы получить секущую плоскость.`,
        polyhedron: poly,
        givenDescription,
        allPoints: knownPoints,
        sectionPolygon: [],
        sectionSegments: [],
        auxLines: [],
        steps: [],
        polygonTypeName: '',
      };
    }
  }

  // Compute exact analytical intersection polygon with the polyhedron to validate & guide
  const exactFaceSegments = new Map<string, { p1: Vec3; p2: Vec3 }>();
  for (const fm of faceMetas) {
    const ptsOnFaceBoundary: Vec3[] = [];
    const m = fm.vertices3D.length;
    for (let i = 0; i < m; i++) {
      const a = fm.vertices3D[i];
      const b = fm.vertices3D[(i + 1) % m];
      const da = signedDistToPlane(sectionPlane, a);
      const db = signedDistToPlane(sectionPlane, b);
      if (Math.abs(da) < 1e-4) {
        if (!ptsOnFaceBoundary.some((p) => samePoint(p, a))) ptsOnFaceBoundary.push(a);
      }
      if (da * db < -1e-8) {
        const t = da / (da - db);
        const inter = lerp(a, b, t);
        if (!ptsOnFaceBoundary.some((p) => samePoint(p, inter))) ptsOnFaceBoundary.push(inter);
      }
    }
    if (ptsOnFaceBoundary.length === 2 && dist(ptsOnFaceBoundary[0], ptsOnFaceBoundary[1]) > 1e-3) {
      exactFaceSegments.set(fm.face.id, { p1: ptsOnFaceBoundary[0], p2: ptsOnFaceBoundary[1] });
    }
  }

  if (exactFaceSegments.size < 3) {
    return {
      success: false,
      error:
        'Плоскость касается многогранника только в точке или по ребру и не образует многоугольного сечения.',
      polyhedron: poly,
      givenDescription,
      allPoints: knownPoints,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  // ============================================================================
  // 3. STEP-BY-STEP SCHOOL CONSTRUCTION SIMULATOR
  // ============================================================================
  const steps: ConstructionStep[] = [];
  const allPoints: ConstructedPoint[] = [...knownPoints];
  const sectionSegments: SectionSegment[] = [];
  const auxLines: AuxiliaryLine[] = [];
  const completedFaces = new Set<string>();
  const stepSegmentsEqual = (a: { p1: Vec3; p2: Vec3 }, b: { p1: Vec3; p2: Vec3 }): boolean => {
    return (
      (samePoint(a.p1, b.p1, 1e-3) && samePoint(a.p2, b.p2, 1e-3)) ||
      (samePoint(a.p1, b.p2, 1e-3) && samePoint(a.p2, b.p1, 1e-3))
    );
  };
  // Mark any co-edge duplicate faces whenever a segment is added so we never emit duplicate steps!
  const markEquivalentFacesCompleted = (seg: SectionSegment) => {
    for (const [fId, ex] of exactFaceSegments.entries()) {
      if (stepSegmentsEqual(seg, ex)) {
        completedFaces.add(fId);
      }
    }
  };

  // Step 1: Initial condition
  const hasExplicitLine = elements.some((e) => e.kind === 'given_line');
  steps.push({
    stepNumber: 1,
    title: hasExplicitLine ? 'Задание плоскости прямой и точкой' : 'Исходные данные задачи',
    ruleBadge: hasExplicitLine ? 'Аксиома (прямая и точка)' : 'Дано',
    explanation: hasExplicitLine
      ? `По следствию из аксиом стереометрии через прямую и не лежащую на ней точку проходит единственная плоскость. Отметим на чертеже ${poly.genitiveName} заданные элементы секущей плоскости α: ${givenDescription}.`
      : `Отметим на чертеже ${poly.genitiveName} заданные элементы секущей плоскости α: ${givenDescription}.`,
    addedPoints: [...knownPoints],
    addedAuxLines: [...initialGivenLines],
    addedSectionSegments: [],
  });
  auxLines.push(...initialGivenLines);

  // Helper to get or register a point in `allPoints`
  const getOrAddPoint = (
    pos: Vec3,
    isAuxiliary: boolean,
    preferredEdgeId?: string
  ): { point: ConstructedPoint; isNew: boolean } => {
    const existing = allPoints.find((p) => samePoint(p.pos, pos, 1e-3));
    if (existing) {
      return { point: existing, isNew: false };
    }
    const polyV = findMatchingPolyVertex(pos);
    const label = polyV ? polyV.label : nextPointLabel();
    const strictlyOn = isPointOnPolyhedron(pos);
    const pt: ConstructedPoint = {
      id: `pt-${label}-${allPoints.length}`,
      label,
      pos,
      isGiven: false,
      isAuxiliary, // True for both external trace points AND internal auxiliary points (like E = MN ∩ B₁D₁)!
      onFaces: getFacePlanesContaining(pos),
      onEdge: preferredEdgeId ?? findEdgeContainingSegmentPoint(pos),
      isStrictlyOnPolyhedron: strictlyOn,
    };
    allPoints.push(pt);
    return { point: pt, isNew: true };
  };

  // Helper: Given a line (L1, L2) lying in face `fm` (and in section plane),
  // intersect it with the polygon boundary of `fm` to obtain the section segment on `fm`!
  const clipLineToFace = (
    fm: FaceMeta,
    lineA: Vec3,
    lineB: Vec3
  ): { p1: ConstructedPoint; p2: ConstructedPoint; newlyCreated: ConstructedPoint[] } | null => {
    const hits: { pos: Vec3; edgeId: string }[] = [];
    const m = fm.face.vertices.length;
    for (let i = 0; i < m; i++) {
      const va = fm.face.vertices[i];
      const vb = fm.face.vertices[(i + 1) % m];
      const a = vMap.get(va)!;
      const b = vMap.get(vb)!;
      const edge = poly.edges.find((e) => (e.v1 === va && e.v2 === vb) || (e.v1 === vb && e.v2 === va))!;

      // Check if endpoints a or b lie on the line
      const lineDir = normalize(sub(lineB, lineA));
      const distA = length(cross(sub(a, lineA), lineDir));
      if (distA < 1e-3) {
        if (!hits.some((h) => samePoint(h.pos, a))) {
          hits.push({ pos: a, edgeId: edge.id });
        }
      }
      const inter = intersectCoplanarLines(lineA, lineB, a, b);
      if (inter && inter.s >= -1e-4 && inter.s <= 1 + 1e-4) {
        if (!hits.some((h) => samePoint(h.pos, inter.point))) {
          hits.push({ pos: inter.point, edgeId: edge.id });
        }
      }
    }
    if (hits.length < 2) return null;
    if (dist(hits[0].pos, hits[1].pos) < 1e-3) return null;

    const newlyCreated: ConstructedPoint[] = [];
    const r1 = getOrAddPoint(hits[0].pos, false, hits[0].edgeId);
    if (r1.isNew) newlyCreated.push(r1.point);
    const r2 = getOrAddPoint(hits[1].pos, false, hits[1].edgeId);
    if (r2.isNew) newlyCreated.push(r2.point);
    return { p1: r1.point, p2: r2.point, newlyCreated };
  };

  // Pre-check: if a polyhedron vertex happens to lie on the section plane AND is already known, great.
  // Iterative solver loop
  let safetyCounter = 0;
  while (completedFaces.size < exactFaceSegments.size && safetyCounter < 25) {
    safetyCounter++;
    let progressMade = false;

    // -------------------------------------------------------------------------
    // RULE 1: Two known points lie in the same face plane (and at least one is on the face, or they define the trace in that face)
    // Prefer pairs where BOTH points are strictly on the polyhedron (pure in-face connection) first!
    // -------------------------------------------------------------------------
    for (const allowAux of [false, true]) {
      for (const fm of faceMetas) {
        if (completedFaces.has(fm.face.id)) continue;
        if (!exactFaceSegments.has(fm.face.id)) continue;

        const ptsInFacePlane = allPoints.filter(
          (p) => p.onFaces.includes(fm.face.id) && (allowAux || !p.isAuxiliary)
        );

        if (ptsInFacePlane.length >= 2) {
          // Pick two distinct points with widest separation
          let bestPair: [ConstructedPoint, ConstructedPoint] | null = null;
          let maxD = 0;
          for (let i = 0; i < ptsInFacePlane.length; i++) {
            for (let j = i + 1; j < ptsInFacePlane.length; j++) {
              const d = dist(ptsInFacePlane[i].pos, ptsInFacePlane[j].pos);
              if (d > 1e-3 && d > maxD) {
                maxD = d;
                bestPair = [ptsInFacePlane[i], ptsInFacePlane[j]];
              }
            }
          }

          if (bestPair) {
            const [kp1, kp2] = bestPair;
            const clipped = clipLineToFace(fm, kp1.pos, kp2.pos);
            if (clipped) {
              const { p1, p2, newlyCreated } = clipped;
              const seg: SectionSegment = {
                id: `seg-${fm.face.id}`,
                p1Label: p1.label,
                p2Label: p2.label,
                p1: p1.pos,
                p2: p2.pos,
                faceId: fm.face.id,
              };
              sectionSegments.push(seg);
              completedFaces.add(fm.face.id);
              markEquivalentFacesCompleted(seg);

              const stepAuxLines: AuxiliaryLine[] = [];
              // Check if kp1 or kp2 was outside the segment p1-p2 (e.g., an external trace point or interior face point)
              for (const kp of [kp1, kp2]) {
                if (!pointOnSegment(kp.pos, p1.pos, p2.pos, 1e-3)) {
                  // Draw auxiliary line connecting kp to the farthest segment endpoint
                  const farEnd = dist(kp.pos, p1.pos) > dist(kp.pos, p2.pos) ? p1 : p2;
                  const aux: AuxiliaryLine = {
                    id: `aux-conn-${kp.label}-${farEnd.label}-${steps.length}`,
                    from: kp.pos,
                    to: farEnd.pos,
                    fromLabel: kp.label,
                    toLabel: farEnd.label,
                    faceId: fm.face.id,
                    style: 'trace',
                  };
                  auxLines.push(aux);
                  stepAuxLines.push(aux);
                }
              }

              let explanation = '';
              if (!kp1.isAuxiliary && !kp2.isAuxiliary && newlyCreated.length === 0) {
                explanation = `Точки ${kp1.label} и ${kp2.label} лежат в одной грани ${fm.face.label}. По аксиоме стереометрии проведём через них прямую и получим отрезок сечения ${p1.label}${p2.label}.`;
              } else if (!kp1.isAuxiliary && !kp2.isAuxiliary && newlyCreated.length > 0) {
                const newNames = newlyCreated.map((pt) => {
                  const eInfo = pt.onEdge ? `ребро ${formatLabel(pt.onEdge.replace('-', ''))}` : `границу грани`;
                  return `${pt.label} (пересечение с ${eInfo.replace('ребро ', 'ребром ')})`;
                });
                explanation = `Точки ${kp1.label} и ${kp2.label} принадлежат плоскости грани ${fm.face.label}. Проведём прямую ${kp1.label}${kp2.label} до пересечения со сторонами грани — получим ${
                  newlyCreated.length === 1 ? 'точку' : 'точки'
                } ${newNames.join(' и ')} и отрезок сечения ${p1.label}${p2.label}.`;
              } else {
                const auxPt = kp1.isAuxiliary ? kp1 : kp2;
                const otherPt = kp1.isAuxiliary ? kp2 : kp1;
                const newDesc =
                  newlyCreated.length > 0
                    ? ` Прямая ${auxPt.label}${otherPt.label} пересекает ребро грани в точке ${newlyCreated
                        .map((n) => n.label)
                        .join(', ')}.`
                    : '';
                explanation = `Вспомогательная точка ${auxPt.label} и точка ${otherPt.label} обе лежат в плоскости грани ${fm.face.label}. Соединим ${auxPt.label} и ${otherPt.label} прямой.${newDesc} Отрезок ${p1.label}${p2.label} внутри грани — сторона искомого сечения.`;
              }

              steps.push({
                stepNumber: steps.length + 1,
                title: `Построение отрезка ${p1.label}${p2.label} в грани ${fm.face.label}`,
                ruleBadge: kp1.isAuxiliary || kp2.isAuxiliary ? 'След в грани' : 'Соединение точек в одной грани',
                explanation,
                addedPoints: newlyCreated,
                addedAuxLines: stepAuxLines,
                addedSectionSegments: [seg],
                highlightFaces: [fm.face.id],
              });

              progressMade = true;
              break;
            }
          }
        }
      }
      if (progressMade) break;
    }
    if (progressMade) continue;

    // -------------------------------------------------------------------------
    // RULE 1B: Given direction parallel to an edge in a face where 1 point is known
    // -------------------------------------------------------------------------
    if (parallelDirs.length > 0) {
      for (const fm of faceMetas) {
        if (completedFaces.has(fm.face.id)) continue;
        if (!exactFaceSegments.has(fm.face.id)) continue;

        const ptsInFace = allPoints.filter((p) => p.onFaces.includes(fm.face.id) && !p.isAuxiliary);
        if (ptsInFace.length >= 1) {
          const matchingDir = parallelDirs.find((pd) => Math.abs(dot(pd.dir, fm.normal)) < 1e-4);
          if (matchingDir) {
            const basePt = ptsInFace[0];
            const secondPos = add(basePt.pos, matchingDir.dir);
            const clipped = clipLineToFace(fm, basePt.pos, secondPos);
            if (clipped) {
              const { p1, p2, newlyCreated } = clipped;
              const seg: SectionSegment = {
                id: `seg-${fm.face.id}`,
                p1Label: p1.label,
                p2Label: p2.label,
                p1: p1.pos,
                p2: p2.pos,
                faceId: fm.face.id,
              };
              sectionSegments.push(seg);
              completedFaces.add(fm.face.id);
              markEquivalentFacesCompleted(seg);

              steps.push({
                stepNumber: steps.length + 1,
                title: `Проведение прямой параллельно ${matchingDir.label} в грани ${fm.face.label}`,
                ruleBadge: 'Параллельность прямой и плоскости',
                explanation: `Так как секущая плоскость α параллельна прямой ${matchingDir.label}, параллельной плоскости грани ${fm.face.label}, проведём в грани ${fm.face.label} через точку ${basePt.label} прямую, параллельную ${matchingDir.label}. Получим отрезок сечения ${p1.label}${p2.label}.`,
                addedPoints: newlyCreated,
                addedAuxLines: [],
                addedSectionSegments: [seg],
                highlightFaces: [fm.face.id],
              });
              progressMade = true;
              break;
            }
          }
        }
      }

      // RULE 1C: Auxiliary plane through given parallel line (e.g. space diagonal BD1) and a known section line!
      // Searches ALL pairs of known points (not just the first two) and prioritizes intersection points O inside/near the polyhedron!
      if (!progressMade && allPoints.length >= 2) {
        interface AuxParCandidate {
          oPos: Vec3;
          hitPos: Vec3;
          edgeId: string;
          v3Label: string;
          aPt: ConstructedPoint;
          bPt: ConstructedPoint;
          pd: (typeof parallelDirs)[number];
          score: number; // smaller = cleaner textbook construction (prefer O inside polyhedron!)
        }
        const candidates: AuxParCandidate[] = [];
        const pCenter = centroid(poly.vertices.map((v) => v.pos));

        for (const pd of parallelDirs) {
          if (!pd.refP1 || !pd.refP2) continue;
          const candidateThirdVerts = poly.vertices.filter(
            (v) => !samePoint(v.pos, pd.refP1!) && !samePoint(v.pos, pd.refP2!)
          );
          for (const v3 of candidateThirdVerts) {
            const auxPl = planeFromThreePoints(pd.refP1, pd.refP2, v3.pos);
            if (!auxPl) continue;

            for (let i = 0; i < allPoints.length; i++) {
              for (let j = i + 1; j < allPoints.length; j++) {
                const aPt = allPoints[i];
                const bPt = allPoints[j];
                if (dist(aPt.pos, bPt.pos) < 1e-3) continue;

                const ab = sub(bPt.pos, aPt.pos);
                const denom = dot(auxPl.n, ab);
                if (Math.abs(denom) < 1e-4) continue;
                const tHit = -(dot(auxPl.n, aPt.pos) + auxPl.d) / denom;
                const oPos = add(aPt.pos, scale(ab, tHit));
                if (dist(oPos, pCenter) > 6.5) continue;

                for (const edge of poly.edges) {
                  const e1 = vMap.get(edge.v1)!;
                  const e2 = vMap.get(edge.v2)!;
                  if (
                    Math.abs(signedDistToPlane(auxPl, e1)) > 1e-3 ||
                    Math.abs(signedDistToPlane(auxPl, e2)) > 1e-3
                  ) {
                    continue;
                  }
                  const inter = intersectCoplanarLines(oPos, add(oPos, pd.dir), e1, e2);
                  if (!inter || inter.s < -1e-3 || inter.s > 1 + 1e-3) continue;
                  if (allPoints.some((kp) => samePoint(kp.pos, inter.point, 1e-3))) continue;

                  const insideBonus = tHit >= -0.05 && tHit <= 1.05 ? 0 : 10;
                  candidates.push({
                    oPos,
                    hitPos: inter.point,
                    edgeId: edge.id,
                    v3Label: v3.label,
                    aPt,
                    bPt,
                    pd,
                    score: insideBonus + dist(oPos, pCenter),
                  });
                }
              }
            }
          }
        }

        if (candidates.length > 0) {
          candidates.sort((a, b) => a.score - b.score);
          const best = candidates[0];
          const { point: oPt } = getOrAddPoint(best.oPos, true);
          const { point: newEdgePt } = getOrAddPoint(best.hitPos, false, best.edgeId);
          const stepAux: AuxiliaryLine[] = [];

          // Draw diagonal/trace of auxiliary plane in the face containing (aPt, bPt) if applicable!
          const sharedFaceId = best.aPt.onFaces.find((fid) => best.bPt.onFaces.includes(fid));
          if (sharedFaceId && best.pd.refP1 && best.pd.refP2) {
            const fmShared = faceMetaById.get(sharedFaceId);
            if (fmShared) {
              // Find two vertices of fmShared that lie in auxPl (e.g. B1 and D1 in top face!)
              const auxPl = planeFromThreePoints(
                best.pd.refP1,
                best.pd.refP2,
                poly.vertices.find((v) => v.label === best.v3Label)!.pos
              );
              if (auxPl) {
                const faceVertsInAux = fmShared.face.vertices.filter(
                  (vid) => Math.abs(signedDistToPlane(auxPl, vMap.get(vid)!)) < 1e-3
                );
                if (faceVertsInAux.length >= 2) {
                  const fv1 = vMap.get(faceVertsInAux[0])!;
                  const fv2 = vMap.get(faceVertsInAux[1])!;
                  const diagAux: AuxiliaryLine = {
                    id: `aux-par-diag-${steps.length}`,
                    from: fv1,
                    to: fv2,
                    fromLabel: vLabelMap.get(faceVertsInAux[0]),
                    toLabel: vLabelMap.get(faceVertsInAux[1]),
                    style: 'trace',
                  };
                  auxLines.push(diagAux);
                  stepAux.push(diagAux);
                }
              }
            }
          }

          if (!pointOnSegment(oPt.pos, best.aPt.pos, best.bPt.pos, 1e-3)) {
            const nearEnd =
              dist(best.aPt.pos, oPt.pos) < dist(best.bPt.pos, oPt.pos) ? best.aPt : best.bPt;
            const a1: AuxiliaryLine = {
              id: `aux-par-1-${steps.length}`,
              from: nearEnd.pos,
              to: oPt.pos,
              fromLabel: nearEnd.label,
              toLabel: oPt.label,
              style: 'extension',
            };
            auxLines.push(a1);
            stepAux.push(a1);
          }

          const a2: AuxiliaryLine = {
            id: `aux-par-2-${steps.length}`,
            from: oPt.pos,
            to: newEdgePt.pos,
            fromLabel: oPt.label,
            toLabel: newEdgePt.label,
            style: 'projection',
          };
          auxLines.push(a2);
          stepAux.push(a2);

          const edgeObj = poly.edges.find((e) => e.id === best.edgeId)!;
          const eV1L = vLabelMap.get(edgeObj.v1) || edgeObj.v1;
          const eV2L = vLabelMap.get(edgeObj.v2) || edgeObj.v2;
          const auxPlaneName = `(${best.pd.refP1Label || ''}${best.pd.refP2Label || ''}${best.v3Label})`;

          steps.push({
            stepNumber: steps.length + 1,
            title: `Построение точки ${newEdgePt.label} через вспомогательную плоскость параллельно ${best.pd.label}`,
            ruleBadge: 'Параллельность прямой и плоскости',
            explanation: `Рассмотрим вспомогательную плоскость ${auxPlaneName}, содержащую данную прямую ${best.pd.label} и ребро ${eV1L}${eV2L}. Прямая ${best.aPt.label}${best.bPt.label} пересекает эту плоскость в точке ${oPt.label}. Так как секущая плоскость α параллельна прямой ${best.pd.label}, прямая пересечения плоскостей α и ${auxPlaneName} проходит через точку ${oPt.label} параллельно ${best.pd.label} и пересекает ребро ${eV1L}${eV2L} в точке ${newEdgePt.label}.`,
            addedPoints: oPt.id === newEdgePt.id ? [newEdgePt] : [oPt, newEdgePt],
            addedAuxLines: stepAux,
            addedSectionSegments: [],
          });
          progressMade = true;
        }
      }
    }
    if (progressMade) continue;

    // -------------------------------------------------------------------------
    // RULE 2: Parallel faces theorem!
    // If face F2 is parallel to an already completed face F1 (which has segment S1),
    // and F2 contains at least one known point P, draw through P a line parallel to S1!
    // (In 10th grade stereometry for cubes, prisms, parallelepipeds, students love & expect this rule!)
    // -------------------------------------------------------------------------
    for (const fm2 of faceMetas) {
      if (completedFaces.has(fm2.face.id)) continue;
      if (!exactFaceSegments.has(fm2.face.id)) continue;

      const ptsInFm2 = allPoints.filter((p) => p.onFaces.includes(fm2.face.id) && !p.isAuxiliary);
      if (ptsInFm2.length === 0) continue;

      // Find a completed face fm1 parallel to fm2
      const parallelCompletedSeg = sectionSegments.find((seg) => {
        const fm1 = faceMetaById.get(seg.faceId)!;
        if (fm1.face.id === fm2.face.id) return false;
        return Math.abs(Math.abs(dot(fm1.normal, fm2.normal)) - 1) < 1e-4;
      });

      if (parallelCompletedSeg) {
        const fm1 = faceMetaById.get(parallelCompletedSeg.faceId)!;
        const basePt = ptsInFm2[0];
        const dir = sub(parallelCompletedSeg.p2, parallelCompletedSeg.p1);
        const clipped = clipLineToFace(fm2, basePt.pos, add(basePt.pos, dir));
        if (clipped) {
          const { p1, p2, newlyCreated } = clipped;
          const seg: SectionSegment = {
            id: `seg-${fm2.face.id}`,
            p1Label: p1.label,
            p2Label: p2.label,
            p1: p1.pos,
            p2: p2.pos,
            faceId: fm2.face.id,
          };
          sectionSegments.push(seg);
          completedFaces.add(fm2.face.id);
          markEquivalentFacesCompleted(seg);

          const newPtsText =
            newlyCreated.length > 0
              ? ` На пересечении с рёбрами грани отметим ${
                  newlyCreated.length === 1 ? 'точку' : 'точки'
                } ${newlyCreated.map((pt) => pt.label).join(' и ')}.`
              : '';

          steps.push({
            stepNumber: steps.length + 1,
            title: `Параллельный перенос в грань ${fm2.face.label}`,
            ruleBadge: 'Свойство параллельных плоскостей',
            explanation: `Грани ${fm1.face.label} и ${fm2.face.label} параллельны. По теореме о пересечении двух параллельных плоскостей третьей, линии их пересечения параллельны. Через точку ${basePt.label} в грани ${fm2.face.label} проведём прямую, параллельную ${parallelCompletedSeg.p1Label}${parallelCompletedSeg.p2Label}, и получим отрезок сечения ${p1.label}${p2.label}.${newPtsText}`,
            addedPoints: newlyCreated,
            addedAuxLines: [],
            addedSectionSegments: [seg],
            highlightFaces: [fm1.face.id, fm2.face.id],
          });
          progressMade = true;
          break;
        }
      }
    }
    if (progressMade) continue;

    // -------------------------------------------------------------------------
    // RULE 3: Method of Traces (Метод следов — продление прямой до пересечения с продолжением ребра)
    // Look for an already known line in some face F1 (either a completed segment or 2 known points in F1),
    // and extend an edge of F1 (which is shared with another face F2 that already has >=1 known point, or any uncompleted face F2)
    // to create an external auxiliary trace point E!
    // Prefer traces that are NOT insanely far away (distance <= 4.5 * size of polyhedron) and immediately unlock a face!
    // -------------------------------------------------------------------------
    interface TraceCandidate {
      pos: Vec3;
      distFromCenter: number;
      sourceFace: FaceMeta;
      targetFace: FaceMeta;
      lineP1: ConstructedPoint;
      lineP2: ConstructedPoint;
      edgeV1: string;
      edgeV2: string;
      edgeId: string;
      unlocksImmediately: boolean;
    }

    const polyCenter = centroid(poly.vertices.map((v) => v.pos));
    const traceCandidates: TraceCandidate[] = [];

    for (const fm1 of faceMetas) {
      // Do we have 2 known points in fm1?
      const ptsInFm1 = allPoints.filter((p) => p.onFaces.includes(fm1.face.id));
      if (ptsInFm1.length < 2) continue;

      // Prefer non-auxiliary points in fm1 for naming the line
      const nonAux = ptsInFm1.filter((p) => !p.isAuxiliary);
      const pairSource = nonAux.length >= 2 ? nonAux : ptsInFm1;
      const lp1 = pairSource[0];
      const lp2 = pairSource.find((p) => dist(p.pos, lp1.pos) > 1e-3);
      if (!lp2) continue;

      // Check every edge of fm1
      for (const eId of fm1.edgeIds) {
        const edge = poly.edges.find((e) => e.id === eId)!;
        const ev1 = vMap.get(edge.v1)!;
        const ev2 = vMap.get(edge.v2)!;

        // Find the adjacent face fm2 sharing this edge
        const fm2 = faceMetas.find((f) => f.face.id !== fm1.face.id && f.edgeIds.includes(eId));
        if (!fm2) continue;
        if (completedFaces.has(fm2.face.id)) continue;

        const inter = intersectCoplanarLines(lp1.pos, lp2.pos, ev1, ev2);
        if (!inter) continue;

        // Check if this intersection point is already known
        if (allPoints.some((p) => samePoint(p.pos, inter.point, 1e-3))) continue;

        const dCenter = dist(inter.point, polyCenter);
        if (dCenter > 7.5) continue; // Avoid near-parallel explosions far off screen

        const ptsInFm2 = allPoints.filter(
          (p) => p.onFaces.includes(fm2.face.id) && !samePoint(p.pos, inter.point, 1e-3)
        );

        traceCandidates.push({
          pos: inter.point,
          distFromCenter: dCenter,
          sourceFace: fm1,
          targetFace: fm2,
          lineP1: lp1,
          lineP2: lp2,
          edgeV1: edge.v1,
          edgeV2: edge.v2,
          edgeId: edge.id,
          unlocksImmediately: ptsInFm2.length >= 1 && exactFaceSegments.has(fm2.face.id),
        });
      }
    }

    if (traceCandidates.length > 0) {
      traceCandidates.sort((a, b) => {
        if (a.unlocksImmediately !== b.unlocksImmediately) {
          return a.unlocksImmediately ? -1 : 1;
        }
        return a.distFromCenter - b.distFromCenter;
      });

      const best = traceCandidates[0];
      const { point: tracePt } = getOrAddPoint(best.pos, true, best.edgeId);

      // Build clean auxiliary extension segments:
      // 1) From nearest endpoint of (lineP1, lineP2) to tracePt
      const nearLinePt =
        dist(best.lineP1.pos, tracePt.pos) < dist(best.lineP2.pos, tracePt.pos) ? best.lineP1 : best.lineP2;
      const ev1Pos = vMap.get(best.edgeV1)!;
      const ev2Pos = vMap.get(best.edgeV2)!;
      const nearEdgeVId = dist(ev1Pos, tracePt.pos) < dist(ev2Pos, tracePt.pos) ? best.edgeV1 : best.edgeV2;
      const nearEdgePos = vMap.get(nearEdgeVId)!;

      const aux1: AuxiliaryLine = {
        id: `aux-line-${nearLinePt.label}-${tracePt.label}-${steps.length}`,
        from: nearLinePt.pos,
        to: tracePt.pos,
        fromLabel: nearLinePt.label,
        toLabel: tracePt.label,
        faceId: best.sourceFace.face.id,
        style: 'extension',
      };
      const aux2: AuxiliaryLine = {
        id: `aux-edge-${nearEdgeVId}-${tracePt.label}-${steps.length}`,
        from: nearEdgePos,
        to: tracePt.pos,
        fromLabel: vLabelMap.get(nearEdgeVId),
        toLabel: tracePt.label,
        faceId: best.sourceFace.face.id,
        style: 'extension',
      };
      auxLines.push(aux1, aux2);

      const v1L = vLabelMap.get(best.edgeV1) || best.edgeV1;
      const v2L = vLabelMap.get(best.edgeV2) || best.edgeV2;

      steps.push({
        stepNumber: steps.length + 1,
        title: `Нахождение выносной точки ${tracePt.label} (метод следов)`,
        ruleBadge: 'Метод следов',
        explanation: `В плоскости грани ${best.sourceFace.face.label} продлим прямую ${best.lineP1.label}${best.lineP2.label} до пересечения с продолжением общего ребра ${v1L}${v2L} (прямой пересечения плоскостей ${best.sourceFace.face.label} и ${best.targetFace.face.label}). Получим вспомогательную точку ${tracePt.label}, которая принадлежит одновременно секущей плоскости α и плоскости грани ${best.targetFace.face.label}.`,
        addedPoints: [tracePt],
        addedAuxLines: [aux1, aux2],
        addedSectionSegments: [],
        highlightFaces: [best.sourceFace.face.id, best.targetFace.face.id],
      });

      progressMade = true;
      continue;
    }

    // -------------------------------------------------------------------------
    // RULE 4: Fallback analytical/inner-projection completion for tricky configurations
    // (e.g. 3 interior face points or parallel trace at infinity)
    // Find an uncompleted face that has an exact segment, compute its edge intersections
    // via auxiliary projection plane through a known point, and explain clearly!
    // -------------------------------------------------------------------------
    for (const [faceId, exactSeg] of exactFaceSegments.entries()) {
      if (completedFaces.has(faceId)) continue;
      const fm = faceMetaById.get(faceId)!;
      const clipped = clipLineToFace(fm, exactSeg.p1, exactSeg.p2);
      if (clipped) {
        const { p1, p2, newlyCreated } = clipped;
        const seg: SectionSegment = {
          id: `seg-${fm.face.id}`,
          p1Label: p1.label,
          p2Label: p2.label,
          p1: p1.pos,
          p2: p2.pos,
          faceId: fm.face.id,
        };
          sectionSegments.push(seg);
          completedFaces.add(fm.face.id);
          markEquivalentFacesCompleted(seg);

        steps.push({
          stepNumber: steps.length + 1,
          title: `Построение отрезка ${p1.label}${p2.label} в грани ${fm.face.label}`,
          ruleBadge: 'Внутреннее проектирование / Пересечение с гранью',
          explanation: `Находим точки пересечения секущей плоскости α с рёбрами грани ${fm.face.label} (методом вспомогательной секущей плоскости): получаем отрезок сечения ${p1.label}${p2.label}.`,
          addedPoints: newlyCreated,
          addedAuxLines: [],
          addedSectionSegments: [seg],
          highlightFaces: [fm.face.id],
        });
        progressMade = true;
        break;
      }
    }

    if (!progressMade) break;
  }

  // 4. Order the vertices of the cross-section polygon cyclicly in 3D
  const polyVerticesMap = new Map<string, ConstructedPoint>();
  for (const seg of sectionSegments) {
    const pt1 = allPoints.find((p) => p.label === seg.p1Label && !p.isAuxiliary);
    const pt2 = allPoints.find((p) => p.label === seg.p2Label && !p.isAuxiliary);
    if (pt1) polyVerticesMap.set(pt1.label, pt1);
    if (pt2) polyVerticesMap.set(pt2.label, pt2);
  }

  const unorderedVerts = Array.from(polyVerticesMap.values());
  const polyCenter3D = centroid(unorderedVerts.map((v) => v.pos));

  // Orthonormal basis (u, v) on sectionPlane
  const refVec =
    unorderedVerts.length > 0 ? normalize(sub(unorderedVerts[0].pos, polyCenter3D)) : { x: 1, y: 0, z: 0 };
  const tangentV = normalize(cross(sectionPlane.n, refVec));

  const orderedPolygon = [...unorderedVerts].sort((a, b) => {
    const da = sub(a.pos, polyCenter3D);
    const db = sub(b.pos, polyCenter3D);
    const angA = Math.atan2(dot(da, tangentV), dot(da, refVec));
    const angB = Math.atan2(dot(db, tangentV), dot(db, refVec));
    return angA - angB;
  });

  const polygonTypeName = getPolygonTypeName(orderedPolygon.length);
  const polygonNameStr = orderedPolygon.map((p) => p.label).join('');

  // Final summary step: highlight & shade the full section polygon
  steps.push({
    stepNumber: steps.length + 1,
    title: `Итоговое сечение — ${polygonTypeName} ${polygonNameStr}`,
    ruleBadge: 'Ответ',
    explanation: `Последовательно соединив полученные на гранях отрезки, получаем замкнутый многоугольник ${polygonNameStr} (${polygonTypeName}) — искомое сечение ${poly.genitiveName} плоскостью α. Заштрихуем полученное сечение.`,
    addedPoints: [],
    addedAuxLines: [],
    addedSectionSegments: [],
    isFinalStep: true,
  });

  return {
    success: true,
    polyhedron: poly,
    givenDescription,
    planeNormal: sectionPlane.n,
    planeD: sectionPlane.d,
    allPoints,
    sectionPolygon: orderedPolygon,
    sectionSegments,
    auxLines,
    steps,
    polygonTypeName,
  };
}
