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
import { normalizeVertexToken, ParseResult } from './textParser';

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

const SYSTEM_INSTRUCTION = `Ты — высокоточный математический и визуальный парсер стереометрических задач 10 класса на построение сечений многогранников.
Твоя задача — перевести текст условия задачи ИЛИ изображение готового чертежа в строгий JSON.

КРИТИЧЕСКИ ВАЖНЫЕ ПРАВИЛА ДЛЯ ИЗОБРАЖЕНИЙ ЧЕРТЕЖЕЙ:
1. Внимательно смотри на ВСЕ точки и кружки на чертеже!
2. Часто на готовых чертежах все вершины многогранника подписаны буквами с обычными ЧЁРНЫМИ точками, а ТОЧКИ СЕЧЕНИЯ (обычно ровно 3 штуки) ВЫДЕЛЕНЫ ОСОБЫМ ЦВЕТОМ (розовым, красным, малиновым, синим, зелёным, оранжевым), либо полым кружком, либо увеличенным маркером!
3. Если цветным кружком (например, розовым/красным) выделена САМА ВЕРШИНА многогранника (например, A, D, B1), обязательно запиши её как { "kind": "vertex", "vertexId": "A" }! Обычные чёрные невыделенные вершины каркаса записывать НЕ НАДО!
4. Если точка отмечена на середине или внутри ребра (с отдельной буквой M, N, K, P, E, F или просто цветной точкой без буквы на ребре), запиши её как { "kind": "edge", "label": "...", "v1": "...", "v2": "...", "ratio": ... }, оценив визуально долю расстояния от v1 к v2 (0.5 — середина, 0.33 — ближе к v1, 0.67 — ближе к v2).
5. СТРОГО ЗАПРЕЩЕНО выдумывать или добавлять точки, которых нет среди выделенных точек сечения на картинке! Если выделены ровно 3 точки (например, вершины A, D и B1), верни РОВНО эти 3 точки!
6. Определи ориентацию чертежа ("frontBottomEdge") для куба, параллелепипеда и четырёхугольной пирамиды: какое горизонтальное ребро нижнего основания находится СПЕРЕДИ на переднем плане (ближе к зрителю, нарисовано сплошной линией внизу спереди):
   - "AB" (слева спереди A, справа спереди B, а D и C сзади)
   - "AD" (слева спереди A, справа спереди D, а B и C сзади — очень частый вариант на русских чертежах!)
   - "BC" или "CD" или "other".

Допустимые типы многогранников (поле "polyhedronType"):
- "cube": Куб ABCDA1B1C1D1 (нижнее основание ABCD, верхнее A1B1C1D1, боковые ребра AA1, BB1, CC1, DD1)
- "parallelepiped": Прямоугольный параллелепипед ABCDA1B1C1D1
- "tetrahedron": Тетраэдр / треугольная пирамида DABC (основание ABC, вершина D). Если на чертеже вершина S (SABC) или P (PABC), замени верхушку на D!
- "quad_pyramid": Четырёхугольная пирамида SABCD (основание ABCD, вершина S). Если вершина P или M, замени верхушку на S!
- "tri_prism": Треугольная призма ABCA1B1C1
- "hex_prism": Правильная шестиугольная призма ABCDEFA1B1C1D1E1F1

Верни ТОЛЬКО валидный JSON следующей структуры (без markdown-обёрток):
{
  "polyhedronType": "cube" | "parallelepiped" | "tetrahedron" | "quad_pyramid" | "tri_prism" | "hex_prism",
  "frontBottomEdge": "AB" | "AD" | "BC" | "CD" | "other",
  "points": [
    { "kind": "vertex", "vertexId": "A" },
    { "kind": "edge", "label": "M", "v1": "A", "v2": "A1", "ratio": 0.5 },
    { "kind": "parallel_edge", "v1": "B", "v2": "C" }
  ],
  "notes": "Краткое пояснение, какие именно выделенные точки распознаны"
}
Все индексы пиши обычной цифрой 1 латиницей (A1, B1, C1, D1). Кириллические буквы вершин переводи в латиницу (А -> A, В -> B, С -> C).`;

interface RawAIPointSpec {
  kind: 'vertex' | 'edge';
  vertexId?: string;
  label?: string;
  v1?: string;
  v2?: string;
  ratio?: number;
}

interface RawAIPoint {
  kind: 'vertex' | 'edge' | 'parallel_edge' | 'given_line';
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

function convertAIResponse(raw: RawAIResponse): ParseResult {
  const validTypes: PolyhedronType[] = [
    'cube',
    'parallelepiped',
    'tetrahedron',
    'quad_pyramid',
    'tri_prism',
    'hex_prism',
  ];
  const polyType: PolyhedronType =
    raw.polyhedronType && validTypes.includes(raw.polyhedronType) ? raw.polyhedronType : 'cube';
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
        return convertAIResponse(parsedJson);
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
  return convertAIResponse(parsed);
}
