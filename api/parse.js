// Serverless function for Vercel (/api/parse).
// Keeps GEMINI_API_KEY strictly on the server — never exposed to the browser!

const SYSTEM_INSTRUCTION = `Ты — высокоточный математический и визуальный парсер стереометрических задач 10 класса.
Твоя задача — перевести текст условия задачи И/ИЛИ изображение готового чертежа в строгий JSON (ОБЪЕДИНЯЯ данные с картинки и из текста условия!).

АВТОМАТИЧЕСКОЕ ОПРЕДЕЛЕНИЕ ТИПА ЗАДАЧИ ("taskType"):
1. "section" (по умолчанию) — построить сечение многогранника плоскостью. В массив "points" включаются ВСЕ условия, задающие секущую плоскость:
   - Вершина: { "kind": "vertex", "vertexId": "A" }
   - Точка на ребре: { "kind": "edge", "label": "M", "v1": "A1", "v2": "D1", "ratio": 0.5 }
   - Секущая плоскость ПРОХОДИТ ЧЕРЕЗ прямую/диагональ/отрезок: { "kind": "given_line", "p1": <PointSpec>, "p2": <PointSpec>, "label": "AC" }
   - Секущая плоскость ПАРАЛЛЕЛЬНА любой прямой, диагонали (например BD1, AC, B1C, MN) или ребру:
     { "kind": "parallel_line", "p1": <PointSpec>, "p2": <PointSpec>, "label": "BD1" }
     (если параллельна ДВУМ прямым или ПЛОСКОСТИ, например плоскости (AB1D1), передай ДВА объекта "parallel_line" для двух пересекающихся прямых этой плоскости, например AB1 и AD1!).
   - Секущая плоскость ПЕРПЕНДИКУЛЯРНА прямой/диагонали/ребру (например B1D, AC, AA1):
     { "kind": "perpendicular_line", "p1": <PointSpec>, "p2": <PointSpec>, "label": "B1D" }
   ОСОБО ВАЖНО ДЛЯ КОМБИНИРОВАННЫХ ЗАДАЧ (текст + чертёж):
   Если на чертеже отмечены 2 точки (например, M на A1D1 и N на B1C1), а в тексте написано «параллельно прямой BD1» (или на самом чертеже проведена пунктирная диагональ BD1) — ты ОБЯЗАН вернуть в массиве "points" ОБЕ точки M, N И условие параллельности { "kind": "parallel_line", "p1": { "kind": "vertex", "vertexId": "B" }, "p2": { "kind": "vertex", "vertexId": "D1" }, "label": "BD1" }! Никогда не теряй условие параллельности из текста!

2. "line_plane_intersection" — если в условии просят построить/найти ТОЧКУ ПЕРЕСЕЧЕНИЯ ПРЯМОЙ С ПЛОСКОСТЬЮ (или гранью/основанием)!
   Заполни поле "linePlaneSpec":
   {
     "lineP1": <PointSpec>,
     "lineP2": <PointSpec>,
     "planePoints": [<PointSpec>, <PointSpec>, <PointSpec>],
     "planeLabel": "(ABC)"
   }

3. "planes_intersection" — если в условии просят построить/найти ПРЯМУЮ (ЛИНИЮ) ПЕРЕСЕЧЕНИЯ ДВУХ ПЛОСКОСТЕЙ!
   Заполни поле "twoPlanesSpec":
   {
     "plane1Points": [<PointSpec>, <PointSpec>, <PointSpec>],
     "plane1Label": "(MNK)",
     "plane2Points": [<PointSpec>, <PointSpec>, <PointSpec>],
     "plane2Label": "(ABC)"
   }

Формат <PointSpec>:
- Вершина многогранника: { "kind": "vertex", "vertexId": "B" }
- Точка на ребре v1-v2: { "kind": "edge", "label": "M", "v1": "A", "v2": "A1", "ratio": 0.5 }

КРИТИЧЕСКИ ВАЖНЫЕ ПРАВИЛА ДЛЯ ИЗОБРАЖЕНИЙ ЧЕРТЕЖЕЙ:
1. На готовых чертежах все вершины каркаса отмечены обычными ЧЁРНЫМИ точками, а заданные точки ВЫДЕЛЕНЫ ЦВЕТОМ (красным, розовым, малиновым, синим, зелёным, оранжевым) или бирками [#1], [#2], [#3]!
2. ОСОБО ВНИМАТЕЛЬНО ОПРЕДЕЛЯЙ РЕБРО, НА КОТОРОМ ЛЕЖИТ КАЖДАЯ ТОЧКА:
   Проследи линию ребра влево/вправо или вверх/вниз до ДВУХ ЧЁРНЫХ ВЕРШИН на её концах!
   Типичная ловушка перспективы на верхней грани A1B1C1D1 или нижней ABCD:
   - ГОРИЗОНТАЛЬНЫЕ рёбра верхней грани — это ПЕРЕДНЕЕ ребро A1B1 и ЗАДНЕЕ ГОРИЗОНТАЛЬНОЕ ребро D1C1 (между D1 слева-сверху и C1 справа-сверху)!
   - НАКЛОННЫЕ (косые, уходящие вглубь под углом ~45°) рёбра верхней грани — это ЛЕВОЕ косое ребро A1D1 и ПРАВОЕ косое ребро B1C1!
   НИКОГДА не путай заднее ГОРИЗОНТАЛЬНОЕ ребро D1C1 с правым КОСЫМ ребром B1C1! Если точка N лежит на верхнем горизонтальном отрезке между D1 и C1 — её ребро "v1": "D1", "v2": "C1"! Если точка лежит на косом отрезке между B1 и C1 — тогда "v1": "B1", "v2": "C1"!
   Аналогично внизу: горизонтальные рёбра — AB и DC, а наклонные боковые — AD и BC!
3. Если цветным кружком выделена САМА ВЕРШИНА (например, A, D, B1), запиши { "kind": "vertex", "vertexId": "A" }. Обычные чёрные невыделенные вершины НЕ записывай!
4. ТОЧНОЕ РАССТОЯНИЕ ТОЧКИ ОТ БЛИЖАЙШЕЙ ВЕРШИНЫ ("ratio"):
   Поле "ratio" (от 0.05 до 0.95) — это доля расстояния ОТ вершины "v1" К вершине "v2"!
   - Если в подсказке детектора маркеров указано точное процентное положение на отрезке ребра (например, "75% от ЛЕВОГО конца к ПРАВОМУ"), ОБЯЗАТЕЛЬНО используй это число (0.75, если v1 слева и v2 справа; или 0.25, если v1 справа и v2 слева)!
   - Например, если на горизонтальном ребре D1C1 точка N стоит близко к правой вершине C1 (примерно в четверти длины ребра от C1), то при "v1": "D1", "v2": "C1" её "ratio" равен ~0.75 (а НЕ 0.5!).
5. Поле "frontBottomEdge" для куба, параллелепипеда и четырёхугольной пирамиды: "AB" (спереди ребро AB) или "AD" (спереди ребро AD).

Допустимые типы многогранников ("polyhedronType"):
- "cube": Куб ABCDA1B1C1D1
- "parallelepiped": Прямоугольный параллелепипед ABCDA1B1C1D1
- "tetrahedron": Тетраэдр DABC (основание ABC, вершина D; если SABC -> верхушку S замени на D!)
- "quad_pyramid": Четырёхугольная пирамида SABCD (основание ABCD, вершина S)
- "tri_prism": Треугольная призма ABCA1B1C1
- "hex_prism": Правильная шестиугольная призма ABCDEFA1B1C1D1E1F1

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
