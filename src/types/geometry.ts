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
 * How a user specifies an initial point or direction for the section plane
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
    };

export interface ConstructedPoint {
  id: string;
  label: string;
  pos: Vec3;
  isGiven: boolean;
  isAuxiliary: boolean; // true if outside the polyhedron (trace point on extended edge)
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
  style: 'extension' | 'trace' | 'projection';
}

export interface SectionSegment {
  id: string;
  p1Label: string;
  p2Label: string;
  p1: Vec3;
  p2: Vec3;
  faceId: string;
}

export interface ConstructionStep {
  stepNumber: number;
  title: string;
  explanation: string;
  ruleBadge: string;
  addedPoints: ConstructedPoint[];
  addedAuxLines: AuxiliaryLine[];
  addedSectionSegments: SectionSegment[];
  highlightFaces?: string[];
  isFinalStep?: boolean;
}

export interface SectionResult {
  success: boolean;
  error?: string;
  polyhedron: PolyhedronDef;
  givenDescription: string;
  planeNormal?: Vec3;
  planeD?: number;
  allPoints: ConstructedPoint[];
  sectionPolygon: ConstructedPoint[]; // ordered vertices of the final cross-section polygon
  sectionSegments: SectionSegment[];
  auxLines: AuxiliaryLine[];
  steps: ConstructionStep[];
  polygonTypeName: string; // "треугольник", "четырёхугольник", "пятиугольник", "шестиугольник"
}

export interface ProblemPreset {
  id: string;
  title: string;
  category: string;
  difficulty: 'Базовый' | 'Средний' | 'Продвинутый';
  problemText: string;
  polyhedronType: PolyhedronType;
  elements: GivenElement[];
}
