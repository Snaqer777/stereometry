import { GivenElement, PolyhedronType } from '../types/geometry';
import { findEdgeByVertices, POLYHEDRA } from './polyhedra';
import { normalizeVertexToken, ParseResult } from './textParser';

const STORAGE_KEY = 'stereometry_gemini_api_key';

export function getSavedGeminiKey(): string {
  // Prefer env var if baked in at deploy time, otherwise localStorage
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

const SYSTEM_INSTRUCTION = `Ты — математический парсер стереометрических задач 10 класса на построение сечений многогранников.
Твоя задача — перевести текст условия задачи ИЛИ изображение готового чертежа в строгий JSON.

Допустимые типы многогранников (поле "polyhedronType"):
- "cube": Куб ABCDA1B1C1D1 (нижнее основание ABCD, верхнее A1B1C1D1, боковые ребра AA1, BB1, CC1, DD1)
- "parallelepiped": Прямоугольный параллелепипед ABCDA1B1C1D1
- "tetrahedron": Тетраэдр / треугольная пирамида DABC (основание ABC, вершина D). Если на чертеже вершина S (SABC), замени S на D!
- "quad_pyramid": Четырёхугольная пирамида SABCD (основание ABCD, вершина S). Если вершина P или M, сопоставь её с S!
- "tri_prism": Треугольная призма ABCA1B1C1
- "hex_prism": Правильная шестиугольная призма ABCDEFA1B1C1D1E1F1

Верни ТОЛЬКО валидный JSON следующей структуры (без markdown-обёрток):
{
  "polyhedronType": "cube" | "parallelepiped" | "tetrahedron" | "quad_pyramid" | "tri_prism" | "hex_prism",
  "points": [
    // Если точка — вершина многогранника:
    { "kind": "vertex", "vertexId": "D1" },
    // Если точка лежит на ребре v1-v2 (ratio от 0.05 до 0.95, где 0.5 — середина, ближе к v1 -> меньше 0.5):
    { "kind": "edge", "label": "M", "v1": "A", "v2": "A1", "ratio": 0.5 },
    // Если секущая плоскость параллельна ребру v1-v2:
    { "kind": "parallel_edge", "v1": "B", "v2": "C" }
  ],
  "notes": "Краткое пояснение, что распознано на русском языке"
}
Все индексы пиши обычной цифрой 1 латиницей (A1, B1, C1, D1).`;

interface RawAIPoint {
  kind: 'vertex' | 'edge' | 'parallel_edge';
  vertexId?: string;
  label?: string;
  v1?: string;
  v2?: string;
  ratio?: number;
}

interface RawAIResponse {
  polyhedronType?: PolyhedronType;
  points?: RawAIPoint[];
  notes?: string;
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

  for (const pt of raw.points || []) {
    if (pt.kind === 'vertex' && pt.vertexId) {
      const vid = normalizeVertexToken(pt.vertexId).toUpperCase();
      if (validVerts.has(vid)) {
        elements.push({
          kind: 'vertex_point',
          id: `ai-vp-${vid}-${elements.length}`,
          label: vid,
          vertexId: vid,
        });
        recognizedSummary.push(`Вершина ${vid}`);
      }
    } else if (pt.kind === 'edge' && pt.v1 && pt.v2) {
      const v1 = normalizeVertexToken(pt.v1).toUpperCase();
      const v2 = normalizeVertexToken(pt.v2).toUpperCase();
      const edge = findEdgeByVertices(poly, v1, v2);
      if (edge) {
        const ratio = Math.max(0.08, Math.min(0.92, Number(pt.ratio ?? 0.5)));
        const lbl = pt.label ? normalizeVertexToken(pt.label).toUpperCase() : `M${elements.length + 1}`;
        elements.push({
          kind: 'edge_point',
          id: `ai-ep-${lbl}-${elements.length}`,
          label: lbl,
          edgeId: edge.id,
          v1,
          v2,
          ratio,
        });
        recognizedSummary.push(`Точка ${lbl} на ребре ${v1}${v2} (${Math.round(ratio * 100)}%)`);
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

  if (elements.length < 3) {
    warnings.push('Распознано меньше 3 условий. Проверьте и при необходимости добавьте точку на чертеже.');
  }

  return {
    polyhedronType: polyType,
    elements,
    recognizedSummary,
    warnings,
  };
}

export async function parseWithGemini(params: {
  apiKey: string;
  problemText?: string;
  imageBase64?: string;
  imageMimeType?: string;
}): Promise<ParseResult> {
  const { apiKey, problemText, imageBase64, imageMimeType } = params;
  const parts: Record<string, unknown>[] = [];

  if (problemText && problemText.trim()) {
    parts.push({ text: `Условие задачи: ${problemText.trim()}` });
  } else {
    parts.push({
      text: 'Распознай многогранник и отмеченные точки сечения на этом чертеже (задача на построение сечения 10 класс).',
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

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
    apiKey.trim()
  )}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Ошибка Gemini API (${response.status}): ${errText.slice(0, 180) || 'проверьте API-ключ'}`);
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
