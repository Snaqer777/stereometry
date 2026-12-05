import { GivenElement, PolyhedronDef, PolyhedronType } from '../types/geometry';
import { findEdgeByVertices, POLYHEDRA } from './polyhedra';

export interface ParseResult {
  polyhedronType: PolyhedronType;
  elements: GivenElement[];
  recognizedSummary: string[];
  warnings: string[];
  frontBottomEdge?: 'AB' | 'AD' | 'BC' | 'CD' | 'other';
}

/**
 * Normalize Cyrillic lookalikes & subscript characters so student input like
 * "А1В1" (Russian letters) or "A₁B₁" becomes standard ASCII "A1B1".
 */
export function normalizeVertexToken(raw: string): string {
  const cyrToLat: Record<string, string> = {
    А: 'A',
    В: 'B',
    С: 'C',
    Е: 'E',
    К: 'K',
    М: 'M',
    Н: 'H',
    О: 'O',
    Р: 'P',
    Т: 'T',
    Х: 'X',
  };
  let res = raw
    .replace(/₁/g, '1')
    .replace(/₂/g, '2')
    .replace(/₃/g, '3')
    .replace(/_1/g, '1');

  res = res
    .split('')
    .map((ch) => {
      const up = ch.toUpperCase();
      return cyrToLat[up] ?? ch;
    })
    .join('');

  return res;
}

/**
 * Split a 2-vertex token like "AA1", "A1B1", "AB", "DC1", "SD" into [v1, v2]
 * validated against `poly`.
 */
function splitEdgeToken(token: string, poly: PolyhedronDef): { v1: string; v2: string; edgeId: string } | null {
  const norm = normalizeVertexToken(token.trim()).toUpperCase();
  const validIds = new Set(poly.vertices.map((v) => v.id));

  // Try all possible splits of string into two vertex IDs
  for (let split = 1; split < norm.length; split++) {
    const a = norm.slice(0, split);
    const b = norm.slice(split);
    if (validIds.has(a) && validIds.has(b)) {
      const edge = findEdgeByVertices(poly, a, b);
      if (edge) {
        return { v1: a, v2: b, edgeId: edge.id };
      }
    }
  }
  return null;
}

function detectPolyhedronType(text: string): PolyhedronType {
  const lower = text.toLowerCase();
  if (lower.includes('шестиугольн') && lower.includes('призм')) return 'hex_prism';
  if (lower.includes('треугольн') && lower.includes('призм')) return 'tri_prism';
  if (lower.includes('четырехугольн') || lower.includes('четырёхугольн') || lower.includes('sabcd')) {
    if (lower.includes('пирамид') || lower.includes('sabcd')) return 'quad_pyramid';
  }
  if (lower.includes('тетраэдр') || (lower.includes('треугольн') && lower.includes('пирамид')) || lower.includes('dabc')) {
    return 'tetrahedron';
  }
  if (lower.includes('параллелепипед')) return 'parallelepiped';
  if (lower.includes('куб')) return 'cube';
  if (lower.includes('пирамид')) return 'quad_pyramid';
  if (lower.includes('призм')) return 'tri_prism';
  return 'cube';
}

const DEFAULT_POINT_NAMES = ['M', 'N', 'K', 'P', 'E', 'F', 'T'];

/**
 * Smart local Russian problem text parser for 10th grade stereometry problems.
 * Understands:
 * - Polyhedron names ("В кубе ABCDA1B1C1D1...", "В тетраэдре DABC...", "В правильной четырехугольной пирамиде SABCD...")
 * - Midpoints ("середина ребра AA1", "точки M и N — середины ребер AB и BC", "середины рёбер A1B1, B1C1 и CC1")
 * - Ratios ("делит ребро BB1 в отношении 1:2, считая от вершины B", "AM : MA1 = 1 : 3")
 * - Vertices ("проходит через вершину D1", "через точки A, C1 и середину...", "через вершины A1, C1 и точку...")
 * - Generic points on edges ("точка M на ребре AB", "M ∈ AB")
 * - Parallelism ("параллельно ребру BC", "параллельно прямой A1C1")
 */
