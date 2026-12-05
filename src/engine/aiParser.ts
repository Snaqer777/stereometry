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
import { normalizeVertexToken, parseProblemTextLocal, ParseResult } from './textParser';

const STORAGE_KEY = 'stereometry_gemini_api_key';

export function getSavedGeminiKey(): string {
  const envKey = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_GEMINI_API_KEY;
  if (envKey && envKey.trim().length > 10) return envKey.trim();
  try {
    return localStorage.getItem(STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveGeminiKey(key: string): void {
  try {
    if (!key.trim()) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, key.trim());
  } catch {
    // ignore storage errors
  }
}

const SYSTEM_INSTRUCTION = `Ты — высокоточный математический и визуальный парсер стереометрических задач 10 класса.
Твоя задача — перевести текст условия задачи И/ИЛИ изображение готового чертежа в строгий JSON (ОБЪЕДИНЯЯ данные с картинки и из текста условия!).

АВТОМАТИЧЕСКОЕ ОПРЕДЕЛЕНИЕ ТИПА ЗАДАЧИ ("taskType"):
1. "section" (по умолчанию) — построить сечение многогранника плоскостью. В массив "points" включаются ВСЕ условия, задающие секущую плоскость:
   - Вершина: { "kind": "vertex", "vertexId": "A" }
   - Точка на ребре: { "kind": "edge", "label": "M", "v1": "A1", "v2": "D1", "ratio": 0.5 }
   - Секущая плоскость ПРОХОДИТ ЧЕРЕЗ прямую/диагональ/отрезок: { "kind": "given_line", "p1": <PointSpec>, "p2": <PointSpec>, "label": "AC" }
   - Секущая плоскость ПАРАЛЛЕЛЬНА любой прямой, диагонали (например BD1, AC, B1C, MN) или ребру:
     { "kind": "parallel_line", "p1": <PointSpec>, "p2": <PointSpec>, "label": "BD1" }
     (если параллельна ДВУМ прямым или ПЛОСКОСТИ, например плоскости (AB1D1), передай ДВА объекта "parallel_line" для двух прямых этой плоскости!).
   - Секущая плоскость ПЕРПЕНДИКУЛЯРНА прямой/диагонали/ребру (например B1D, AC, AA1):
     { "kind": "perpendicular_line", "p1": <PointSpec>, "p2": <PointSpec>, "label": "B1D" }
   ОСОБО ВАЖНО ДЛЯ КОМБИНИРОВАННЫХ ЗАДАЧ (текст + чертёж):
   Если на чертеже отмечены 2 точки (например, M на A1D1 и N на B1C1), а в тексте написано «параллельно прямой BD1» — ты ОБЯЗАН вернуть в массиве "points" ОБЕ точки M, N И условие параллельности { "kind": "parallel_line", "p1": { "kind": "vertex", "vertexId": "B" }, "p2": { "kind": "vertex", "vertexId": "D1" }, "label": "BD1" }!

2. "line_plane_intersection" — если просят найти ТОЧКУ ПЕРЕСЕЧЕНИЯ ПРЯМОЙ С ПЛОСКОСТЬЮ! Заполни "linePlaneSpec": { "lineP1": <PointSpec>, "lineP2": <PointSpec>, "planePoints": [<PointSpec>, <PointSpec>, <PointSpec>], "planeLabel": "(ABC)" }.

3. "planes_intersection" — если просят найти ЛИНИЮ ПЕРЕСЕЧЕНИЯ ДВУХ ПЛОСКОСТЕЙ! Заполни "twoPlanesSpec": { "plane1Points": [...], "plane1Label": "(MNK)", "plane2Points": [...], "plane2Label": "(ABC)" }.

Формат <PointSpec>:
- Вершина многогранника: { "kind": "vertex", "vertexId": "B" }
- Точка на ребре v1-v2: { "kind": "edge", "label": "M", "v1": "A", "v2": "A1", "ratio": 0.5 }

КРИТИЧЕСКИ ВАЖНЫЕ ПРАВИЛА ДЛЯ ИЗОБРАЖЕНИЙ ЧЕРТЕЖЕЙ:
1. На готовых чертежах все вершины каркаса отмечены обычными ЧЁРНЫМИ точками, а заданные точки ВЫДЕЛЕНЫ ЦВЕТОМ (красным, розовым, малиновым, синим, зелёным, оранжевым) или бирками [#1], [#2], [#3]!
2. ОСОБО ВНИМАТЕЛЬНО ОПРЕДЕЛЯЙ РЕБРО, НА КОТОРОМ ЛЕЖИТ КАЖДАЯ ТОЧКА:
   Проследи отрезок ребра прямо до ДВУХ ЧЁРНЫХ ВЕРШИН на его концах!
   Внимание на верхней грани A1B1C1D1:
   - ГОРИЗОНТАЛЬНЫЕ рёбра на рисунке — переднее A1B1 и заднее горизонтальное D1C1 (между D1 и C1)!
   - НАКЛОННЫЕ (косые под углом) рёбра — левое косое A1D1 и правое косое B1C1!
   НИКОГДА не путай горизонтальное ребро D1C1 с косым ребром B1C1! Если точка (например N) стоит на верхнем горизонтальном ребре между D1 и C1, обязательно пиши "v1": "D1", "v2": "C1"!
3. Если цветным кружком выделена САМА ВЕРШИНА (например, A, D, B1), запиши { "kind": "vertex", "vertexId": "A" }. Обычные чёрные невыделенные вершины НЕ записывай!
4. ТОЧНОЕ РАССТОЯНИЕ ТОЧКИ ОТ БЛИЖАЙШЕЙ ВЕРШИНЫ ("ratio"):
   Поле "ratio" (от 0.05 до 0.95) — доля расстояния ОТ "v1" К "v2"! Используй точные проценты из подсказки детектора маркеров: если точка N на ребре D1C1 стоит близко к правой вершине C1 (~25% от C1), то при "v1": "D1", "v2": "C1" её "ratio" = 0.75 (НЕ ставь 0.5, если точка визуально смещена к одной из вершин!).
5. Поле "frontBottomEdge" для куба, параллелепипеда и четырёхугольной пирамиды: "AB" (спереди ребро AB) или "AD" (спереди ребро AD).

Допустимые типы многогранников ("polyhedronType"):
"cube", "parallelepiped", "tetrahedron", "quad_pyramid", "tri_prism", "hex_prism".

Верни ТОЛЬКО валидный JSON (без markdown):
{
  "polyhedronType": "cube" | "parallelepiped" | "tetrahedron" | "quad_pyramid" | "tri_prism" | "hex_prism",
  "taskType": "section" | "line_plane_intersection" | "planes_intersection",
  "frontBottomEdge": "AB" | "AD" | "BC" | "CD" | "other",
  "points": [ ... ],
  "linePlaneSpec": { ... },
  "twoPlanesSpec": { ... },
  "notes": "Краткое пояснение на русском языке"
}
Все индексы пиши обычной цифрой 1 латиницей (A1, B1, C1, D1).`;

interface RawAIPointSpec {
  kind: 'vertex' | 'edge';
  vertexId?: string;
  label?: string;
  v1?: string;
  v2?: string;
  ratio?: number;
}

interface RawAIPoint {
  kind:
    | 'vertex'
    | 'edge'
    | 'parallel_edge'
    | 'parallel_line'
    | 'perpendicular_line'
    | 'given_line';
  vertexId?: string;
  label?: string;
  v1?: string;
  v2?: string;
  ratio?: number;
  p1?: RawAIPointSpec | string;
  p2?: RawAIPointSpec | string;
}

interface RawAIResponse {
  polyhedronType?: PolyhedronType;
  taskType?: TaskType;
  frontBottomEdge?: 'AB' | 'AD' | 'BC' | 'CD' | 'other';
  points?: RawAIPoint[];
  linePlaneSpec?: {
    lineP1?: RawAIPointSpec;
    lineP2?: RawAIPointSpec;
    planePoints?: RawAIPointSpec[];
    planeLabel?: string;
  };
  twoPlanesSpec?: {
    plane1Points?: RawAIPointSpec[];
    plane1Label?: string;
    plane2Points?: RawAIPointSpec[];
    plane2Label?: string;
  };
  notes?: string;
}

function normalizeRawPointSpec(
  raw: RawAIPointSpec | string | undefined,
  poly: PolyhedronDef,
  knownPointsByLabel?: Map<string, PointSpec>
): PointSpec | null {
  if (!raw) return null;
  const validVerts = new Set(poly.vertices.map((v) => v.id));

  // If AI passed a bare string like "B" or "D1" or "M"!
  if (typeof raw === 'string') {
    const clean = normalizeVertexToken(raw).toUpperCase();
    if (validVerts.has(clean)) {
      return { kind: 'vertex', vertexId: clean };
    }
    if (knownPointsByLabel?.has(clean)) {
      return knownPointsByLabel.get(clean)!;
    }
    return null;
  }

  // If AI omitted `kind` or passed `vertexId` directly
  if ((raw.kind === 'vertex' || (!raw.kind && raw.vertexId)) && raw.vertexId) {
    const vid = normalizeVertexToken(raw.vertexId).toUpperCase();
    if (validVerts.has(vid)) {
      return { kind: 'vertex', vertexId: vid };
    }
    if (knownPointsByLabel?.has(vid)) {
      return knownPointsByLabel.get(vid)!;
    }
  } else if ((raw.kind === 'edge' || (!raw.kind && raw.v1 && raw.v2)) && raw.v1 && raw.v2) {
    const v1 = normalizeVertexToken(raw.v1).toUpperCase();
    const v2 = normalizeVertexToken(raw.v2).toUpperCase();
    const edge = findEdgeByVertices(poly, v1, v2);
    if (edge) {
      const r = Math.max(0.05, Math.min(0.95, Number(raw.ratio ?? 0.5)));
      const cleanR = Math.abs(r - 0.5) <= 0.04 ? 0.5 : r;
      const lbl = raw.label ? normalizeVertexToken(raw.label).toUpperCase() : undefined;
      return { kind: 'edge', v1, v2, ratio: cleanR, label: lbl };
    }
  }
  return null;
}

function convertAIResponse(raw: RawAIResponse, problemText?: string): ParseResult {
  const validTypes: PolyhedronType[] = [
    'cube',
    'parallelepiped',
    'tetrahedron',
    'quad_pyramid',
    'tri_prism',
    'hex_prism',
  ];
  let polyType: PolyhedronType =
    raw.polyhedronType && validTypes.includes(raw.polyhedronType) ? raw.polyhedronType : 'cube';

  // If user also wrote explicit problemText, parse it locally too so we NEVER lose constraints like "параллельно прямой BD1" or taskType!
  const localHint = problemText && problemText.trim() ? parseProblemTextLocal(problemText) : null;
  if (localHint && !raw.polyhedronType) {
    polyType = localHint.polyhedronType;
  }

  const poly = POLYHEDRA[polyType];
  const validVerts = new Set(poly.vertices.map((v) => v.id));

  const elements: GivenElement[] = [];
  const recognizedSummary: string[] = [];
  const warnings: string[] = [];

  if (raw.notes) {
    recognizedSummary.push(raw.notes);
  }

  // Handle line-plane intersection task
  if (raw.taskType === 'line_plane_intersection' && raw.linePlaneSpec) {
    const lp1 = normalizeRawPointSpec(raw.linePlaneSpec.lineP1, poly);
    const lp2 = normalizeRawPointSpec(raw.linePlaneSpec.lineP2, poly);
    const pPts = (raw.linePlaneSpec.planePoints || [])
      .map((p) => normalizeRawPointSpec(p, poly))
      .filter((x): x is PointSpec => Boolean(x));

    if (lp1 && lp2 && pPts.length >= 3) {
      const linePlaneSpec: LinePlaneTaskSpec = {
        lineP1: lp1,
        lineP2: lp2,
        planePoints: pPts,
        planeLabel: raw.linePlaneSpec.planeLabel,
      };
      return {
        polyhedronType: polyType,
        taskType: 'line_plane_intersection',
        elements: [],
        linePlaneSpec,
        recognizedSummary,
        warnings,
        frontBottomEdge: raw.frontBottomEdge,
      };
    }
  }

  // Handle two-planes intersection task
  if (raw.taskType === 'planes_intersection' && raw.twoPlanesSpec) {
    const p1Pts = (raw.twoPlanesSpec.plane1Points || [])
      .map((p) => normalizeRawPointSpec(p, poly))
      .filter((x): x is PointSpec => Boolean(x));
    const p2Pts = (raw.twoPlanesSpec.plane2Points || [])
      .map((p) => normalizeRawPointSpec(p, poly))
      .filter((x): x is PointSpec => Boolean(x));

    if (p1Pts.length >= 3 && p2Pts.length >= 3) {
      const twoPlanesSpec: TwoPlanesTaskSpec = {
        plane1Points: p1Pts,
        plane1Label: raw.twoPlanesSpec.plane1Label,
        plane2Points: p2Pts,
        plane2Label: raw.twoPlanesSpec.plane2Label,
      };
      return {
        polyhedronType: polyType,
        taskType: 'planes_intersection',
        elements: [],
        twoPlanesSpec,
        recognizedSummary,
        warnings,
        frontBottomEdge: raw.frontBottomEdge,
      };
    }
  }

  // Build lookup of known vertices + image-detected edge points FIRST so line specs can reference M, N, etc.
  const knownByLabel = new Map<string, PointSpec>();
  for (const v of poly.vertices) {
    knownByLabel.set(v.id.toUpperCase(), { kind: 'vertex', vertexId: v.id });
  }

  // Pass 1: Extract vertex and edge points first!
  for (const pt of raw.points || []) {
    if (pt.kind === 'vertex' && pt.vertexId) {
      const vid = normalizeVertexToken(pt.vertexId).toUpperCase();
      if (validVerts.has(vid)) {
        const vObj = poly.vertices.find((v) => v.id === vid);
        elements.push({
          kind: 'vertex_point',
          id: `ai-vp-${vid}-${elements.length}`,
          label: vObj ? vObj.label : vid,
          vertexId: vid,
        });
        recognizedSummary.push(`Вершина ${vObj ? vObj.label : vid}`);
      }
    } else if (pt.kind === 'edge' && pt.v1 && pt.v2) {
      const v1 = normalizeVertexToken(pt.v1).toUpperCase();
      const v2 = normalizeVertexToken(pt.v2).toUpperCase();
      const edge = findEdgeByVertices(poly, v1, v2);
      if (edge) {
        const ratio = Math.max(0.05, Math.min(0.95, Number(pt.ratio ?? 0.5)));
        const cleanRatio = Math.abs(ratio - 0.5) <= 0.03 ? 0.5 : +ratio.toFixed(2);
        const lbl = pt.label ? normalizeVertexToken(pt.label).toUpperCase() : `M${elements.length + 1}`;
        elements.push({
          kind: 'edge_point',
          id: `ai-ep-${lbl}-${elements.length}`,
          label: lbl,
          edgeId: edge.id,
          v1,
          v2,
          ratio: cleanRatio,
        });
        knownByLabel.set(lbl.toUpperCase(), {
          kind: 'edge',
          v1,
          v2,
          ratio: cleanRatio,
          label: lbl,
        });
        recognizedSummary.push(`Точка ${lbl} на ребре ${v1}${v2} (${Math.round(cleanRatio * 100)}%)`);
      } else {
        warnings.push(`Ребро ${v1}${v2} не найдено в выбранном многограннике.`);
      }
    }
  }

  // Helper to resolve a two-point line from ANY AI representation (p1+p2, v1+v2, or label="BD1")!
  const resolveAILinePair = (pt: RawAIPoint): { sp1: PointSpec; sp2: PointSpec; lbl: string } | null => {
    const sp1 = normalizeRawPointSpec(pt.p1, poly, knownByLabel);
    const sp2 = normalizeRawPointSpec(pt.p2, poly, knownByLabel);
    if (sp1 && sp2) {
      return { sp1, sp2, lbl: pt.label || '' };
    }
    if (pt.v1 && pt.v2) {
      const k1 = normalizeVertexToken(pt.v1).toUpperCase();
      const k2 = normalizeVertexToken(pt.v2).toUpperCase();
      if (knownByLabel.has(k1) && knownByLabel.has(k2) && k1 !== k2) {
        return { sp1: knownByLabel.get(k1)!, sp2: knownByLabel.get(k2)!, lbl: pt.label || `${k1}${k2}` };
      }
    }
    if (pt.label) {
      const cleanLbl = normalizeVertexToken(pt.label).toUpperCase();
      for (let s = 1; s < cleanLbl.length; s++) {
        const left = cleanLbl.slice(0, s);
        const right = cleanLbl.slice(s);
        if (knownByLabel.has(left) && knownByLabel.has(right) && left !== right) {
          return { sp1: knownByLabel.get(left)!, sp2: knownByLabel.get(right)!, lbl: `${left}${right}` };
        }
      }
    }
    return null;
  };

  // Pass 2: Extract line constraints (given_line, parallel_line, parallel_edge, perpendicular_line)!
  for (const pt of raw.points || []) {
    if (pt.kind === 'given_line') {
      const pair = resolveAILinePair(pt);
      if (pair) {
        elements.unshift({
          kind: 'given_line',
          id: `ai-gl-${elements.length}`,
          p1: pair.sp1,
          p2: pair.sp2,
          label: pair.lbl || undefined,
        });
        recognizedSummary.push(`Прямая ${pair.lbl}`.trim());
      }
    } else if (pt.kind === 'parallel_line') {
      const pair = resolveAILinePair(pt);
      if (pair) {
        elements.push({
          kind: 'parallel_line',
          id: `ai-pl-${elements.length}`,
          p1: pair.sp1,
          p2: pair.sp2,
          label: pair.lbl || undefined,
        });
        recognizedSummary.push(`Параллельно прямой ${pair.lbl}`.trim());
      }
    } else if (pt.kind === 'perpendicular_line') {
      const pair = resolveAILinePair(pt);
      if (pair) {
        elements.push({
          kind: 'perpendicular_line',
          id: `ai-perp-${elements.length}`,
          p1: pair.sp1,
          p2: pair.sp2,
          label: pair.lbl || undefined,
        });
        recognizedSummary.push(`Перпендикулярно прямой ${pair.lbl}`.trim());
      }
    } else if (pt.kind === 'parallel_edge' && pt.v1 && pt.v2) {
      const v1 = normalizeVertexToken(pt.v1).toUpperCase();
      const v2 = normalizeVertexToken(pt.v2).toUpperCase();
      const edge = findEdgeByVertices(poly, v1, v2);
      if (edge) {
        elements.push({
          kind: 'parallel_edge',
          id: `ai-par-${edge.id}-${elements.length}`,
          edgeId: edge.id,
          v1,
          v2,
        });
        recognizedSummary.push(`Параллельно ребру ${v1}${v2}`);
      } else {
        const pair = resolveAILinePair(pt);
        if (pair) {
          elements.push({
            kind: 'parallel_line',
            id: `ai-par-diag-${elements.length}`,
            p1: pair.sp1,
            p2: pair.sp2,
            label: pair.lbl || `${v1}${v2}`,
          });
          recognizedSummary.push(`Параллельно прямой ${v1}${v2}`);
        }
      }
    }
  }

  // Pass 3: Guaranteed local-NLP merge when `problemText` is provided alongside the image!
  if (localHint) {
    if (localHint.taskType === 'line_plane_intersection' && localHint.linePlaneSpec) {
      return {
        ...localHint,
        polyhedronType: polyType,
        frontBottomEdge: raw.frontBottomEdge,
      };
    }
    if (localHint.taskType === 'planes_intersection' && localHint.twoPlanesSpec) {
      return {
        ...localHint,
        polyhedronType: polyType,
        frontBottomEdge: raw.frontBottomEdge,
      };
    }

    // Re-parse localHint against `polyType` if AI's polyhedronType differed from text's default!
    const alignedLocal =
      localHint.polyhedronType === polyType
        ? localHint
        : problemText
        ? parseProblemTextLocal(`${POLYHEDRA[polyType].name}. ${problemText}`)
        : localHint;

    const hasAnyParallel = elements.some(
      (e) => e.kind === 'parallel_edge' || e.kind === 'parallel_line'
    );
    const hasPerp = elements.some((e) => e.kind === 'perpendicular_line');
    const hasGivenLine = elements.some((e) => e.kind === 'given_line');

    for (const locEl of alignedLocal.elements) {
      if ((locEl.kind === 'parallel_edge' || locEl.kind === 'parallel_line') && !hasAnyParallel) {
        elements.push(locEl);
        recognizedSummary.push(
          locEl.kind === 'parallel_line'
            ? `Параллельно прямой ${locEl.label || ''}`.trim()
            : `Параллельно ребру ${locEl.v1}${locEl.v2}`
        );
      } else if (locEl.kind === 'perpendicular_line' && !hasPerp) {
        elements.push(locEl);
        recognizedSummary.push(`Перпендикулярно прямой ${locEl.label || ''}`.trim());
      } else if (locEl.kind === 'given_line' && !hasGivenLine) {
        elements.unshift(locEl);
        recognizedSummary.push(`Прямая ${locEl.label || ''}`.trim());
      } else if (
        locEl.kind === 'vertex_point' &&
        !elements.some((e) => e.kind === 'vertex_point' && e.vertexId === locEl.vertexId) &&
        elements.reduce(
          (a, e) => a + (e.kind === 'given_line' || e.kind === 'perpendicular_line' ? 2 : 1),
          0
        ) < 3
      ) {
        elements.push(locEl);
        recognizedSummary.push(`Вершина ${locEl.label}`);
      }
    }

    // Also support "параллельно прямой MK" / "через прямую MK" where M or K was detected ONLY on the image!
    if (
      !elements.some((e) => e.kind === 'parallel_edge' || e.kind === 'parallel_line') &&
      problemText
    ) {
      const cleanTxt = problemText.replace(/₁/g, '1').replace(/_1/g, '1');
      const pm =
        /(?:параллельн[а-я]+|∥|\/\/)\s+(?:ребру\s+|прямой\s+|диагонали\s+|стороне\s+|отрезку\s+)?([A-Za-zА-Яа-я0-9]{2,4})\b/i.exec(
          cleanTxt
        );
      if (pm) {
        const rawTok = normalizeVertexToken(pm[1]).toUpperCase();
        for (let s = 1; s < rawTok.length; s++) {
          const left = rawTok.slice(0, s);
          const right = rawTok.slice(s);
          if (knownByLabel.has(left) && knownByLabel.has(right) && left !== right) {
            elements.push({
              kind: 'parallel_line',
              id: `merged-par-${left}-${right}`,
              p1: knownByLabel.get(left)!,
              p2: knownByLabel.get(right)!,
              label: `${left}${right}`,
            });
            recognizedSummary.push(`Параллельно прямой ${left}${right}`);
            break;
          }
        }
      }
    }
  }

  const dof = elements.reduce(
    (acc, el) => acc + (el.kind === 'given_line' || el.kind === 'perpendicular_line' ? 2 : 1),
    0
  );
  if (dof < 3) {
    warnings.push('Распознано меньше 3 условий. Проверьте и при необходимости добавьте точку на чертеже.');
  }

  return {
    polyhedronType: polyType,
    taskType: 'section',
    elements,
    recognizedSummary,
    warnings,
    frontBottomEdge: raw.frontBottomEdge,
  };
}

export async function parseWithAI(params: {
  apiKey?: string;
  problemText?: string;
  imageBase64?: string;
  imageMimeType?: string;
  detectedMarkersHint?: string;
}): Promise<ParseResult> {
  const { apiKey, problemText, imageBase64, imageMimeType, detectedMarkersHint } = params;

  // 1. Try secure backend proxy endpoints in order (custom Render/Railway URL -> relative /api/parse -> Vercel fallback)
  const envApiBase =
    (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL || '';
  const isGitHubPages =
    typeof window !== 'undefined' && window.location.hostname.endsWith('github.io');

  const candidateEndpoints: string[] = [];
  if (envApiBase.trim()) {
    candidateEndpoints.push(`${envApiBase.trim().replace(/\/$/, '')}/api/parse`);
  }
  if (!isGitHubPages) {
    candidateEndpoints.push('/api/parse');
  } else {
    // Also try Vercel proxy if accessible for this user
    candidateEndpoints.push('https://stereometry.vercel.app/api/parse');
  }

  for (const endpoint of candidateEndpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 25000);

      const serverRes = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemText,
          imageBase64,
          imageMimeType,
          detectedMarkersHint,
        }),
        signal: controller.signal,
      });
      window.clearTimeout(timeoutId);

      const contentType = serverRes.headers.get('content-type') || '';
      if (serverRes.ok && contentType.includes('application/json')) {
        const parsedJson: RawAIResponse = await serverRes.json();
        return convertAIResponse(parsedJson, problemText);
      }

      if (!serverRes.ok) {
        if (contentType.includes('application/json')) {
          const errObj = await serverRes.json().catch(() => null);
          if (errObj?.error === 'UPSTREAM_ERROR' || errObj?.error === 'EMPTY_AI_RESPONSE') {
            throw new Error(errObj.message || 'Ошибка ИИ на сервере.');
          }
        } else if (serverRes.status === 504) {
          throw new Error(
            'UPSTREAM_TIMEOUT: Превышено время ожидания ответа от ИИ-сервера (504 Timeout). Попробуйте нажать «Распознать точки заново».'
          );
        }
      }
    } catch (e) {
      if (
        e instanceof Error &&
        (e.message.startsWith('Ошибка Gemini API') || e.message.startsWith('UPSTREAM_TIMEOUT:'))
      ) {
        throw new Error(e.message.replace('UPSTREAM_TIMEOUT: ', ''));
      }
      // Otherwise network/blocked endpoint -> try next candidate!
    }
  }

  // 2. Fallback: direct call if user/build supplied a key
  const effectiveKey = (apiKey || getSavedGeminiKey()).trim();
  if (!effectiveKey) {
    throw new Error(
      'NEEDS_KEY: Серверный ключ GEMINI_API_KEY ещё не подключён (добавьте его в настройках Vercel -> Environment Variables -> GEMINI_API_KEY, либо укажите свой ключ ниже).'
    );
  }

  const parts: Record<string, unknown>[] = [];
  const hasText = Boolean(problemText && problemText.trim());
  const hasImage = Boolean(imageBase64 && imageMimeType);

  if (hasText && hasImage) {
    let combinedPrompt =
      `Даны ОДНОВРЕМЕННО текст условия задачи И изображение чертежа к ней!\n` +
      `Текст условия задачи: «${problemText!.trim()}»\n\n` +
      `Определи тип многогранника, переднее ребро ("AB" или "AD"), и объедини данные с чертежа и из текста: бери точные пропорции/условия из текста и отмеченные точки/вершины с чертежа. Не выдумывай лишних точек!`;
    if (detectedMarkersHint) {
      combinedPrompt += `\n\nПодсказка детектора цветных маркеров на чертеже:\n${detectedMarkersHint}`;
    }
    parts.push({ text: combinedPrompt });
  } else if (hasText) {
    parts.push({ text: `Условие задачи: ${problemText!.trim()}` });
  } else if (detectedMarkersHint) {
    parts.push({
      text: `На этом чертеже компьютерный детектор цвета уже нашёл и обвёл кружками с бирками [#1], [#2], ... все цветные точки сечения!\n${detectedMarkersHint}\nТвоя задача: для КАЖДОЙ бирки (#1, #2, ...) прочитай букву вершины (например, B1, A, D) или определи ребро, на котором стоит этот кружок, и верни ТОЛЬКО эти точки в массиве "points". Чёрные точки без бирок [#N] НЕ включай! Также определи тип многогранника и какое нижнее горизонтальное ребро находится на переднем плане ("AB" или "AD").`,
    });
  } else {
    parts.push({
      text: 'Внимательно изучи этот стереометрический чертёж. Найди тип многогранника, какое ребро основания спереди (AB или AD), и определи ТОЛЬКО специально выделенные (цветные/отмеченные) точки, через которые нужно построить сечение. Не добавляй лишних точек!',
    });
  }

  if (imageBase64 && imageMimeType) {
    parts.push({
      inline_data: {
        mime_type: imageMimeType,
        data: imageBase64,
      },
    });
  }

  const candidateModels = [
    'gemini-3.8-flash',
    'gemini-flash-latest',
    'gemini-3.8-flash-lite',
    'gemini-flash-lite-latest',
    'gemini-2.5-flash',
  ];
  const requestBody = JSON.stringify({
    system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature: 0.0,
      responseMimeType: 'application/json',
    },
  });

  let response: Response | null = null;
  let lastStatus = 500;
  let lastErrText = '';

  for (const modelName of candidateModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
      effectiveKey
    )}`;
    const attempt = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: requestBody,
    });
    if (attempt.ok) {
      response = attempt;
      break;
    }
    lastStatus = attempt.status;
    lastErrText = await attempt.text().catch(() => '');
    if (![404, 429, 500, 502, 503].includes(attempt.status)) break;
  }

  if (!response) {
    throw new Error(`Ошибка Gemini API (${lastStatus}): ${lastErrText.slice(0, 180) || 'проверьте API-ключ'}`);
  }

  const data = await response.json();
  const rawContent: string | undefined = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawContent) {
    throw new Error('Пустой ответ от ИИ-модели.');
  }

  const cleanJson = rawContent.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
  const parsed: RawAIResponse = JSON.parse(cleanJson);
  return convertAIResponse(parsed, problemText);
}
