export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export type PolyhedronType =
  | 'cube'
  | 'parallelepiped'
  | 'tetrahedron'
  | 'quad_pyramid'
  | 'tri_prism'
  | 'hex_prism';

/**
 * Three core 10th-grade stereometry construction task types:
 * 1) `section` — cross-section of a polyhedron by a plane (given 3 points, or a line + point, or parallel edge)
 * 2) `line_plane_intersection` — point of intersection of a line PQ with a plane (face or custom 3-point plane)
 * 3) `planes_intersection` — line of intersection of two planes (alpha & beta)
 */
export type TaskType = 'section' | 'line_plane_intersection' | 'planes_intersection';

export interface PolyhedronVertex {
  id: string;
  label: string;
  pos: Vec3;
}

export interface PolyhedronEdge {
  id: string; // e.g. "A-B"
  v1: string;
  v2: string;
}

export interface PolyhedronFace {
  id: string; // e.g. "ABCD"
  label: string; // e.g. "(ABCD)"
  vertices: string[]; // ordered CCW looking from outside!
}

export interface PolyhedronDef {
  type: PolyhedronType;
  name: string;
  genitiveName: string;
  shortDesc: string;
  vertices: PolyhedronVertex[];
  edges: PolyhedronEdge[];
  faces: PolyhedronFace[];
  defaultCamera: {
    azimuth: number; // radians
    elevation: number; // radians
    obliqueAngle?: number;
    obliqueScale?: number;
  };
}

/**
 * A geometric point reference inside a task specification
 */
export type PointSpec =
  | {
      kind: 'vertex';
      vertexId: string;
      label?: string;
    }
  | {
      kind: 'edge';
      v1: string;
      v2: string;
      ratio: number; // 0..1 from v1 to v2
      label?: string;
    };

/**
 * How a user or parser specifies given elements for a section plane
 * (including "given line + point" via `given_line`!)
 */
export type GivenElement =
  | {
      kind: 'edge_point';
      id: string;
      label: string;
      edgeId: string; // e.g. "A-A1"
      v1: string;
      v2: string;
      ratio: number; // 0 = v1, 0.5 = midpoint, 1 = v2
    }
  | {
      kind: 'vertex_point';
      id: string;
      label: string;
      vertexId: string;
    }
  | {
      kind: 'face_point';
      id: string;
      label: string;
      faceId: string;
      weights: Record<string, number>; // convex combination of face vertices
    }
  | {
      kind: 'parallel_edge';
      id: string;
      edgeId: string;
      v1: string;
      v2: string;
    }
  | {
      kind: 'parallel_line';
      id: string;
      p1: PointSpec;
      p2: PointSpec;
      label?: string; // e.g. "BD1", "AC", "MN"
    }
  | {
      kind: 'perpendicular_line';
      id: string;
      p1: PointSpec;
      p2: PointSpec;
      label?: string; // e.g. "B1D", "AC", "AA1"
    }
  | {
      kind: 'given_line';
      id: string;
      p1: PointSpec;
      p2: PointSpec;
      label?: string; // e.g. "AC" or "MN"
    };

/**
 * Extra specification when taskType === 'line_plane_intersection' or 'planes_intersection'
 */
export interface LinePlaneTaskSpec {
  lineP1: PointSpec;
  lineP2: PointSpec;
  planePoints: PointSpec[]; // 3 or more points defining the target plane (e.g. face [A, B, C] or [M, N, K])
  planeLabel?: string; // e.g. "(ABC)" or "(MNK)"
}

export interface TwoPlanesTaskSpec {
  plane1Points: PointSpec[];
  plane1Label?: string;
  plane2Points: PointSpec[];
  plane2Label?: string;
}

export interface ConstructedPoint {
  id: string;
  label: string;
  pos: Vec3;
  isGiven: boolean;
  isAuxiliary: boolean; // true if outside the polyhedron (trace point on extended edge)
  isResultTarget?: boolean; // true when this point IS the final answer (e.g. X = line ∩ plane)!
  onFaces: string[]; // face IDs whose planes contain this point
  onEdge?: string; // edge ID if on an edge (or its extension)
  isStrictlyOnPolyhedron: boolean;
}

export interface AuxiliaryLine {
  id: string;
  from: Vec3;
  to: Vec3;
  fromLabel?: string;
  toLabel?: string;
  faceId?: string; // face plane in which this line is drawn
  style: 'extension' | 'trace' | 'projection' | 'given_line' | 'result_line';
}

export interface AuxiliaryPolygon {
  id: string;
  points: Vec3[];
  color: 'indigo' | 'emerald' | 'amber';
  label?: string;
}

export interface SectionSegment {
  id: string;
  p1Label: string;
  p2Label: string;
  p1: Vec3;
  p2: Vec3;
  faceId: string;
  colorStyle?: 'primary' | 'secondary' | 'result';
}

export interface ConstructionStep {
  stepNumber: number;
  title: string;
  explanation: string;
  ruleBadge: string;
  addedPoints: ConstructedPoint[];
  addedAuxLines: AuxiliaryLine[];
  addedSectionSegments: SectionSegment[];
  addedPolygons?: AuxiliaryPolygon[];
  highlightFaces?: string[];
  isFinalStep?: boolean;
}

export interface SectionResult {
  success: boolean;
  taskType?: TaskType;
  resultBadgeText?: string; // Custom badge in top bar, e.g. "Точка пересечения: X" or "Линия пересечения: PQ"
  error?: string;
  polyhedron: PolyhedronDef;
  givenDescription: string;
  planeNormal?: Vec3;
  planeD?: number;
  allPoints: ConstructedPoint[];
  sectionPolygon: ConstructedPoint[]; // ordered vertices of the final cross-section polygon (when taskType='section')
  extraPolygons?: AuxiliaryPolygon[];
  sectionSegments: SectionSegment[];
  auxLines: AuxiliaryLine[];
  steps: ConstructionStep[];
  polygonTypeName: string; // "треугольник", "четырёхугольник", etc. or result summary
}

export interface ProblemPreset {
  id: string;
  title: string;
  category: string;
  difficulty: 'Базовый' | 'Средний' | 'Продвинутый';
  problemText: string;
  polyhedronType: PolyhedronType;
  taskType?: TaskType;
  elements: GivenElement[];
  linePlaneSpec?: LinePlaneTaskSpec;
  twoPlanesSpec?: TwoPlanesTaskSpec;
}