export function parseProblemTextLocal(rawText: string): ParseResult {
  const polyType = detectPolyhedronType(rawText);
  const poly = POLYHEDRA[polyType];
  const validVertexIds = new Set(poly.vertices.map((v) => v.id));

  const elements: GivenElement[] = [];
  const recognizedSummary: string[] = [];
  const warnings: string[] = [];

  let pointNameIdx = 0;
  const usedLabels = new Set<string>(poly.vertices.map((v) => v.id));

  const allocLabel = (preferred?: string): string => {
    if (preferred) {
      const clean = normalizeVertexToken(preferred).toUpperCase();
      if (clean.length <= 2 && !validVertexIds.has(clean)) {
        usedLabels.add(clean);
        return clean;
      }
    }
    while (pointNameIdx < DEFAULT_POINT_NAMES.length) {
      const cand = DEFAULT_POINT_NAMES[pointNameIdx++];
      if (!usedLabels.has(cand)) {
        usedLabels.add(cand);
        return cand;
      }
    }
    return `P${elements.length + 1}`;
  };

  const addEdgePoint = (v1: string, v2: string, ratio: number, label?: string) => {
    const edge = findEdgeByVertices(poly, v1, v2);
    if (!edge) return false;
    // Prevent duplicate on exact same edge & ratio
    const rRelativeToEdge = edge.v1 === v1 ? ratio : 1 - ratio;
    const dup = elements.some(
      (el) =>
        el.kind === 'edge_point' &&
        el.edgeId === edge.id &&
        Math.abs((el.v1 === edge.v1 ? el.ratio : 1 - el.ratio) - rRelativeToEdge) < 0.02
    );
    if (dup) return true;
    const finalLabel = allocLabel(label);
    elements.push({
      kind: 'edge_point',
      id: `parsed-ep-${elements.length}`,
      label: finalLabel,
      edgeId: edge.id,
      v1,
      v2,
      ratio,
    });
    recognizedSummary.push(`Точка ${finalLabel} на ребре ${v1}${v2} (отношение ${Math.round(ratio * 100)}%)`);
    return true;
  };

  const addVertexPoint = (vid: string) => {
    const clean = normalizeVertexToken(vid).toUpperCase();
    if (!validVertexIds.has(clean)) return false;
    if (elements.some((el) => el.kind === 'vertex_point' && el.vertexId === clean)) return true;
    elements.push({
      kind: 'vertex_point',
      id: `parsed-vp-${clean}`,
      label: clean,
      vertexId: clean,
    });
    recognizedSummary.push(`Вершина ${clean}`);
    return true;
  };

  // Normalize subscripts across text while keeping Russian words intact
  const text = rawText
    .replace(/₁/g, '1')
    .replace(/₂/g, '2')
    .replace(/_1/g, '1')
    .replace(/—/g, '-')
    .replace(/–/g, '-');

  // 1. Pattern: "AM : MB = p : q" or "A1M : MB1 = 1 : 2"
  const segRatioRegex = /\b([A-Za-zА-Яа-я]\d?)\s*([A-Za-zА-Яа-я])\s*:\s*\2\s*([A-Za-zА-Яа-я]\d?)\s*=\s*(\d+)\s*:\s*(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = segRatioRegex.exec(text)) !== null) {
    const v1 = normalizeVertexToken(m[1]).toUpperCase();
    const ptName = normalizeVertexToken(m[2]).toUpperCase();
    const v2 = normalizeVertexToken(m[3]).toUpperCase();
    const p = parseFloat(m[4]);
    const q = parseFloat(m[5]);
    if (p + q > 0) {
      addEdgePoint(v1, v2, p / (p + q), ptName);
    }
  }

  // 2. Pattern: "точка M делит ребро AB в отношении p:q (, считая от B)?"
  const dividesRegex =
    /(?:точк[аиу]\s+)?([A-Za-zА-Яа-я])?\s*делит\s+(?:ребро\s+)?([A-Za-zА-Яа-я0-9]{2,4})\s+в\s+отношении\s+(\d+)\s*:\s*(\d+)(?:[^.;]*?от\s+(?:вершины\s+|точки\s+)?([A-Za-zА-Яа-я0-9]{1,2}))?/gi;
  while ((m = dividesRegex.exec(text)) !== null) {
    const ptName = m[1];
    const edgeTok = splitEdgeToken(m[2], poly);
    const p = parseFloat(m[3]);
    const q = parseFloat(m[4]);
    const fromV = m[5] ? normalizeVertexToken(m[5]).toUpperCase() : undefined;
    if (edgeTok && p + q > 0) {
      let v1 = edgeTok.v1;
      let v2 = edgeTok.v2;
      if (fromV === v2) {
        [v1, v2] = [v2, v1];
      }
      addEdgePoint(v1, v2, p / (p + q), ptName);
    }
  }

  // 3. Pattern:Named midpoints, e.g. "M - середина AA1", "M — середина ребра AB"
  const singleMidRegex =
    /\b([A-Za-zА-Яа-я])\s*(?:-|\s+это|\s+есть)?\s*середин[аыуе]\s+(?:ребра\s+|стороны\s+)?([A-Za-zА-Яа-я0-9]{2,4})\b/gi;
  while ((m = singleMidRegex.exec(text)) !== null) {
    const ptName = m[1];
    const edgeTok = splitEdgeToken(m[2], poly);
    if (edgeTok) {
      addEdgePoint(edgeTok.v1, edgeTok.v2, 0.5, ptName);
    }
  }

  // 4. Pattern: Plural named midpoints, e.g. "точки M, N и K - середины ребер AB, BC и DD1" or "M и N - середины AB и BC"
  const pluralNamedMidRegex =
    /(?:точк[аи]\s+)?([A-Za-zА-Яа-я](?:\s*(?:,|и)\s*[A-Za-zА-Яа-я])+)\s*(?:-|\s+)?\s*середин[аы]\s+(?:ребер\s+|рёбер\s+|сторон\s+)?([A-Za-zА-Яа-я0-9]{2,4}(?:\s*(?:,|и)\s*[A-Za-zА-Яа-я0-9]{2,4})+)/gi;
  while ((m = pluralNamedMidRegex.exec(text)) !== null) {
    const names = m[1]
      .split(/,|и/)
      .map((s) => s.trim())
      .filter(Boolean);
    const edgeStrs = m[2]
      .split(/,|и/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (let i = 0; i < Math.min(names.length, edgeStrs.length); i++) {
      const edgeTok = splitEdgeToken(edgeStrs[i], poly);
      if (edgeTok) {
        addEdgePoint(edgeTok.v1, edgeTok.v2, 0.5, names[i]);
      }
    }
  }

  // 5. Pattern: Unnamed midpoints, e.g. "через середины ребер AB, BC и CC1" or "через середину ребра AA1"
  const unnamedMidRegex =
    /середин[аыу]\s+(?:ребра\s+|рёбер\s+|ребер\s+|стороны\s+|сторон\s+)?([A-Za-zА-Яа-я0-9]{2,4}(?:\s*(?:,|и)\s*[A-Za-zА-Яа-я0-9]{2,4})*)/gi;
  while ((m = unnamedMidRegex.exec(text)) !== null) {
    const edgeStrs = m[1]
      .split(/,|и/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const es of edgeStrs) {
      const edgeTok = splitEdgeToken(es, poly);
      if (edgeTok) {
        addEdgePoint(edgeTok.v1, edgeTok.v2, 0.5);
      }
    }
  }

  // 6. Pattern: "точка M ∈ AB" or "точка M принадлежит ребру AB" or "точка M на ребре AB"
  const onEdgeRegex =
    /\b([A-Za-zА-Яа-я])\s*(?:∈|принадлежит\s+(?:ребру\s+)?|лежит\s+на\s+(?:ребре\s+)?|на\s+ребре\s+)\s*([A-Za-zА-Яа-я0-9]{2,4})\b/gi;
  while ((m = onEdgeRegex.exec(text)) !== null) {
    const ptName = m[1];
    if (ptName.toLowerCase() === 'а' || ptName.toLowerCase() === 'в' || ptName.toLowerCase() === 'и') {
      // Check if uppercase in original text
      if (m[1] !== m[1].toUpperCase()) continue;
    }
    const edgeTok = splitEdgeToken(m[2], poly);
    if (edgeTok) {
      addEdgePoint(edgeTok.v1, edgeTok.v2, 0.4, ptName);
    }
  }

  // 7. Pattern: Parallel to edge "параллельно ребру AB" / "параллельно прямой BC"
  const parallelRegex = /параллельн[оаы]\s+(?:ребру\s+|прямой\s+|стороне\s+)?([A-Za-zА-Яа-я0-9]{2,4})\b/gi;
  while ((m = parallelRegex.exec(text)) !== null) {
    const edgeTok = splitEdgeToken(m[1], poly);
    if (edgeTok) {
      elements.push({
        kind: 'parallel_edge',
        id: `parsed-par-${edgeTok.edgeId}`,
        edgeId: edgeTok.edgeId,
        v1: edgeTok.v1,
        v2: edgeTok.v2,
      });
      recognizedSummary.push(`Параллельно ребру ${edgeTok.v1}${edgeTok.v2}`);
    }
  }

  // 8. Pattern: Explicit vertices "вершин[уыа] A, C1 и D1" or "через точки A1, B и C1"
  const vertexPhraseRegex =
    /(?:вершин[аыуе]|через\s+точк[иу]|проходит\s+через)\s+([A-Za-zА-Яа-я0-9]{1,2}(?:\s*(?:,|и)\s*[A-Za-zА-Яа-я0-9]{1,2})*)/gi;
  while ((m = vertexPhraseRegex.exec(text)) !== null) {
    const tokens = m[1]
      .split(/,|и/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const tok of tokens) {
      // Only treat uppercase tokens as vertex names (avoid Russian prepositions like "а", "в", "с")
      if (tok[0] === tok[0].toUpperCase()) {
        const clean = normalizeVertexToken(tok).toUpperCase();
        if (validVertexIds.has(clean)) {
          addVertexPoint(clean);
        }
      }
    }
  }

  // Also check "и вершину D1" / "и точку A1" anywhere in text
  const singleVertRegex = /(?:вершин[уеыа]|точк[уеа])\s+([A-ZА-Я]\d?)\b/g;
  while ((m = singleVertRegex.exec(text)) !== null) {
    const clean = normalizeVertexToken(m[1]).toUpperCase();
    if (validVertexIds.has(clean)) {
      addVertexPoint(clean);
    }
  }

  if (elements.length < 3) {
    warnings.push(
      `Автоматически распознано элементов: ${elements.length} из 3. Вы можете подправить или добавить недостающие точки прямо на чертеже.`
    );
  }

  return {
    polyhedronType: polyType,
    elements,
    recognizedSummary,
    warnings,
  };
}
