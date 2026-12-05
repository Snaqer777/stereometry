import {
  GivenElement,
  LinePlaneTaskSpec,
  PointSpec,
  PolyhedronDef,
  PolyhedronType,
  TaskType,
  TwoPlanesTaskSpec,
} from '../types/geometry';
import { findEdgeByVertices, POLYHEDRA } from './polyhedra';

export interface ParseResult {
  polyhedronType: PolyhedronType;
  taskType?: TaskType;
  elements: GivenElement[];
  linePlaneSpec?: LinePlaneTaskSpec;
  twoPlanesSpec?: TwoPlanesTaskSpec;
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
 * validated as an actual edge of `poly`.
 */
function splitEdgeToken(token: string, poly: PolyhedronDef): { v1: string; v2: string; edgeId: string } | null {
  const norm = normalizeVertexToken(token.trim()).toUpperCase();
  const validIds = new Set(poly.vertices.map((v) => v.id));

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

/**
 * Split ANY 2-point token like "AC", "BD1", "MN", "A1K" into two point/vertex identifiers!
 */
function splitTwoPointToken(token: string, knownPointNames: Set<string>): [string, string] | null {
  const norm = normalizeVertexToken(token.trim()).toUpperCase();
  for (let split = 1; split < norm.length; split++) {
    const a = norm.slice(0, split);
    const b = norm.slice(split);
    if (knownPointNames.has(a) && knownPointNames.has(b) && a !== b) {
      return [a, b];
    }
  }
  return null;
}

/**
 * Split a 3-or-4-point plane token like "ABC", "ABCD", "MNK", "A1B1C1", "DBC" into point identifiers!
 */
function splitPlaneToken(token: string, knownPointNames: Set<string>): string[] | null {
  const norm = normalizeVertexToken(token.replace(/[()]/g, '').trim()).toUpperCase();
  const res: string[] = [];
  let i = 0;
  while (i < norm.length) {
    // Prefer 2-char match like A1, B1 first
    if (i + 2 <= norm.length && knownPointNames.has(norm.slice(i, i + 2))) {
      res.push(norm.slice(i, i + 2));
      i += 2;
    } else if (knownPointNames.has(norm.slice(i, i + 1))) {
      res.push(norm.slice(i, i + 1));
      i += 1;
    } else {
      return null;
    }
  }
  return res.length >= 3 ? res : null;
}

function detectPolyhedronType(text: string): PolyhedronType {
  const lower = text.toLowerCase();
  if (lower.includes('шестиугольн') && lower.includes('призм')) return 'hex_prism';
  if (lower.includes('треугольн') && lower.includes('призм')) return 'tri_prism';
  if (lower.includes('четырехугольн') || lower.includes('четырёхугольн') || lower.includes('sabcd') || lower.includes('pabcd') || lower.includes('mabcd')) {
    if (lower.includes('пирамид') || lower.includes('sabcd') || lower.includes('pabcd') || lower.includes('mabcd')) return 'quad_pyramid';
  }
  if (
    lower.includes('тетраэдр') ||
    (lower.includes('треугольн') && lower.includes('пирамид')) ||
    /\b[dspm]abc\b/i.test(text)
  ) {
    return 'tetrahedron';
  }
  if (lower.includes('параллелепипед')) return 'parallelepiped';
  if (lower.includes('куб')) return 'cube';
  if (lower.includes('пирамид')) return 'quad_pyramid';
  if (lower.includes('призм')) return 'tri_prism';
  return 'cube';
}

/**
 * Remaps non-standard pyramid/tetrahedron apex letters in school problem statements:
 * - For tetrahedron (model `DABC`): if problem uses `SABC` or `PABC`, maps every standalone/compound geometric token apex `S`/`P` -> `D`!
 * - For quad_pyramid (model `SABCD`): if problem uses `PABCD` (or `TABCD`), maps every standalone/compound geometric token apex `P`/`T` -> `S`!
 * Uses Unicode-safe boundaries so uppercase Latin tokens (`PA`, `MP`, `PCB`, `BDP`, `P`) are all remapped cleanly without touching Cyrillic words.
 */
function replaceApexLetterInGeometryTokens(src: string, fromApex: string, toApex: string): string {
  // Match any standalone uppercase Latin geometry token (1..6 chars, e.g. "P", "PA", "MP", "PCB", "BDP", "PABCD")
  return src.replace(
    /(?<![A-Za-zА-Яа-яЁё0-9])[A-Z0-9]{1,6}(?![A-Za-zА-Яа-яЁё0-9])/g,
    (tok) => (tok.includes(fromApex) ? tok.split(fromApex).join(toApex) : tok)
  );
}

function remapApexNotation(src: string, polyType: PolyhedronType): string {
  if (polyType === 'tetrahedron') {
    if (/(?<![A-Za-zА-Яа-яЁё0-9])(?:SABC|SA|SB|SC)(?![A-Za-zА-Яа-яЁё0-9])/.test(src) && !/\bDABC\b/.test(src)) {
      return replaceApexLetterInGeometryTokens(src, 'S', 'D');
    }
    if (/(?<![A-Za-zА-Яа-яЁё0-9])(?:PABC|PA|PB|PC)(?![A-Za-zА-Яа-яЁё0-9])/.test(src) && !/\bDABC\b/.test(src)) {
      return replaceApexLetterInGeometryTokens(src, 'P', 'D');
    }
  } else if (polyType === 'quad_pyramid') {
    if (/(?<![A-Za-zА-Яа-яЁё0-9])PABCD(?![A-Za-zА-Яа-яЁё0-9])/.test(src) && !/\bSABCD\b/.test(src)) {
      return replaceApexLetterInGeometryTokens(src, 'P', 'S');
    }
  }
  return src;
}

const DEFAULT_POINT_NAMES = ['M', 'N', 'K', 'P', 'E', 'F', 'T'];

export function parseProblemTextLocal(rawText: string): ParseResult {
  const polyType = detectPolyhedronType(rawText);
  const poly = POLYHEDRA[polyType];
  const validVertexIds = new Set(poly.vertices.map((v) => v.id));

  const elements: GivenElement[] = [];
  const namedPointSpecs = new Map<string, PointSpec>();
  poly.vertices.forEach((v) => {
    namedPointSpecs.set(v.id, { kind: 'vertex', vertexId: v.id, label: v.label });
  });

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
    namedPointSpecs.set(finalLabel, { kind: 'edge', v1, v2, ratio, label: finalLabel });
    recognizedSummary.push(`Точка ${finalLabel} на ребре ${v1}${v2} (${Math.round(ratio * 100)}%)`);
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

  const normalizedChars = rawText
    .replace(/₁/g, '1')
    .replace(/₂/g, '2')
    .replace(/_1/g, '1')
    .replace(/—/g, '-')
    .replace(/–/g, '-');
  const text = remapApexNotation(normalizedChars, polyType);

  // Reusable optional edge-qualifier group ("бокового ребра", "боковых рёбер", "верхних рёбер", "ребра основания", etc.)
  // NOTE: Use (?![A-Za-zА-Яа-я0-9]) instead of \b because JS \b only works on ASCII [A-Za-z0-9_], NOT Cyrillic!
  const EDGE_QUAL =
    '(?:(?:бокового|боковых|боковое|нижнего|нижних|нижнее|верхнего|верхних|верхнее|соседних|противоположных)\\s+)?(?:ребра\\s+|ребро\\s+|рёбра\\s+|рёбер\\s+|ребер\\s+|стороны\\s+|сторону\\s+|сторон\\s+)?(?:основания\\s+)?';
  const NOT_BEFORE_WORD = '(?<![A-Za-zА-Яа-яЁё0-9])';
  const NOT_AFTER_WORD = '(?![A-Za-zА-Яа-яЁё0-9])';

  // 1. Extract all named edge points first (ratios, midpoints, ∈)
  const segRatioRegex = new RegExp(
    `${NOT_BEFORE_WORD}([A-Za-zА-Яа-я]\\d?)\\s*([A-Za-zА-Яа-я])\\s*:\\s*\\2\\s*([A-Za-zА-Яа-я]\\d?)\\s*=\\s*(\\d+)\\s*:\\s*(\\d+)${NOT_AFTER_WORD}`,
    'g'
  );
  let m: RegExpExecArray | null;
  while ((m = segRatioRegex.exec(text)) !== null) {
    const v1 = normalizeVertexToken(m[1]).toUpperCase();
    const ptName = normalizeVertexToken(m[2]).toUpperCase();
    const v2 = normalizeVertexToken(m[3]).toUpperCase();
    const p = parseFloat(m[4]);
    const q = parseFloat(m[5]);
    if (p + q > 0) addEdgePoint(v1, v2, p / (p + q), ptName);
  }

  const dividesRegex = new RegExp(
    `(?:[Тт]очк[аиу]\\s+)?(?:(${NOT_BEFORE_WORD}[A-ZА-Я]${NOT_AFTER_WORD})\\s+)?делит\\s+${EDGE_QUAL}([A-Za-zА-Яа-я0-9]{2,4})\\s+в\\s+отношении\\s+(\\d+)\\s*:\\s*(\\d+)(?:[^.;]*?от\\s+(?:вершины\\s+|точки\\s+)?([A-Za-zА-Яа-я0-9]{1,2}))?`,
    'g'
  );
  while ((m = dividesRegex.exec(text)) !== null) {
    const ptName = m[1];
    const edgeTok = splitEdgeToken(m[2], poly);
    const p = parseFloat(m[3]);
    const q = parseFloat(m[4]);
    const fromV = m[5] ? normalizeVertexToken(m[5]).toUpperCase() : undefined;
    if (edgeTok && p + q > 0) {
      let v1 = edgeTok.v1;
      let v2 = edgeTok.v2;
      if (fromV === v2) [v1, v2] = [v2, v1];
      addEdgePoint(v1, v2, p / (p + q), ptName);
    }
  }

  // Run pluralNamedMidRegex BEFORE singleMidRegex so "M, N и K — середины рёбер PA, PB и PC" pairs all 3 points 1-to-1!
  const pluralNamedMidRegex = new RegExp(
    `(?:[Тт]очк[аи]\\s+)?(${NOT_BEFORE_WORD}[A-ZА-Я](?:\\s*(?:,|и)\\s*[A-ZА-Я])+${NOT_AFTER_WORD})\\s*(?:-|\\s+)?\\s*[Сс]ередин[аы]\\s+${EDGE_QUAL}([A-Za-zА-Яа-я0-9]{2,4}(?:\\s*(?:,|и)\\s*[A-Za-zА-Яа-я0-9]{2,4})+)${NOT_AFTER_WORD}`,
    'g'
  );
  while ((m = pluralNamedMidRegex.exec(text)) !== null) {
    const names = m[1].split(/,|и/).map((s) => s.trim()).filter(Boolean);
    const edgeStrs = m[2].split(/,|и/).map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < Math.min(names.length, edgeStrs.length); i++) {
      const edgeTok = splitEdgeToken(edgeStrs[i], poly);
      if (edgeTok) addEdgePoint(edgeTok.v1, edgeTok.v2, 0.5, names[i]);
    }
  }

  const singleMidRegex = new RegExp(
    `${NOT_BEFORE_WORD}([A-ZА-Я])\\s*(?:-|\\s+это|\\s+есть)?\\s*[Сс]ередин[аыуе]\\s+${EDGE_QUAL}([A-Za-zА-Яа-я0-9]{2,4})${NOT_AFTER_WORD}`,
    'g'
  );
  while ((m = singleMidRegex.exec(text)) !== null) {
    const edgeTok = splitEdgeToken(m[2], poly);
    if (edgeTok) addEdgePoint(edgeTok.v1, edgeTok.v2, 0.5, m[1]);
  }

  const unnamedMidRegex = new RegExp(
    `[Сс]ередин[аыу]\\s+${EDGE_QUAL}([A-Za-zА-Яа-я0-9]{2,4}(?:\\s*(?:,|и)\\s*[A-Za-zА-Яа-я0-9]{2,4})*)${NOT_AFTER_WORD}`,
    'g'
  );
  while ((m = unnamedMidRegex.exec(text)) !== null) {
    const edgeStrs = m[1].split(/,|и/).map((s) => s.trim()).filter(Boolean);
    for (const es of edgeStrs) {
      const edgeTok = splitEdgeToken(es, poly);
      if (edgeTok) addEdgePoint(edgeTok.v1, edgeTok.v2, 0.5);
    }
  }

  const onEdgeRegex =
    /\b([A-Za-zА-Яа-я])\s*(?:∈|принадлежит\s+(?:ребру\s+)?|лежит\s+на\s+(?:ребре\s+)?|на\s+ребре\s+)\s*([A-Za-zА-Яа-я0-9]{2,4})\b/gi;
  while ((m = onEdgeRegex.exec(text)) !== null) {
    if (['а', 'в', 'и'].includes(m[1].toLowerCase()) && m[1] !== m[1].toUpperCase()) continue;
    const edgeTok = splitEdgeToken(m[2], poly);
    if (edgeTok) addEdgePoint(edgeTok.v1, edgeTok.v2, 0.4, m[1]);
  }

  // =========================================================================
  // 2. DETECT TASK TYPE:
  //    A) Line-plane intersection ("точку пересечения прямой XY с плоскостью Z...")
  //    B) Two-planes intersection ("прямую/линию пересечения плоскостей (...) и (...)")
  //    C) Section (including "через прямую/диагональ/ребро XY и точку Z")
  // =========================================================================
  const lower = text.toLowerCase();
  const knownNamesSet = new Set<string>(namedPointSpecs.keys());

  // --- Check A: Line-Plane Intersection ---
  // Supports "прямой", "диагонали", "ребра", "отрезка", "луча" intersecting a plane/face/base!
  const hasLineNoun =
    lower.includes('прям') ||
    lower.includes('диагонал') ||
    lower.includes('ребр') ||
    lower.includes('отрез');
  const hasPlaneNoun =
    lower.includes('плоскост') || lower.includes('гран') || lower.includes('основан');
  const isLinePlaneTask =
    (lower.includes('точк') && lower.includes('пересечен') && hasLineNoun && hasPlaneNoun) ||
    (lower.includes('пересечен') &&
      (lower.includes('прямой') || lower.includes('диагонали') || lower.includes('ребра') || lower.includes('отрезка')) &&
      hasPlaneNoun);

  if (isLinePlaneTask) {
    // Search specifically in the question/intersection clause (after "пересечен") first so we never grab "ребра AD" from the "Дано" setup!
    const interIdx = lower.indexOf('пересечен');
    const interClause = interIdx !== -1 ? text.slice(interIdx) : text;
    const lineMatch =
      /(?:прям(?:ой|ую|ая)|диагонал(?:и|ь|ью)(?:\s+куба|\s+параллелепипеда|\s+грани|\s+призмы)?|ребр(?:а|ом|о)|отрез(?:ка|ок|ком))\s+([A-Za-zА-Яа-я0-9]{2,4})(?![A-Za-zА-Яа-я0-9])/i.exec(
        interClause
      ) ||
      /(?:прям(?:ой|ую|ая)|диагонал(?:и|ь|ью)(?:\s+куба|\s+параллелепипеда|\s+грани|\s+призмы)?)\s+([A-Za-zА-Яа-я0-9]{2,4})(?![A-Za-zА-Яа-я0-9])/i.exec(
        text
      );
    const planeMatch = /(?:плоскост(?:ью|и|ь)|гран(?:ью|и|ь))\s*\(?([A-Za-zА-Яа-я0-9]{3,8})\)?/i.exec(
      interClause
    );

    let linePair = lineMatch ? splitTwoPointToken(lineMatch[1], knownNamesSet) : null;
    if (!linePair) {
      // Try finding any 2-point token right after "пересечения"
      const altLine = /пересечения\s+([A-Za-zА-Яа-я0-9]{2,4})\b/i.exec(text);
      if (altLine) linePair = splitTwoPointToken(altLine[1], knownNamesSet);
    }

    let planeIds: string[] | null = planeMatch ? splitPlaneToken(planeMatch[1], knownNamesSet) : null;
    if (!planeIds && lower.includes('основан')) {
      // Base face of the polyhedron is always `poly.faces[0]`!
      planeIds = poly.faces[0].vertices.slice(0, 3);
    }

    if (linePair && planeIds && planeIds.length >= 3) {
      const lineP1 = namedPointSpecs.get(linePair[0])!;
      const lineP2 = namedPointSpecs.get(linePair[1])!;
      const planePoints = planeIds.slice(0, 3).map((id) => namedPointSpecs.get(id)!);
      const planeLabel = `(${planeIds.join('')})`;
      return {
        polyhedronType: polyType,
        taskType: 'line_plane_intersection',
        elements,
        linePlaneSpec: {
          lineP1,
          lineP2,
          planePoints,
          planeLabel,
        },
        recognizedSummary: [
          `Задача: точка пересечения прямой ${linePair[0]}${linePair[1]} с плоскостью ${planeLabel}`,
        ],
        warnings: [],
      };
    }
  }

  // --- Check B: Two-Planes Intersection ---
  const isTwoPlanesTask =
    (lower.includes('лини') || lower.includes('прям')) &&
    lower.includes('пересечен') &&
    (lower.includes('плоскост') || lower.includes('гран'));

  if (isTwoPlanesTask) {
    // Extract all plane tokens like (ABC), (MNK), ABC, D1MN
    const planeTokens: string[][] = [];
    const planeLabels: string[] = [];
    const plRegex = /(?:плоскост(?:ей|и|ью|ь)?|гран(?:ей|и|ью|ь)?|\()\s*\(?([A-Za-zА-Яа-я0-9]{3,6})\)?(?:\s*(?:и|,|с)\s*\(?([A-Za-zА-Яа-я0-9]{3,6})\)?)?/gi;
    while ((m = plRegex.exec(text)) !== null) {
      for (const rawCand of [m[1], m[2]]) {
        if (!rawCand) continue;
        // Skip polyhedron name itself like ABCDA1B1C1D1 or SABCD or DABC when preceded by "куба"/"тетраэдра"
        const parsedPl = splitPlaneToken(rawCand, knownNamesSet);
        if (parsedPl && parsedPl.length >= 3 && parsedPl.length <= 4) {
          // Make sure it's not the full tetrahedron name "DABC" right after "тетраэдр"
          if (polyType === 'tetrahedron' && rawCand.toUpperCase() === 'DABC') continue;
          const lbl = `(${parsedPl.join('')})`;
          if (!planeLabels.includes(lbl)) {
            planeTokens.push(parsedPl);
            planeLabels.push(lbl);
          }
        }
      }
    }

    if (planeTokens.length === 1 && lower.includes('основан')) {
      planeTokens.push(poly.faces[0].vertices.slice(0, 3));
      planeLabels.push(poly.faces[0].label);
    }

    if (planeTokens.length >= 2) {
      return {
        polyhedronType: polyType,
        taskType: 'planes_intersection',
        elements,
        twoPlanesSpec: {
          plane1Points: planeTokens[0].slice(0, 3).map((id) => namedPointSpecs.get(id)!),
          plane1Label: planeLabels[0],
          plane2Points: planeTokens[1].slice(0, 3).map((id) => namedPointSpecs.get(id)!),
          plane2Label: planeLabels[1],
        },
        recognizedSummary: [
          `Задача: линия пересечения плоскостей ${planeLabels[0]} и ${planeLabels[1]}`,
        ],
        warnings: [],
      };
    }
  }

  // --- Check C: Section given a Line (прямую / диагональ / ребро XY) + Point ---
  // Also handles "содержащей прямую XY", "через пересекающиеся прямые XY и XZ", "через параллельные прямые XY и ZW"
  const givenLineRegex =
    /(?:через\s+|проходящ[а-я]+\s+через\s+|содержащ[а-я]+\s+)(?:пересекающиеся\s+|параллельные\s+)?(?:прямую|прямые|диагональ(?:\s+грани|\s+основания|\s+куба|\s+параллелепипеда)?|диагонали|ребро|рёбра|ребра|отрезок|отрезки)\s+([A-Za-zА-Яа-я0-9]{2,4}(?:\s*(?:и|,)\s*[A-Za-zА-Яа-я0-9]{2,4})*)/gi;
  while ((m = givenLineRegex.exec(text)) !== null) {
    const gTokens = m[1]
      .split(/,|и/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const gt of gTokens) {
      const pair = splitTwoPointToken(gt, knownNamesSet);
      if (pair) {
        const p1 = namedPointSpecs.get(pair[0])!;
        const p2 = namedPointSpecs.get(pair[1])!;
        elements.unshift({
          kind: 'given_line',
          id: `parsed-line-${pair[0]}-${pair[1]}-${elements.length}`,
          p1,
          p2,
          label: `${pair[0]}${pair[1]}`,
        });
        recognizedSummary.push(`Задана прямая ${pair[0]}${pair[1]}`);
      }
    }
  }

  // Perpendicular to a line/diagonal/edge (e.g. "перпендикулярно прямой B1D", "перпендикулярной диагонали BD1", "перпендикулярно ребру AA1")
  const perpLineRegex =
    /перпендикулярн[а-я]+\s+(?:ребру\s+|прямой\s+|диагонали(?:\s+куба|\s+параллелепипеда|\s+грани)?\s+|стороне\s+|отрезку\s+)?([A-Za-zА-Яа-я0-9]{2,4})\b/gi;
  while ((m = perpLineRegex.exec(text)) !== null) {
    const pair = splitTwoPointToken(m[1], knownNamesSet);
    if (pair) {
      const p1 = namedPointSpecs.get(pair[0])!;
      const p2 = namedPointSpecs.get(pair[1])!;
      elements.push({
        kind: 'perpendicular_line',
        id: `parsed-perp-${pair[0]}-${pair[1]}`,
        p1,
        p2,
        label: `${pair[0]}${pair[1]}`,
      });
      recognizedSummary.push(`Перпендикулярно прямой ${pair[0]}${pair[1]}`);
    }
  }

  // Parallel to plane/face (e.g. "параллельно плоскости ABC", "параллельной грани BCC1B1", "параллельно основанию")
  const parallelPlaneRegex =
    /(?:параллельн[а-я]+|∥|\/\/)\s+(?:(?:плоскости|грани)\s*\(?([A-Za-zА-Яа-я0-9]{3,8})\)?|(?:плоскости\s+)?основани[юя]\s*\(?([A-Za-zА-Яа-я0-9]{3,8})?\)?)/gi;
  while ((m = parallelPlaneRegex.exec(text)) !== null) {
    const rawPlTok = m[1] || m[2];
    let plPts: string[] | null = rawPlTok ? splitPlaneToken(rawPlTok, knownNamesSet) : null;
    if (!plPts && lower.includes('основани')) {
      plPts = poly.faces[0].vertices.slice(0, 3);
    }
    if (plPts && plPts.length >= 3) {
      const sp0 = namedPointSpecs.get(plPts[0])!;
      const sp1 = namedPointSpecs.get(plPts[1])!;
      const sp2 = namedPointSpecs.get(plPts[2])!;
      const edge01 = findEdgeByVertices(poly, plPts[0], plPts[1]);
      const edge12 = findEdgeByVertices(poly, plPts[1], plPts[2]);
      elements.push(
        edge01
          ? {
              kind: 'parallel_edge',
              id: `parsed-par-pl1-${edge01.id}`,
              edgeId: edge01.id,
              v1: plPts[0],
              v2: plPts[1],
            }
          : {
              kind: 'parallel_line',
              id: `parsed-par-pl1-${plPts[0]}-${plPts[1]}`,
              p1: sp0,
              p2: sp1,
              label: `${plPts[0]}${plPts[1]}`,
            },
        edge12
          ? {
              kind: 'parallel_edge',
              id: `parsed-par-pl2-${edge12.id}`,
              edgeId: edge12.id,
              v1: plPts[1],
              v2: plPts[2],
            }
          : {
              kind: 'parallel_line',
              id: `parsed-par-pl2-${plPts[0]}-${plPts[2]}`,
              p1: sp0,
              p2: sp2,
              label: `${plPts[0]}${plPts[2]}`,
            }
      );
      recognizedSummary.push(`Параллельно плоскости (${plPts.join('')})`);
    }
  }
  // Supports ALL Russian inflections: "параллельно / параллельной / параллельную / параллельна / ∥ прямой BD1, диагонали AC, рёбрам AB и CC1"
  const parallelRegex =
    /(?:параллельн[а-я]+|∥|\/\/)\s+(?!плоскост|гран|основан)(?:ребру\s+|рёбрам\s+|ребрам\s+|прямой\s+|прямым\s+|диагонали(?:\s+куба|\s+параллелепипеда|\s+грани|\s+основания)?\s+|диагоналям\s+|стороне\s+|отрезку\s+)?([A-Za-zА-Яа-я0-9]{2,4}(?:\s*(?:и|,)\s*[A-Za-zА-Яа-я0-9]{2,4})*)/gi;
  while ((m = parallelRegex.exec(text)) !== null) {
    const lineTokens = m[1]
      .split(/,|и/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const lt of lineTokens) {
      const edgeTok = splitEdgeToken(lt, poly);
      if (edgeTok) {
        elements.push({
          kind: 'parallel_edge',
          id: `parsed-par-${edgeTok.edgeId}-${elements.length}`,
          edgeId: edgeTok.edgeId,
          v1: edgeTok.v1,
          v2: edgeTok.v2,
        });
        recognizedSummary.push(`Параллельно ребру ${edgeTok.v1}${edgeTok.v2}`);
      } else {
        const pair = splitTwoPointToken(lt, knownNamesSet);
        if (pair) {
          const p1 = namedPointSpecs.get(pair[0])!;
          const p2 = namedPointSpecs.get(pair[1])!;
          elements.push({
            kind: 'parallel_line',
            id: `parsed-par-line-${pair[0]}-${pair[1]}-${elements.length}`,
            p1,
            p2,
            label: `${pair[0]}${pair[1]}`,
          });
          recognizedSummary.push(`Параллельно прямой ${pair[0]}${pair[1]}`);
        }
      }
    }
  }

  // Explicit vertices — first strip reference phrases like "от вершины D", "от точки B", "к вершине A", "из вершины S"
  // NOTE: Do NOT use \b before Cyrillic prepositions!
  const textWithoutRefAnchors = text.replace(
    new RegExp(
      `${NOT_BEFORE_WORD}(?:считая\\s+)?(?:от|к|до|из|около|у)\\s+(?:вершин[ыеу]|точк[иеу])\\s+[A-Za-zА-Яа-я0-9]{1,2}${NOT_AFTER_WORD}`,
      'gi'
    ),
    ' '
  );

  const vertexPhraseRegex = new RegExp(
    `(?:вершин[аыуе]|через\\s+точк[иу]|проходит\\s+через|сечение\\s+плоскостью)\\s+([A-Za-zА-Яа-я0-9]{1,2}(?:\\s*(?:,|и)\\s*[A-Za-zА-Яа-я0-9]{1,2})*)${NOT_AFTER_WORD}`,
    'gi'
  );
  while ((m = vertexPhraseRegex.exec(textWithoutRefAnchors)) !== null) {
    const tokens = m[1].split(/,|и/).map((s) => s.trim()).filter(Boolean);
    for (const tok of tokens) {
      if (tok[0] === tok[0].toUpperCase()) {
        const clean = normalizeVertexToken(tok).toUpperCase();
        if (validVertexIds.has(clean)) addVertexPoint(clean);
      }
    }
  }

  const singleVertRegex = new RegExp(
    `(?:вершин[уеыа]|точк[уеа])\\s+([A-ZА-Я]\\d?)${NOT_AFTER_WORD}`,
    'gi'
  );
  while ((m = singleVertRegex.exec(textWithoutRefAnchors)) !== null) {
    const clean = normalizeVertexToken(m[1]).toUpperCase();
    if (validVertexIds.has(clean)) addVertexPoint(clean);
  }

  // Also support compact plane naming like "сечение плоскостью AB1D1" or "сечение (A1BC)" when 3-char token consists of known vertices!
  const compactPlaneSecRegex =
    /сечени[ея]\s+(?:[а-яё]+\s+)?(?:плоскостью\s+)?\(?([A-Za-zА-Яа-я0-9]{3,6})\)?/gi;
  while ((m = compactPlaneSecRegex.exec(textWithoutRefAnchors)) !== null) {
    const plIds = splitPlaneToken(m[1], knownNamesSet);
    if (plIds && plIds.length === 3) {
      for (const pid of plIds) {
        if (validVertexIds.has(pid)) addVertexPoint(pid);
      }
    }
  }

  // Effective degrees of freedom: given_line = 2, perpendicular_line = 2!
  const dof = elements.reduce(
    (acc, el) =>
      acc + (el.kind === 'given_line' || el.kind === 'perpendicular_line' ? 2 : 1),
    0
  );
  if (dof < 3) {
    warnings.push(
      `Автоматически распознано условий: ${dof} из 3. Вы можете подправить точки на чертеже или нажать «ИИ-разбор» для сложной формулировки.`
    );
  }

  return {
    polyhedronType: polyType,
    taskType: 'section',
    elements,
    recognizedSummary,
    warnings,
  };
}
