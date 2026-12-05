import {
  AuxiliaryLine,
  AuxiliaryPolygon,
  ConstructedPoint,
  ConstructionStep,
  LinePlaneTaskSpec,
  PointSpec,
  PolyhedronDef,
  SectionResult,
  SectionSegment,
  TwoPlanesTaskSpec,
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
  planeFromThreePoints,
  pointInConvexPolygon3D,
  samePoint,
  scale,
  signedDistToPlane,
  sub,
} from './vec3';

function createPointResolver(poly: PolyhedronDef) {
  const vMap = new Map<string, Vec3>();
  const vLabelMap = new Map<string, string>();
  poly.vertices.forEach((v) => {
    vMap.set(v.id, v.pos);
    vLabelMap.set(v.id, v.label);
  });

  const facePlanes = poly.faces.map((face) => {
    const n = getFaceNormal(poly, face);
    const p0 = vMap.get(face.vertices[0])!;
    return {
      face,
      normal: n,
      plane: { n, d: -dot(n, p0) } as Plane,
      verts3D: face.vertices.map((id) => vMap.get(id)!),
    };
  });

  const getFacesContaining = (pos: Vec3): string[] =>
    facePlanes.filter((fp) => Math.abs(signedDistToPlane(fp.plane, pos)) < 1e-3).map((fp) => fp.face.id);

  const isOnPolyhedron = (pos: Vec3): boolean =>
    facePlanes.some((fp) => pointInConvexPolygon3D(pos, fp.verts3D, fp.normal, 1e-3));

  const usedLabels = new Set<string>(poly.vertices.map((v) => v.label));
  const pool = ['X', 'P', 'Q', 'E', 'T', 'H', 'R', 'L', 'K', 'M', 'N'];

  const allocLabel = (preferred?: string): string => {
    if (preferred) {
      const f = formatLabel(preferred);
      usedLabels.add(f);
      return f;
    }
    for (const c of pool) {
      if (!usedLabels.has(c)) {
        usedLabels.add(c);
        return c;
      }
    }
    return `X${usedLabels.size}`;
  };

  const resolveSpec = (spec: PointSpec, fallbackLabel: string): ConstructedPoint | null => {
    if (spec.kind === 'vertex') {
      const v = poly.vertices.find((vx) => vx.id === spec.vertexId);
      if (!v) return null;
      return {
        id: `pt-${v.id}`,
        label: v.label,
        pos: v.pos,
        isGiven: true,
        isAuxiliary: false,
        onFaces: getFacesContaining(v.pos),
        isStrictlyOnPolyhedron: true,
      };
    } else {
      const a = vMap.get(spec.v1);
      const b = vMap.get(spec.v2);
      if (!a || !b) return null;
      const pos = lerp(a, b, spec.ratio);
      const matchV = poly.vertices.find((vx) => samePoint(vx.pos, pos, 1e-3));
      if (matchV) {
        return {
          id: `pt-${matchV.id}`,
          label: matchV.label,
          pos: matchV.pos,
          isGiven: true,
          isAuxiliary: false,
          onFaces: getFacesContaining(matchV.pos),
          isStrictlyOnPolyhedron: true,
        };
      }
      const lbl = allocLabel(spec.label || fallbackLabel);
      const edge = poly.edges.find(
        (e) => (e.v1 === spec.v1 && e.v2 === spec.v2) || (e.v1 === spec.v2 && e.v2 === spec.v1)
      );
      return {
        id: `pt-${lbl}`,
        label: lbl,
        pos,
        isGiven: true,
        isAuxiliary: false,
        onFaces: getFacesContaining(pos),
        onEdge: edge?.id,
        isStrictlyOnPolyhedron: true,
      };
    }
  };

  /**
   * Compute ordered intersection polygon of an arbitrary plane with the polyhedron
   * (so we can shade/display the given planes cleanly!)
   */
  const clipPlaneToPolyhedron = (plane: Plane): Vec3[] => {
    const pts: Vec3[] = [];
    for (const edge of poly.edges) {
      const a = vMap.get(edge.v1)!;
      const b = vMap.get(edge.v2)!;
      const da = signedDistToPlane(plane, a);
      const db = signedDistToPlane(plane, b);
      if (Math.abs(da) < 1e-4) {
        if (!pts.some((p) => samePoint(p, a))) pts.push(a);
      }
      if (Math.abs(db) < 1e-4) {
        if (!pts.some((p) => samePoint(p, b))) pts.push(b);
      }
      if (da * db < -1e-8) {
        const inter = lerp(a, b, da / (da - db));
        if (!pts.some((p) => samePoint(p, inter))) pts.push(inter);
      }
    }
    if (pts.length < 3) return pts;
    const c = centroid(pts);
    const ref = normalize(sub(pts[0], c));
    const tan = normalize(cross(plane.n, ref));
    return pts.sort((p1, p2) => {
      const d1 = sub(p1, c);
      const d2 = sub(p2, c);
      return Math.atan2(dot(d1, tan), dot(d1, ref)) - Math.atan2(dot(d2, tan), dot(d2, ref));
    });
  };

  return {
    vMap,
    vLabelMap,
    facePlanes,
    getFacesContaining,
    isOnPolyhedron,
    allocLabel,
    resolveSpec,
    clipPlaneToPolyhedron,
  };
}

