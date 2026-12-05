// Serverless function for Vercel (/api/parse).
// Keeps GEMINI_API_KEY strictly on the server — never exposed to the browser!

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
    { "kind": "vertex", "vertexId": "D1" },
    { "kind": "edge", "label": "M", "v1": "A", "v2": "A1", "ratio": 0.5 },
    { "kind": "parallel_edge", "v1": "B", "v2": "C" }
  ],
  "notes": "Краткое пояснение, что распознано на русском языке"
}
Все индексы пиши обычной цифрой 1 латиницей (A1, B1, C1, D1).`;

export default async function handler(req, res) {
  // Optional CORS headers so even GitHub Pages frontend could call this Vercel backend if desired
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: 'SERVER_KEY_NOT_CONFIGURED',
      message:
        'На сервере ещё не добавлена переменная окружения GEMINI_API_KEY (Settings -> Environment Variables в Vercel).',
    });
  }

  try {
    const { problemText, imageBase64, imageMimeType } = req.body || {};
    const parts = [];

    if (problemText && typeof problemText === 'string' && problemText.trim()) {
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

    // Try the configured model first, with automatic fallback across latest flash aliases
    // so future Google model deprecations never break the site!
    const candidateModels = [
      process.env.GEMINI_MODEL,
      'gemini-3.8-flash',
      'gemini-flash-latest',
      'gemini-2.5-flash',
    ].filter(Boolean);

    const requestBody = JSON.stringify({
      system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: 'user', parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    });

    let upstream = null;
    let lastErrText = '';
    let lastStatus = 500;

    for (const modelName of candidateModels) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

      const attempt = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
      });

      if (attempt.ok) {
        upstream = attempt;
        break;
      }

      lastStatus = attempt.status;
      lastErrText = await attempt.text().catch(() => '');
      // Only retry next model on 404 (model deprecated / not found)
      if (attempt.status !== 404) {
        break;
      }
    }

    if (!upstream) {
      return res.status(lastStatus).json({
        error: 'UPSTREAM_ERROR',
        message: `Ошибка Gemini API (${lastStatus}): ${lastErrText.slice(0, 180)}`,
      });
    }

    const data = await upstream.json();
    const rawContent = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawContent) {
      return res.status(502).json({
        error: 'EMPTY_AI_RESPONSE',
        message: 'Пустой ответ от ИИ-модели.',
      });
    }

    const cleanJson = rawContent.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
    const parsed = JSON.parse(cleanJson);
    return res.status(200).json(parsed);
  } catch (err) {
    return res.status(500).json({
      error: 'INTERNAL_ERROR',
      message: err instanceof Error ? err.message : 'Внутренняя ошибка сервера при разборе задачи.',
    });
  }
}
