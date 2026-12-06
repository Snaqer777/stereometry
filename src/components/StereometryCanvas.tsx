import React, { useMemo, useRef, useState } from 'react';
import { getFaceNormal } from '../engine/polyhedra';
import { centroid, dot, length, sub } from '../engine/vec3';
import {
  AuxiliaryLine,
  AuxiliaryPolygon,
  ConstructedPoint,
  PolyhedronDef,
  SectionResult,
  SectionSegment,
  Vec2,
  Vec3,
} from '../types/geometry';

export type ProjectionMode = '3d_interactive' | 'textbook_oblique';

interface StereometryCanvasProps {
  polyhedron: PolyhedronDef;
  sectionResult: SectionResult;
  currentStepIndex: number; // 0-based index into sectionResult.steps
  projectionMode: ProjectionMode;
  azimuth: number;
  elevation: number;
  onRotate: (newAzimuth: number, newElevation: number) => void;
  interactiveClickEnabled: boolean;
  onAddPointOnEdge?: (edgeId: string, v1: string, v2: string, ratio: number) => void;
  onAddVertexPoint?: (vertexId: string) => void;
  svgRef?: React.RefObject<SVGSVGElement | null>;
}

/**
 * Project a 3D point onto 2D SVG coordinates
 */
function projectPoint(
  p: Vec3,
  mode: ProjectionMode,
  azimuth: number,
  elevation: number
): { x: number; y: number; depth: number; viewDir: Vec3 } {
  if (mode === 'textbook_oblique') {
    // Classic Russian textbook (Atanasyan / Rabinovich) cabinet projection:
    // +X goes right, +Y goes up, -Z (back) goes up-and-right at ~38 deg!
    const alpha = Math.PI / 4.6;
    const k = 0.42;
    const x2d = p.x - k * p.z * Math.cos(alpha);
    const y2d = -(p.y - k * p.z * Math.sin(alpha));
    // Exact orthographic view ray direction:
    // Notice (dx, dy, dz) = (+k*cos(a), +k*sin(a), +1) projects to (0, 0):
    //   dx - k*dz*cos(a) = 0,  dy - k*dz*sin(a) = 0!
    // And larger Z (+1) is closer to the viewer!
    // Therefore viewer is strictly in direction (+k*cos(a), +k*sin(a), +1):
    //   +Z (front face) -> dot > 0 (VISIBLE)
    //   +X (right face DD1C1C) -> dot > 0 (VISIBLE)
    //   +Y (top face A1B1C1D1) -> dot > 0 (VISIBLE)
    //   -X (left face ABB1A1), -Y (bottom ABCD), -Z (back BCC1B1) -> dot < 0 (HIDDEN / DASHED)!
    const viewDir = {
      x: k * Math.cos(alpha),
      y: k * Math.sin(alpha),
      z: 1,
    };
    const len = length(viewDir);
    const vd = { x: viewDir.x / len, y: viewDir.y / len, z: viewDir.z / len };
    return { x: x2d, y: y2d, depth: dot(p, vd), viewDir: vd };
  }

  // Interactive 3D orthographic rotation
  const cosA = Math.cos(azimuth);
  const sinA = Math.sin(azimuth);
  const cosE = Math.cos(elevation);
  const sinE = Math.sin(elevation);

  // Rotate around Y by azimuth
  const rx = p.x * cosA + p.z * sinA;
  const rz = -p.x * sinA + p.z * cosA;
  // Rotate around X by elevation
  const ry = p.y * cosE - rz * sinE;
  const rz2 = p.y * sinE + rz * cosE;

  // Viewer is at +Z in camera space -> in world space:
  const viewDir: Vec3 = {
    x: sinA * cosE,
    y: sinE,
    z: cosA * cosE,
  };

  return {
    x: rx,
    y: -ry,
    depth: rz2,
    viewDir,
  };
}