/**
 * 1) BUILD POINT OF INTERSECTION OF LINE L AND PLANE ALPHA
 * Uses classic 10th-grade auxiliary projecting plane method:
 * - Case A: Line L already lies in one of the polyhedron's faces F -> find trace of plane α on F, intersect L with that trace!
 * - Case B: General skew line L = P1P2 -> pass vertical/projecting plane γ through P1 and P2 (e.g. projecting onto base plane along side edges/apex),
 *   find line of intersection m = γ ∩ α, and find X = P1P2 ∩ m!
 */
export function buildLinePlaneIntersection(poly: PolyhedronDef, spec: LinePlaneTaskSpec): SectionResult {
  const ctx = createPointResolver(poly);
  const lp1 = ctx.resolveSpec(spec.lineP1, 'M');
  const lp2 = ctx.resolveSpec(spec.lineP2, 'N');

  const plPts: ConstructedPoint[] = [];
  for (let i = 0; i < spec.planePoints.length; i++) {
    const rp = ctx.resolveSpec(spec.planePoints[i], ['K', 'P', 'T', 'E'][i] || `P${i + 1}`);
    if (rp && !plPts.some((x) => samePoint(x.pos, rp.pos))) {
      plPts.push(rp);
    }
  }

  const allGiven = [lp1, lp2, ...plPts].filter((x): x is ConstructedPoint => Boolean(x));
  const uniqueGiven: ConstructedPoint[] = [];
  for (const pt of allGiven) {
    if (!uniqueGiven.some((u) => samePoint(u.pos, pt.pos))) uniqueGiven.push(pt);
  }

  if (!lp1 || !lp2 || samePoint(lp1.pos, lp2.pos)) {
    return {
      success: false,
      taskType: 'line_plane_intersection',
      error: 'Не удалось однозначно определить две различные точки прямой.',
      polyhedron: poly,
      givenDescription: '',
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  if (plPts.length < 3) {
    return {
      success: false,
      taskType: 'line_plane_intersection',
      error: 'Для задания плоскости нужно указать грань или 3 неколлинеарные точки.',
      polyhedron: poly,
      givenDescription: '',
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  const targetPlane = planeFromThreePoints(plPts[0].pos, plPts[1].pos, plPts[2].pos);
  if (!targetPlane) {
    return {
      success: false,
      taskType: 'line_plane_intersection',
      error: 'Три точки, задающие плоскость, лежат на одной прямой.',
      polyhedron: poly,
      givenDescription: '',
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  const lineName = `${lp1.label}${lp2.label}`;
  const planeLabel =
    spec.planeLabel ? formatLabel(spec.planeLabel) : `(${plPts.map((p) => p.label).join('')})`;
  const givenDescription = `прямая ${lineName} и плоскость ${planeLabel}`;

  // Check if line lies inside plane or is strictly parallel to plane
  const d1 = signedDistToPlane(targetPlane, lp1.pos);
  const d2 = signedDistToPlane(targetPlane, lp2.pos);
  if (Math.abs(d1) < 1e-4 && Math.abs(d2) < 1e-4) {
    return {
      success: false,
      taskType: 'line_plane_intersection',
      error: `Прямая ${lineName} целиком лежит в плоскости ${planeLabel} (бесконечно много общих точек).`,
      polyhedron: poly,
      givenDescription,
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  const hit = intersectLinePlane(lp1.pos, lp2.pos, targetPlane);
  if (!hit || dist(hit.point, centroid(poly.vertices.map((v) => v.pos))) > 9.5) {
    return {
      success: false,
      taskType: 'line_plane_intersection',
      error: `Прямая ${lineName} параллельна плоскости ${planeLabel} (или пересекает её слишком далеко за пределами чертежа).`,
      polyhedron: poly,
      givenDescription,
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  const xPos = hit.point;
  const existingVert = poly.vertices.find((v) => samePoint(v.pos, xPos, 1e-3));
  const xLabel = existingVert ? existingVert.label : ctx.allocLabel('X');
  const xPoint: ConstructedPoint = {
    id: `pt-target-${xLabel}`,
    label: xLabel,
    pos: xPos,
    isGiven: false,
    isAuxiliary: !ctx.isOnPolyhedron(xPos),
    isResultTarget: true,
    onFaces: ctx.getFacesContaining(xPos),
    isStrictlyOnPolyhedron: ctx.isOnPolyhedron(xPos),
  };

  const steps: ConstructionStep[] = [];
  const auxLines: AuxiliaryLine[] = [];
  const extraPolygons: AuxiliaryPolygon[] = [];

  // Visual polygon of targetPlane clipped to polyhedron
  const planePolyPts = ctx.clipPlaneToPolyhedron(targetPlane);
  const alphaPoly: AuxiliaryPolygon | undefined =
    planePolyPts.length >= 3
      ? { id: 'plane-alpha', points: planePolyPts, color: 'emerald', label: planeLabel }
      : undefined;
  if (alphaPoly) extraPolygons.push(alphaPoly);

  const givenLineSeg: AuxiliaryLine = {
    id: `given-line-${lineName}`,
    from: lp1.pos,
    to: lp2.pos,
    fromLabel: lp1.label,
    toLabel: lp2.label,
    style: 'given_line',
  };
  auxLines.push(givenLineSeg);

  // Step 1: Given
  steps.push({
    stepNumber: 1,
    title: `Исходные данные: прямая ${lineName} и плоскость ${planeLabel}`,
    ruleBadge: 'Дано',
    explanation: `Отметим на чертеже ${poly.genitiveName} точки ${lp1.label}, ${lp2.label} (задающие прямую ${lineName}) и плоскость ${planeLabel}. Требуется построить точку пересечения ${xLabel} = ${lineName} ∩ ${planeLabel}.`,
    addedPoints: uniqueGiven,
    addedAuxLines: [givenLineSeg],
    addedSectionSegments: [],
    addedPolygons: alphaPoly ? [alphaPoly] : [],
  });

  // Choose auxiliary plane γ containing lp1 and lp2!
  // Check if lp1 and lp2 already share a face of the polyhedron
  const sharedFaceId = lp1.onFaces.find((f) => lp2.onFaces.includes(f));
  let auxPlane: Plane | null = null;
  let auxPlaneDesc = '';

  if (sharedFaceId) {
    const fp = ctx.facePlanes.find((x) => x.face.id === sharedFaceId)!;
    auxPlane = fp.plane;
    auxPlaneDesc = `плоскость грани ${fp.face.label}, в которой уже лежит прямая ${lineName}`;
  } else {
    // Projecting plane: vertical (parallel to Y-axis for prisms/cubes) or passing through apex (D or S for pyramids)
    const apex = poly.vertices.find((v) => v.id === 'S' || (poly.type === 'tetrahedron' && v.id === 'D'));
    if (apex && !samePoint(apex.pos, lp1.pos) && !samePoint(apex.pos, lp2.pos)) {
      auxPlane = planeFromThreePoints(lp1.pos, lp2.pos, apex.pos);
      if (auxPlane) {
        auxPlaneDesc = `вспомогательную плоскость (${apex.label}${lp1.label}${lp2.label}), проходящую через вершину ${apex.label} и прямую ${lineName}`;
      }
    }
    if (!auxPlane) {
      // Vertical projecting plane parallel to side edges (0, 1, 0)
      const p3 = add(lp1.pos, { x: 0, y: 1, z: 0 });
      auxPlane = planeFromThreePoints(lp1.pos, lp2.pos, p3);
      if (!auxPlane) {
        auxPlane = planeFromThreePoints(lp1.pos, lp2.pos, add(lp1.pos, { x: 1, y: 0, z: 0 }));
      }
      auxPlaneDesc = `вспомогательную проектирующую плоскость β через прямую ${lineName} параллельно боковым рёбрам`;
    }
  }

  // Find intersection segment of auxPlane with targetPlane on/near polyhedron
  const auxPolyPts = auxPlane ? ctx.clipPlaneToPolyhedron(auxPlane) : [];
  const betaPoly: AuxiliaryPolygon | undefined =
    !sharedFaceId && auxPolyPts.length >= 3
      ? { id: 'plane-beta', points: auxPolyPts, color: 'amber' }
      : undefined;
  if (betaPoly) extraPolygons.push(betaPoly);

  // Compute trace points where auxPlane meets targetPlane on the boundary of targetPlane polygon
  const traceHits: Vec3[] = [];
  if (auxPlane && planePolyPts.length >= 3) {
    for (let i = 0; i < planePolyPts.length; i++) {
      const a = planePolyPts[i];
      const b = planePolyPts[(i + 1) % planePolyPts.length];
      const da = signedDistToPlane(auxPlane, a);
      const db = signedDistToPlane(auxPlane, b);
      if (Math.abs(da) < 1e-4 && !traceHits.some((h) => samePoint(h, a))) traceHits.push(a);
      if (da * db < -1e-8) {
        const inter = lerp(a, b, da / (da - db));
        if (!traceHits.some((h) => samePoint(h, inter))) traceHits.push(inter);
      }
    }
  }

  const tracePointsAdded: ConstructedPoint[] = [];
  let traceLineName = 'm';
  const step2Lines: AuxiliaryLine[] = [];

  if (traceHits.length >= 2) {
    const t1Pos = traceHits[0];
    const t2Pos = traceHits[1];
    const makeTracePt = (pos: Vec3): ConstructedPoint => {
      const ex = uniqueGiven.find((g) => samePoint(g.pos, pos, 1e-3)) ||
        poly.vertices.find((v) => samePoint(v.pos, pos, 1e-3));
      if (ex) {
        return {
          id: `trace-${ex.label}`,
          label: ex.label,
          pos,
          isGiven: false,
          isAuxiliary: false,
          onFaces: ctx.getFacesContaining(pos),
          isStrictlyOnPolyhedron: true,
        };
      }
      const lbl = ctx.allocLabel();
      const created: ConstructedPoint = {
        id: `trace-${lbl}`,
        label: lbl,
        pos,
        isGiven: false,
        isAuxiliary: false,
        onFaces: ctx.getFacesContaining(pos),
        isStrictlyOnPolyhedron: true,
      };
      tracePointsAdded.push(created);
      return created;
    };

    const tp1 = makeTracePt(t1Pos);
    const tp2 = makeTracePt(t2Pos);
    traceLineName = `${tp1.label}${tp2.label}`;

    const traceSeg: AuxiliaryLine = {
      id: `trace-seg-${traceLineName}`,
      from: tp1.pos,
      to: tp2.pos,
      fromLabel: tp1.label,
      toLabel: tp2.label,
      style: 'trace',
    };
    step2Lines.push(traceSeg);
    auxLines.push(traceSeg);

    // If xPos lies outside segment tp1-tp2, extend trace line to xPos
    const farTrace = dist(xPos, tp1.pos) > dist(xPos, tp2.pos) ? tp1 : tp2;
    const nearTrace = farTrace === tp1 ? tp2 : tp1;
    if (dist(xPos, tp1.pos) + dist(xPos, tp2.pos) > dist(tp1.pos, tp2.pos) + 1e-3) {
      const extTrace: AuxiliaryLine = {
        id: `ext-trace-${nearTrace.label}-${xLabel}`,
        from: nearTrace.pos,
        to: xPos,
        style: 'extension',
      };
      step2Lines.push(extTrace);
      auxLines.push(extTrace);
    }
  }

  steps.push({
    stepNumber: 2,
    title: `Вспомогательная плоскость и прямая пересечения ${traceLineName}`,
    ruleBadge: 'Метод вспомогательной плоскости',
    explanation: `Заключим прямую ${lineName} в ${auxPlaneDesc}. Найдём линию пересечения этой вспомогательной плоскости с заданной плоскостью ${planeLabel} — получим прямую ${traceLineName}.`,
    addedPoints: tracePointsAdded,
    addedAuxLines: step2Lines,
    addedSectionSegments: [],
    addedPolygons: betaPoly ? [betaPoly] : [],
  });

  // Extend line lp1-lp2 to xPos if xPos is outside segment lp1-lp2
  const step3Lines: AuxiliaryLine[] = [];
  if (dist(xPos, lp1.pos) + dist(xPos, lp2.pos) > dist(lp1.pos, lp2.pos) + 1e-3) {
    const nearL = dist(xPos, lp1.pos) < dist(xPos, lp2.pos) ? lp1 : lp2;
    const extLine: AuxiliaryLine = {
      id: `ext-given-${nearL.label}-${xLabel}`,
      from: nearL.pos,
      to: xPos,
      style: 'extension',
    };
    step3Lines.push(extLine);
    auxLines.push(extLine);
  }

  steps.push({
    stepNumber: 3,
    title: `Искомая точка пересечения ${xLabel} = ${lineName} ∩ ${planeLabel}`,
    ruleBadge: 'Ответ',
    explanation: `Прямые ${lineName} и ${traceLineName} лежат в одной вспомогательной плоскости. На пересечении прямой ${lineName} с прямой ${traceLineName} получаем искомую точку ${xLabel}, в которой прямая ${lineName} пересекает плоскость ${planeLabel}.`,
    addedPoints: [xPoint],
    addedAuxLines: step3Lines,
    addedSectionSegments: [],
    isFinalStep: true,
  });

  return {
    success: true,
    taskType: 'line_plane_intersection',
    resultBadgeText: `Точка пересечения: ${xLabel} = ${lineName} ∩ ${planeLabel}`,
    polyhedron: poly,
    givenDescription,
    allPoints: [...uniqueGiven, ...tracePointsAdded, xPoint],
    sectionPolygon: [],
    extraPolygons,
    sectionSegments: [],
    auxLines,
    steps,
    polygonTypeName: `точка ${xLabel}`,
  };
}

/**
 * 2) BUILD LINE OF INTERSECTION OF TWO PLANES ALPHA & BETA
 * Classic 10th-grade method:
 * Find two common points P and Q belonging to BOTH planes α and β (either already shared vertices/points,
 * or intersections of coplanar trace lines in two faces of the polyhedron), and draw line PQ = α ∩ β!
 */
export function buildTwoPlanesIntersection(poly: PolyhedronDef, spec: TwoPlanesTaskSpec): SectionResult {
  const ctx = createPointResolver(poly);

  const p1Pts: ConstructedPoint[] = [];
  spec.plane1Points.forEach((sp, i) => {
    const rp = ctx.resolveSpec(sp, ['M', 'N', 'K'][i] || `M${i + 1}`);
    if (rp && !p1Pts.some((x) => samePoint(x.pos, rp.pos))) p1Pts.push(rp);
  });

  const p2Pts: ConstructedPoint[] = [];
  spec.plane2Points.forEach((sp, i) => {
    const rp = ctx.resolveSpec(sp, ['P', 'Q', 'R'][i] || `N${i + 1}`);
    if (rp && !p2Pts.some((x) => samePoint(x.pos, rp.pos))) p2Pts.push(rp);
  });

  const uniqueGiven: ConstructedPoint[] = [];
  [...p1Pts, ...p2Pts].forEach((pt) => {
    if (!uniqueGiven.some((u) => samePoint(u.pos, pt.pos))) uniqueGiven.push(pt);
  });

  if (p1Pts.length < 3 || p2Pts.length < 3) {
    return {
      success: false,
      taskType: 'planes_intersection',
      error: 'Каждая из двух плоскостей должна быть задана гранью или 3 точками.',
      polyhedron: poly,
      givenDescription: '',
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  const plane1 = planeFromThreePoints(p1Pts[0].pos, p1Pts[1].pos, p1Pts[2].pos);
  const plane2 = planeFromThreePoints(p2Pts[0].pos, p2Pts[1].pos, p2Pts[2].pos);

  if (!plane1 || !plane2) {
    return {
      success: false,
      taskType: 'planes_intersection',
      error: 'Точки одной из плоскостей лежат на одной прямой — плоскость не задана однозначно.',
      polyhedron: poly,
      givenDescription: '',
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  const p1Name = spec.plane1Label ? formatLabel(spec.plane1Label) : `(${p1Pts.map((p) => p.label).join('')})`;
  const p2Name = spec.plane2Label ? formatLabel(spec.plane2Label) : `(${p2Pts.map((p) => p.label).join('')})`;
  const givenDescription = `плоскость ${p1Name} и плоскость ${p2Name}`;

  const lineDir = cross(plane1.n, plane2.n);
  if (length(lineDir) < 1e-5) {
    return {
      success: false,
      taskType: 'planes_intersection',
      error: `Плоскости ${p1Name} и ${p2Name} параллельны (или совпадают) — линии пересечения нет.`,
      polyhedron: poly,
      givenDescription,
      allPoints: uniqueGiven,
      sectionPolygon: [],
      sectionSegments: [],
      auxLines: [],
      steps: [],
      polygonTypeName: '',
    };
  }

  const poly1Pts = ctx.clipPlaneToPolyhedron(plane1);
  const poly2Pts = ctx.clipPlaneToPolyhedron(plane2);

  // Find exact points where the line of intersection meets the polyhedron faces (or face planes)
  const commonHits: { pos: Vec3; faceLabel: string; isInsidePoly: boolean }[] = [];

  for (const fp of ctx.facePlanes) {
    // Intersect plane1 & plane2 & fp.plane:
    // Equivalently, find trace segment of plane1 in fp and trace segment of plane2 in fp, and intersect them!
    const getTraceInFace = (pl: Plane): [Vec3, Vec3] | null => {
      const hits: Vec3[] = [];
      const m = fp.verts3D.length;
      for (let i = 0; i < m; i++) {
        const a = fp.verts3D[i];
        const b = fp.verts3D[(i + 1) % m];
        const da = signedDistToPlane(pl, a);
        const db = signedDistToPlane(pl, b);
        if (Math.abs(da) < 1e-4 && !hits.some((h) => samePoint(h, a))) hits.push(a);
        if (da * db < -1e-8) {
          const inter = lerp(a, b, da / (da - db));
          if (!hits.some((h) => samePoint(h, inter))) hits.push(inter);
        }
      }
      return hits.length >= 2 ? [hits[0], hits[1]] : null;
    };

    const tr1 = getTraceInFace(plane1);
    const tr2 = getTraceInFace(plane2);
    if (tr1 && tr2) {
      const inter = intersectCoplanarLines(tr1[0], tr1[1], tr2[0], tr2[1]);
      if (inter && dist(inter.point, centroid(poly.vertices.map((v) => v.pos))) < 8.0) {
        if (!commonHits.some((c) => samePoint(c.pos, inter.point, 1e-3))) {
          commonHits.push({
            pos: inter.point,
            faceLabel: fp.face.label,
            isInsidePoly: pointInConvexPolygon3D(inter.point, fp.verts3D, fp.normal, 1e-3),
          });
        }
      }
    }
  }

  // Sort common hits so points strictly on the polyhedron come first!
  commonHits.sort((a, b) => Number(b.isInsidePoly) - Number(a.isInsidePoly));

  // If fewer than 2 face intersections (e.g. one plane IS a face plane!), clip line directly to poly1/poly2
  if (commonHits.length < 2) {
    // Solve 2x2/3x3 point on plane1 ∩ plane2 closest to origin
    const uDir = normalize(lineDir);
    const n1 = plane1.n;
    const n2 = plane2.n;
    const denom = dot(cross(n1, n2), uDir);
    const p0 = scale(
      add(scale(cross(n2, uDir), -plane1.d), scale(cross(uDir, n1), -plane2.d)),
      1 / denom
    );
    commonHits.push(
      { pos: add(p0, scale(uDir, -1.2)), faceLabel: p1Name, isInsidePoly: false },
      { pos: add(p0, scale(uDir, 1.2)), faceLabel: p2Name, isInsidePoly: false }
    );
  }

  const makeCommonPoint = (pos: Vec3, fallback: string): { pt: ConstructedPoint; isNew: boolean } => {
    const exGiven = uniqueGiven.find((g) => samePoint(g.pos, pos, 1e-3));
    if (exGiven) return { pt: { ...exGiven, isResultTarget: true }, isNew: false };
    const exVert = poly.vertices.find((v) => samePoint(v.pos, pos, 1e-3));
    if (exVert) {
      return {
        pt: {
          id: `common-${exVert.id}`,
          label: exVert.label,
          pos: exVert.pos,
          isGiven: false,
          isAuxiliary: false,
          isResultTarget: true,
          onFaces: ctx.getFacesContaining(exVert.pos),
          isStrictlyOnPolyhedron: true,
        },
        isNew: true,
      };
    }
    const lbl = ctx.allocLabel(fallback);
    const onPoly = ctx.isOnPolyhedron(pos);
    return {
      pt: {
        id: `common-${lbl}`,
        label: lbl,
        pos,
        isGiven: false,
        isAuxiliary: !onPoly,
        isResultTarget: true,
        onFaces: ctx.getFacesContaining(pos),
        isStrictlyOnPolyhedron: onPoly,
      },
      isNew: true,
    };
  };

  const c1 = makeCommonPoint(commonHits[0].pos, 'X');
  const c2 = makeCommonPoint(commonHits[1].pos, 'Y');
  const ptA = c1.pt;
  const ptB = c2.pt;
  const resLineName = `${ptA.label}${ptB.label}`;

  const extraPolygons: AuxiliaryPolygon[] = [];
  const p1PolyObj: AuxiliaryPolygon | undefined =
    poly1Pts.length >= 3 ? { id: 'pl-1', points: poly1Pts, color: 'indigo', label: p1Name } : undefined;
  const p2PolyObj: AuxiliaryPolygon | undefined =
    poly2Pts.length >= 3 ? { id: 'pl-2', points: poly2Pts, color: 'emerald', label: p2Name } : undefined;
  if (p1PolyObj) extraPolygons.push(p1PolyObj);
  if (p2PolyObj) extraPolygons.push(p2PolyObj);

  // Extend the result line slightly past ptA and ptB so it visually reads as an infinite line of intersection!
  const dirAB = normalize(sub(ptB.pos, ptA.pos));
  const extStart = add(ptA.pos, scale(dirAB, -0.32));
  const extEnd = add(ptB.pos, scale(dirAB, 0.32));

  const resultLine: AuxiliaryLine = {
    id: `res-line-${resLineName}`,
    from: extStart,
    to: extEnd,
    fromLabel: ptA.label,
    toLabel: ptB.label,
    style: 'result_line',
  };

  const steps: ConstructionStep[] = [
    {
      stepNumber: 1,
      title: `Исходные плоскости ${p1Name} и ${p2Name}`,
      ruleBadge: 'Дано',
      explanation: `На чертеже ${poly.genitiveName} заданы две плоскости: ${p1Name} и ${p2Name}. Чтобы построить прямую их пересечения, по аксиоме стереометрии достаточно найти две различные общие точки этих плоскостей.`,
      addedPoints: uniqueGiven,
      addedAuxLines: [],
      addedSectionSegments: [],
      addedPolygons: [p1PolyObj, p2PolyObj].filter((x): x is AuxiliaryPolygon => Boolean(x)),
    },
    {
      stepNumber: 2,
      title: `Первая общая точка плоскостей — точка ${ptA.label}`,
      ruleBadge: 'Общая точка #1',
      explanation: !c1.isNew
        ? `Заметим, что точка ${ptA.label} по условию принадлежит одновременно плоскости ${p1Name} и плоскости ${p2Name} (${ptA.label} ∈ ${p1Name} ∩ ${p2Name}).`
        : `В плоскости грани ${commonHits[0].faceLabel} найдём пересечение следов плоскостей ${p1Name} и ${p2Name}. Получим первую общую точку ${ptA.label} ∈ ${p1Name} ∩ ${p2Name}.`,
      addedPoints: [ptA],
      addedAuxLines: [],
      addedSectionSegments: [],
    },
    {
      stepNumber: 3,
      title: `Вторая общая точка — ${ptB.label}, проведение прямой ${resLineName}`,
      ruleBadge: 'Ответ',
      explanation:
        (!c2.isNew
          ? `Точка ${ptB.label} также принадлежит обеим плоскостям.`
          : `В плоскости грани ${commonHits[1].faceLabel} на пересечении прямых, лежащих в плоскостях ${p1Name} и ${p2Name}, находим вторую общую точку ${ptB.label}.`) +
        ` Проведём через общие точки ${ptA.label} и ${ptB.label} прямую ${resLineName} — это искомая линия пересечения плоскостей ${p1Name} и ${p2Name}!`,
      addedPoints: [ptB],
      addedAuxLines: [resultLine],
      addedSectionSegments: [],
      isFinalStep: true,
    },
  ];

  const allPts = [...uniqueGiven];
  if (!allPts.some((p) => samePoint(p.pos, ptA.pos))) allPts.push(ptA);
  if (!allPts.some((p) => samePoint(p.pos, ptB.pos))) allPts.push(ptB);

  return {
    success: true,
    taskType: 'planes_intersection',
    resultBadgeText: `Линия пересечения: ${resLineName} = ${p1Name} ∩ ${p2Name}`,
    polyhedron: poly,
    givenDescription,
    allPoints: allPts,
    sectionPolygon: [],
    extraPolygons,
    sectionSegments: [] as SectionSegment[],
    auxLines: [resultLine],
    steps,
    polygonTypeName: `прямая ${resLineName}`,
  };
}
