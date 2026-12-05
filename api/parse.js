// Serverless function for Vercel (/api/parse).
// Keeps GEMINI_API_KEY strictly on the server — never exposed to the browser!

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

export const config = {
  maxDuration: 60,
};

export default async function handler(req, res) {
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
    const { problemText, imageBase64, imageMimeType, detectedMarkersHint } = req.body || {};
    const parts = [];

    const hasText = problemText && typeof problemText === 'string' && problemText.trim().length > 0;
    const hasImage = Boolean(imageBase64 && imageMimeType);
    const hasMarkers = detectedMarkersHint && typeof detectedMarkersHint === 'string' && detectedMarkersHint.trim().length > 0;

    if (hasText && hasImage) {
      let combinedPrompt =
        `Даны ОДНОВРЕМЕННО текст условия задачи И изображение чертежа к ней!\n` +
        `Текст условия задачи: «${problemText.trim()}»\n\n` +
        `КАК ОБЪЕДИНИТЬ ДАННЫЕ С ЧЕРТЕЖА И ИЗ ТЕКСТА:\n` +
        `1. Определи тип многогранника и какое горизонтальное ребро нижнего основания на чертеже спереди ("AB" или "AD").\n` +
        `2. Расположение точек бери совместно из чертежа и текста: если на чертеже отмечены точки (в том числе цветными маркерами), а в тексте указаны их точные пропорции/отношения (например, середина ребра, 1:2, 2:3) или дополнительное условие (например, параллельность ребру), используй ТОЧНЫЕ отношения из текста и точные рёбра/вершины с чертежа!\n` +
        `3. Не добавляй лишних точек, которых нет ни в условии, ни среди выделенных точек чертежа.`;
      if (hasMarkers) {
        combinedPrompt += `\n\nПодсказка детектора цветных маркеров на чертеже:\n${detectedMarkersHint}`;
      }
      parts.push({ text: combinedPrompt });
    } else if (hasText) {
      parts.push({ text: `Условие задачи: ${problemText.trim()}` });
    } else if (hasMarkers) {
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

    // Ordered fallback chain of models: if the primary model hits temporary 503 High Demand or 429 Quota,
    // automatically jump to the next available model without failing the user's request!
    const candidateModels = [
      process.env.GEMINI_MODEL,
      'gemini-3.8-flash',
      'gemini-flash-latest',
      'gemini-3.8-flash-lite',
      'gemini-flash-lite-latest',
      'gemini-2.5-flash',
    ].filter(Boolean);

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    // Give a small fast thinking budget (512 tokens -> ~1.5 sec) so Vision accurately reads labels near #1, #2, #3!
    const buildRequestBody = (includeThinkingConfig) =>
      JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
        contents: [{ role: 'user', parts }],
        generationConfig: {
          temperature: 0.0,
          responseMimeType: 'application/json',
          ...(includeThinkingConfig ? { thinkingConfig: { thinkingBudget: 512 } } : {}),
        },
      });

    let upstream = null;
    let lastErrText = '';
    let lastStatus = 500;

    for (const modelName of candidateModels) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;

      let attempt = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: buildRequestBody(true),
      });

      // If a model rejects `thinkingConfig` (400), immediately retry without it
      if (attempt.status === 400) {
        attempt = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: buildRequestBody(false),
        });
      }

      // On temporary 503 overload on the primary model, wait 700ms and retry once before falling back to next model
      if (attempt.status === 503 && modelName === candidateModels[0]) {
        await sleep(700);
        attempt = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: buildRequestBody(true),
        });
      }

      if (attempt.ok) {
        upstream = attempt;
        break;
      }

      lastStatus = attempt.status;
      lastErrText = await attempt.text().catch(() => '');

      // Retry with the NEXT model in the chain on 404 (not found), 503 (overloaded), 429 (rate-limited), or 500/502!
      const isRetryableOnNextModel = [404, 429, 500, 502, 503].includes(attempt.status);
      if (!isRetryableOnNextModel) {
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