export const StereometryCanvas: React.FC<StereometryCanvasProps> = ({
  polyhedron,
  sectionResult,
  currentStepIndex,
  projectionMode,
  azimuth,
  elevation,
  onRotate,
  interactiveClickEnabled,
  onAddPointOnEdge,
  onAddVertexPoint,
  svgRef,
}) => {
  const internalSvgRef = useRef<SVGSVGElement | null>(null);
  const activeSvgRef = svgRef || internalSvgRef;

  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ pointerId: number; x: number; y: number; az: number; el: number; moved: boolean } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    kind: 'edge' | 'vertex';
    pos2D: Vec2;
    label: string;
    edgeId?: string;
    v1?: string;
    v2?: string;
    ratio?: number;
    vertexId?: string;
  } | null>(null);

  // Accumulate visible elements up to `currentStepIndex`
  const visibleData = useMemo(() => {
    if (!sectionResult.success || sectionResult.steps.length === 0) {
      return {
        points: sectionResult.allPoints,
        auxLines: sectionResult.auxLines,
        segments: [] as SectionSegment[],
        extraPolygons: [] as AuxiliaryPolygon[],
        highlightFaces: new Set<string>(),
        showFinalPolygon: false,
      };
    }

    const clampedIdx = Math.min(Math.max(0, currentStepIndex), sectionResult.steps.length - 1);
    const ptsMap = new Map<string, ConstructedPoint>();
    const auxList: AuxiliaryLine[] = [];
    const segList: SectionSegment[] = [];
    const polyList: AuxiliaryPolygon[] = [];
    let showFinal = false;

    for (let i = 0; i <= clampedIdx; i++) {
      const st = sectionResult.steps[i];
      st.addedPoints.forEach((p) => ptsMap.set(p.label, p));
      auxList.push(...st.addedAuxLines);
      segList.push(...st.addedSectionSegments);
      if (st.addedPolygons) polyList.push(...st.addedPolygons);
      if (st.isFinalStep) showFinal = true;
    }

    const currentStep = sectionResult.steps[clampedIdx];
    const highlightFaces = new Set<string>(currentStep?.highlightFaces || []);

    return {
      points: Array.from(ptsMap.values()),
      auxLines: auxList,
      segments: segList,
      extraPolygons: polyList,
      highlightFaces,
      showFinalPolygon: showFinal,
    };
  }, [sectionResult, currentStepIndex]);

  // Compute bounding box & dynamic scale so even distant trace points fit gracefully!
  const sceneLayout = useMemo(() => {
    const width = 680;
    const height = 500;

    const sample3D: Vec3[] = [
      ...polyhedron.vertices.map((v) => v.pos),
      ...visibleData.points.map((p) => p.pos),
      ...visibleData.auxLines.flatMap((l) => [l.from, l.to]),
    ];

    const projectedSamples = sample3D.map((p) => projectPoint(p, projectionMode, azimuth, elevation));
    const viewDir = projectedSamples[0]?.viewDir || { x: 0, y: 0, z: 1 };

    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const ps of projectedSamples) {
      if (ps.x < minX) minX = ps.x;
      if (ps.x > maxX) maxX = ps.x;
      if (ps.y < minY) minY = ps.y;
      if (ps.y > maxY) maxY = ps.y;
    }

    const spanX = Math.max(2.2, maxX - minX);
    const spanY = Math.max(2.2, maxY - minY);
    const padding = 78;
    const scaleFactor = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);

    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;

    const toScreen = (p3: Vec3): Vec2 => {
      const pr = projectPoint(p3, projectionMode, azimuth, elevation);
      return {
        x: width / 2 + (pr.x - midX) * scaleFactor,
        y: height / 2 + (pr.y - midY) * scaleFactor,
      };
    };

    // Determine front-facing faces: dot(faceNormal, viewDir) > 0
    const frontFaces = new Set<string>();
    for (const face of polyhedron.faces) {
      const n = getFaceNormal(polyhedron, face);
      if (dot(n, viewDir) > 1e-4) {
        frontFaces.add(face.id);
      }
    }

    // An edge of the polyhedron is visible (solid) iff at least one incident face is front-facing!
    const edgeVisibility = new Map<string, boolean>();
    for (const edge of polyhedron.edges) {
      const incidentFaces = polyhedron.faces.filter((f) => {
        const idx1 = f.vertices.indexOf(edge.v1);
        const idx2 = f.vertices.indexOf(edge.v2);
        if (idx1 === -1 || idx2 === -1) return false;
        const diff = Math.abs(idx1 - idx2);
        return diff === 1 || diff === f.vertices.length - 1;
      });
      const isVisible = incidentFaces.some((f) => frontFaces.has(f.id));
      edgeVisibility.set(edge.id, isVisible);
    }

    return {
      width,
      height,
      toScreen,
      frontFaces,
      edgeVisibility,
      polyCenter2D: toScreen(centroid(polyhedron.vertices.map((v) => v.pos))),
    };
  }, [polyhedron, visibleData.points, projectionMode, azimuth, elevation]);

  const vMap = useMemo(() => new Map(polyhedron.vertices.map((v) => [v.id, v.pos])), [polyhedron]);

  // Pointer handlers for 3D orbit & interactive edge/vertex picking
  const getSvgCoords = (e: React.PointerEvent<SVGSVGElement>): Vec2 => {
    const svg = activeSvgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * sceneLayout.width,
      y: ((e.clientY - rect.top) / rect.height) * sceneLayout.height,
    };
  };

  const computeNearestHover = (pt2D: Vec2) => {
    if (!interactiveClickEnabled) return null;

    // 1. Check vertices first (snap radius 14px)
    for (const v of polyhedron.vertices) {
      const sv = sceneLayout.toScreen(v.pos);
      const d = Math.hypot(pt2D.x - sv.x, pt2D.y - sv.y);
      if (d < 14) {
        return {
          kind: 'vertex' as const,
          pos2D: sv,
          label: `Вершина ${v.label}`,
          vertexId: v.id,
        };
      }
    }

    // 2. Check edges (snap radius 14px)
    let bestEdge: {
      dist: number;
      pos2D: Vec2;
      edgeId: string;
      v1: string;
      v2: string;
      v1Label: string;
      v2Label: string;
      ratio: number;
    } | null = null;

    for (const edge of polyhedron.edges) {
      const a = sceneLayout.toScreen(vMap.get(edge.v1)!);
      const b = sceneLayout.toScreen(vMap.get(edge.v2)!);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1) continue;
      let t = ((pt2D.x - a.x) * dx + (pt2D.y - a.y) * dy) / lenSq;
      t = Math.max(0.1, Math.min(0.9, t));

      // Snap near 0.5 (midpoint), 1/3, 2/3 for super clean school geometry UX!
      if (Math.abs(t - 0.5) < 0.06) t = 0.5;
      else if (Math.abs(t - 1 / 3) < 0.04) t = 0.33;
      else if (Math.abs(t - 2 / 3) < 0.04) t = 0.67;
      else t = Math.round(t * 20) / 20;

      const proj = { x: a.x + dx * t, y: a.y + dy * t };
      const d = Math.hypot(pt2D.x - proj.x, pt2D.y - proj.y);
      if (d < 15 && (!bestEdge || d < bestEdge.dist)) {
        const v1Obj = polyhedron.vertices.find((vx) => vx.id === edge.v1)!;
        const v2Obj = polyhedron.vertices.find((vx) => vx.id === edge.v2)!;
        bestEdge = {
          dist: d,
          pos2D: proj,
          edgeId: edge.id,
          v1: edge.v1,
          v2: edge.v2,
          v1Label: v1Obj.label,
          v2Label: v2Obj.label,
          ratio: t,
        };
      }
    }

    if (bestEdge) {
      const ratioTag =
        bestEdge.ratio === 0.5
          ? 'середина'
          : bestEdge.ratio === 0.33
          ? '1 : 2'
          : bestEdge.ratio === 0.67
          ? '2 : 1'
          : `${Math.round(bestEdge.ratio * 100)}%`;
      return {
        kind: 'edge' as const,
        pos2D: bestEdge.pos2D,
        label: `${bestEdge.v1Label}${bestEdge.v2Label} (${ratioTag})`,
        edgeId: bestEdge.edgeId,
        v1: bestEdge.v1,
        v2: bestEdge.v2,
        ratio: bestEdge.ratio,
      };
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    // Track exactly one finger (or the primary mouse button) until it ends.
    if (dragStartRef.current || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      az: azimuth,
      el: elevation,
      moved: false,
    };
    if (projectionMode === '3d_interactive') setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const ds = dragStartRef.current;
    if (ds && ds.pointerId !== e.pointerId) return;
    if (ds) {
      const dx = e.clientX - ds.x;
      const dy = e.clientY - ds.y;
      if (Math.hypot(dx, dy) > 4) ds.moved = true;
      if (ds.moved && projectionMode === '3d_interactive') {
        // Scale to the displayed canvas so a similar swipe rotates by the
        // same amount on a phone and on a desktop.
        const width = e.currentTarget.getBoundingClientRect().width || sceneLayout.width;
        const sensitivity = 0.0085 * sceneLayout.width / width;
        onRotate(ds.az - dx * sensitivity, Math.max(-1.15, Math.min(1.15, ds.el + dy * sensitivity)));
        setHoverInfo(null);
        return;
      }
    }
    if (e.pointerType !== 'touch') setHoverInfo(computeNearestHover(getSvgCoords(e)));
  };

  const finishPointer = (e: React.PointerEvent<SVGSVGElement>, cancelled = false) => {
    const ds = dragStartRef.current;
    if (!ds || ds.pointerId !== e.pointerId) return;
    dragStartRef.current = null;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);

    if (!cancelled && !ds.moved && interactiveClickEnabled) {
      // Use the current tap position, not hover state from an earlier render.
      const hit = computeNearestHover(getSvgCoords(e));
      setHoverInfo(e.pointerType === 'touch' ? null : hit);
      if (hit?.kind === 'vertex' && onAddVertexPoint) {
        onAddVertexPoint(hit.vertexId);
      } else if (hit?.kind === 'edge' && onAddPointOnEdge) {
        onAddPointOnEdge(hit.edgeId, hit.v1, hit.v2, hit.ratio);
      }
    }
  };

  const sameSegment3D = (
    p1: Vec3,
    p2: Vec3,
    q1: Vec3,
    q2: Vec3
  ): boolean => {
    const d = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    return (d(p1, q1) < 1e-3 && d(p2, q2) < 1e-3) || (d(p1, q2) < 1e-3 && d(p2, q1) < 1e-3);
  };

  // Compute smart outward label offset from polyhedron center
  const getLabelOffset = (p2D: Vec2, distPx = 17): Vec2 => {
    const dx = p2D.x - sceneLayout.polyCenter2D.x;
    const dy = p2D.y - sceneLayout.polyCenter2D.y;
    const len = Math.hypot(dx, dy) || 1;
    return {
      x: p2D.x + (dx / len) * distPx,
      y: p2D.y + (dy / len) * distPx,
    };
  };

  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* Subtle notebook grid background */}
      <svg
        ref={activeSvgRef}
        viewBox={`0 0 ${sceneLayout.width} ${sceneLayout.height}`}
        className={`w-full h-auto select-none touch-none ${
          projectionMode === '3d_interactive'
            ? isDragging
              ? 'cursor-grabbing'
              : hoverInfo
              ? 'cursor-pointer'
              : 'cursor-grab'
            : hoverInfo
            ? 'cursor-pointer'
            : 'cursor-default'
        }`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e)}
        onPointerCancel={(e) => finishPointer(e, true)}
        onLostPointerCapture={(e) => finishPointer(e, true)}
        onPointerLeave={() => {
          if (!dragStartRef.current) setHoverInfo(null);
        }}
      >
        <defs>
          <pattern id="notebook-grid" width="24" height="24" patternUnits="userSpaceOnUse">
            <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#f1f5f9" strokeWidth="1" />
          </pattern>
          {/* Hatching pattern for school cross-section shading */}
          <pattern
            id="section-hatch"
            width="10"
            height="10"
            patternTransform="rotate(45 0 0)"
            patternUnits="userSpaceOnUse"
          >
            <line x1="0" y1="0" x2="0" y2="10" stroke="#4f46e5" strokeWidth="1.6" strokeOpacity="0.35" />
          </pattern>
        </defs>

        {/* Background */}
        <rect width={sceneLayout.width} height={sceneLayout.height} fill="url(#notebook-grid)" />

        {/* Highlighted faces for current construction step */}
        {polyhedron.faces
          .filter((f) => visibleData.highlightFaces.has(f.id))
          .map((face) => {
            const ptsStr = face.vertices
              .map((vid) => {
                const s = sceneLayout.toScreen(vMap.get(vid)!);
                return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
              })
              .join(' ');
            return (
              <polygon
                key={`hl-${face.id}`}
                points={ptsStr}
                fill="#fef08a"
                fillOpacity="0.28"
                stroke="none"
              />
            );
          })}

        {/* Auxiliary Planes (for line-plane & two-planes intersection tasks) */}
        {visibleData.extraPolygons.map((ep) => {
          const fillHex =
            ep.color === 'emerald' ? '#10b981' : ep.color === 'amber' ? '#f59e0b' : '#6366f1';
          const strokeHex =
            ep.color === 'emerald' ? '#059669' : ep.color === 'amber' ? '#d97706' : '#4f46e5';
          const ptsStr = ep.points
            .map((p) => {
              const s = sceneLayout.toScreen(p);
              return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
            })
            .join(' ');
          return (
            <polygon
              key={ep.id}
              points={ptsStr}
              fill={fillHex}
              fillOpacity="0.16"
              stroke={strokeHex}
              strokeWidth="1.6"
              strokeDasharray="5 4"
            />
          );
        })}

        {/* Final shaded cross-section polygon */}
        {visibleData.showFinalPolygon && sectionResult.sectionPolygon.length >= 3 && (
          <g>
            <polygon
              points={sectionResult.sectionPolygon
                .map((pt) => {
                  const s = sceneLayout.toScreen(pt.pos);
                  return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                })
                .join(' ')}
              fill="#6366f1"
              fillOpacity="0.18"
              stroke="none"
            />
            <polygon
              points={sectionResult.sectionPolygon
                .map((pt) => {
                  const s = sceneLayout.toScreen(pt.pos);
                  return `${s.x.toFixed(1)},${s.y.toFixed(1)}`;
                })
                .join(' ')}
              fill="url(#section-hatch)"
              stroke="none"
            />
          </g>
        )}

        {/* Polyhedron BACK (hidden/dashed) edges */}
        {polyhedron.edges
          .filter((e) => !sceneLayout.edgeVisibility.get(e.id))
          .filter((e) => {
            const p1 = vMap.get(e.v1)!;
            const p2 = vMap.get(e.v2)!;
            return !visibleData.segments.some((seg) => sameSegment3D(p1, p2, seg.p1, seg.p2));
          })
          .map((edge) => {
            const a = sceneLayout.toScreen(vMap.get(edge.v1)!);
            const b = sceneLayout.toScreen(vMap.get(edge.v2)!);
            return (
              <line
                key={`back-${edge.id}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="#64748b"
                strokeWidth="1.8"
                strokeDasharray="6 5"
                strokeLinecap="round"
              />
            );
          })}

        {/* Polyhedron FRONT (visible/solid) edges */}
        {polyhedron.edges
          .filter((e) => sceneLayout.edgeVisibility.get(e.id))
          .filter((e) => {
            const p1 = vMap.get(e.v1)!;
            const p2 = vMap.get(e.v2)!;
            return !visibleData.segments.some((seg) => sameSegment3D(p1, p2, seg.p1, seg.p2));
          })
          .map((edge) => {
            const a = sceneLayout.toScreen(vMap.get(edge.v1)!);
            const b = sceneLayout.toScreen(vMap.get(edge.v2)!);
            return (
              <line
                key={`front-${edge.id}`}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="#1e293b"
                strokeWidth="2.3"
                strokeLinecap="round"
              />
            );
          })}

        {/* Auxiliary extension, trace, given_line & result_line segments */}
        {visibleData.auxLines.map((aux) => {
          const a = sceneLayout.toScreen(aux.from);
          const b = sceneLayout.toScreen(aux.to);
          if (aux.style === 'result_line') {
            return (
              <line
                key={aux.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="#059669"
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            );
          }
          if (aux.style === 'given_line') {
            return (
              <line
                key={aux.id}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke="#dc2626"
                strokeWidth="2.6"
                strokeDasharray="8 4"
                strokeLinecap="round"
              />
            );
          }
          if (aux.style === 'projection') {
            const midX = (a.x + b.x) * 0.5;
            const midY = (a.y + b.y) * 0.5;
            return (
              <g key={aux.id}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="#0284c7"
                  strokeWidth="2.3"
                  strokeDasharray="7 4"
                  strokeLinecap="round"
                />
                {(aux.id.startsWith('par-ref-line-') || aux.id.startsWith('perp-ref-line-')) &&
                  aux.fromLabel &&
                  aux.toLabel && (
                    <text
                      x={midX + 10}
                      y={midY - 8}
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="Georgia, 'Times New Roman', serif"
                      fontStyle="italic"
                      fill="#0369a1"
                      stroke="#ffffff"
                      strokeWidth="3.5"
                      paintOrder="stroke"
                    >
                      {aux.id.startsWith('perp-ref-line-') ? '⊥ ' : '∥ '}
                      {aux.fromLabel}
                      {aux.toLabel}
                    </text>
                  )}
              </g>
            );
          }
          return (
            <line
              key={aux.id}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#d97706"
              strokeWidth="1.6"
              strokeDasharray="4 4"
              strokeLinecap="round"
            />
          );
        })}

        {/* Constructed Section Segments (solid if midpoint lies on ANY front-facing face, dashed otherwise) */}
        {visibleData.segments.map((seg) => {
          const a = sceneLayout.toScreen(seg.p1);
          const b = sceneLayout.toScreen(seg.p2);
          const mid = {
            x: (seg.p1.x + seg.p2.x) * 0.5,
            y: (seg.p1.y + seg.p2.y) * 0.5,
            z: (seg.p1.z + seg.p2.z) * 0.5,
          };
          // A segment is visible on the polyhedron iff at least one front-facing face plane contains BOTH endpoints!
          const isFront =
            sceneLayout.frontFaces.has(seg.faceId) ||
            polyhedron.faces.some((f) => {
              if (!sceneLayout.frontFaces.has(f.id)) return false;
              const n = getFaceNormal(polyhedron, f);
              const f0 = vMap.get(f.vertices[0])!;
              return Math.abs(dot(sub(mid, f0), n)) < 1e-3 &&
                Math.abs(dot(sub(seg.p1, f0), n)) < 1e-3 &&
                Math.abs(dot(sub(seg.p2, f0), n)) < 1e-3;
            });
          return (
            <line
              key={seg.id}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#4f46e5"
              strokeWidth={isFront ? 3.2 : 2.5}
              strokeDasharray={isFront ? undefined : '7 5'}
              strokeLinecap="round"
            />
          );
        })}

        {/* Polyhedron Vertices & Labels */}
        {polyhedron.vertices.map((v) => {
          const s = sceneLayout.toScreen(v.pos);
          const lblPos = getLabelOffset(s, 17);
          // Hide duplicate circle if vertex is also a constructed/given point
          const isSpecialPt = visibleData.points.some((p) => p.label === v.label);
          return (
            <g key={`vert-${v.id}`}>
              {!isSpecialPt && <circle cx={s.x} cy={s.y} r={3.2} fill="#1e293b" />}
              <text
                x={lblPos.x}
                y={lblPos.y}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize="15"
                fontWeight="700"
                fontFamily="Georgia, 'Times New Roman', serif"
                fontStyle="italic"
                fill="#0f172a"
                stroke="#ffffff"
                strokeWidth="3.5"
                paintOrder="stroke"
              >
                {v.label}
              </text>
            </g>
          );
        })}

        {/* Given & Constructed Section/Trace/Result Points */}
        {visibleData.points.map((pt) => {
          const s = sceneLayout.toScreen(pt.pos);
          const isPolyVert = polyhedron.vertices.some((v) => v.label === pt.label);
          const lblPos = getLabelOffset(s, 18);
          const fillColor = pt.isResultTarget
            ? '#059669'
            : pt.isGiven
            ? '#dc2626'
            : pt.isAuxiliary
            ? '#d97706'
            : '#4f46e5';

          return (
            <g key={pt.id}>
              {pt.isResultTarget && (
                <circle
                  cx={s.x}
                  cy={s.y}
                  r={9.5}
                  fill="#10b981"
                  fillOpacity="0.28"
                  stroke="#059669"
                  strokeWidth="1.5"
                />
              )}
              <circle
                cx={s.x}
                cy={s.y}
                r={pt.isResultTarget ? 6.2 : pt.isGiven ? 5.5 : pt.isAuxiliary ? 4.5 : 4.8}
                fill={fillColor}
                stroke="#ffffff"
                strokeWidth="1.8"
              />
              {!isPolyVert && (
                <text
                  x={lblPos.x}
                  y={lblPos.y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize="15"
                  fontWeight="700"
                  fontFamily="Georgia, 'Times New Roman', serif"
                  fontStyle="italic"
                  fill={fillColor}
                  stroke="#ffffff"
                  strokeWidth="4"
                  paintOrder="stroke"
                >
                  {pt.label}
                </text>
              )}
            </g>
          );
        })}

        {/* Interactive Hover Preview Point */}
        {hoverInfo && (
          <g pointerEvents="none">
            <circle
              cx={hoverInfo.pos2D.x}
              cy={hoverInfo.pos2D.y}
              r={7}
              fill="#ef4444"
              fillOpacity="0.25"
              stroke="#dc2626"
              strokeWidth="2"
            />
            <rect
              x={hoverInfo.pos2D.x + 12}
              y={hoverInfo.pos2D.y - 28}
              rx="6"
              width={Math.max(105, hoverInfo.label.length * 8 + 16)}
              height="24"
              fill="#0f172a"
              fillOpacity="0.88"
            />
            <text
              x={hoverInfo.pos2D.x + 20}
              y={hoverInfo.pos2D.y - 16}
              dominantBaseline="central"
              fontSize="12"
              fontWeight="600"
              fill="#ffffff"
            >
              + {hoverInfo.label}
            </text>
          </g>
        )}
      </svg>

      {/* Bottom Legend Bar inside Canvas */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/90 px-4 py-2 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-600" />
            Дано
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-600" />
            След / вспомог.
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-indigo-600" />
            Сечение
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-emerald-600" />
            Искомое пересечение
          </span>
        </div>
        <div className="text-slate-500">
          {projectionMode === '3d_interactive'
            ? 'Тяните мышью для вращения 3D • Клик по ребру ставит точку'
            : 'Школьная проекция (как в тетради) • Клик по ребру ставит точку'}
        </div>
      </div>
    </div>
  );
};
