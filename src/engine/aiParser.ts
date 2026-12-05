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
4. Поле "frontBottomEdge" для куба, параллелепипеда и четырёхугольной пирамиды: "AB" (спереди ребро AB) или "AD" (спереди ребро AD).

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
  kind: 'vertex' | 'edge' | 'parallel_edge' | 'parallel_line' | 'given_line';
  vertexId?: string;
  label?: string;
  v1?: string;
  v2?: string;
  ratio?: number;
  p1?: RawAIPointSpec;
  p2?: RawAIPointSpec;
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

function normalizeRawPointSpec(raw: RawAIPointSpec | undefined, poly: PolyhedronDef): PointSpec | null {
  if (!raw) return null;
  const validVerts = new Set(poly.vertices.map((v) => v.id));
  if (raw.kind === 'vertex' && raw.vertexId) {
    const vid = normalizeVertexToken(raw.vertexId).toUpperCase();
    if (validVerts.has(vid)) {
      return { kind: 'vertex', vertexId: vid };
    }
  } else if (raw.kind === 'edge' && raw.v1 && raw.v2) {
    const v1 = normalizeVertexToken(raw.v1).toUpperCase();
    const v2 = normalizeVertexToken(raw.v2).toUpperCase();
    const edge = findEdgeByVertices(poly, v1, v2);
    if (edge) {
      const r = Math.max(0.08, Math.min(0.92, Number(raw.ratio ?? 0.5)));
      const cleanR = Math.abs(r - 0.5) <= 0.05 ? 0.5 : r;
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

  for (const pt of raw.points || []) {
    if (pt.kind === 'given_line' && pt.p1 && pt.p2) {
      const sp1 = normalizeRawPointSpec(pt.p1, poly);
      const sp2 = normalizeRawPointSpec(pt.p2, poly);
      if (sp1 && sp2) {
        elements.push({
          kind: 'given_line',
          id: `ai-gl-${elements.length}`,
          p1: sp1,
          p2: sp2,
          label: pt.label,
        });
        recognizedSummary.push(`Прямая ${pt.label || ''}`.trim());
      }
    } else if (pt.kind === 'vertex' && pt.vertexId) {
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
        const ratio = Math.max(0.08, Math.min(0.92, Number(pt.ratio ?? 0.5)));
        const cleanRatio = Math.abs(ratio - 0.5) <= 0.05 ? 0.5 : ratio;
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
        recognizedSummary.push(`Точка ${lbl} на ребре ${v1}${v2} (${Math.round(cleanRatio * 100)}%)`);
      } else {
        warnings.push(`Ребро ${v1}${v2} не найдено в выбранном многограннике.`);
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
      }
    }
  }

  const dof = elements.reduce((acc, el) => acc + (el.kind === 'given_line' ? 2 : 1), 0);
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
