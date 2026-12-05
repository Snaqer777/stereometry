import React, { useRef, useState } from 'react';
import { Camera, CheckCircle2, ImagePlus, KeyRound, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { getSavedGeminiKey, parseWithAI, saveGeminiKey } from '../engine/aiParser';
import { detectAndAnnotateColoredDots } from '../engine/imageDotDetector';
import { BaseOrientation, POLYHEDRA, POLYHEDRON_LIST } from '../engine/polyhedra';
import { parseProblemTextLocal, ParseResult } from '../engine/textParser';
import { GivenElement, PointSpec, PolyhedronType } from '../types/geometry';

interface ImageProblemImporterProps {
  mode?: 'image_only' | 'text_and_image';
  initialText?: string;
  currentPolyType: PolyhedronType;
  baseOrientation: BaseOrientation;
  onSelectPolyType: (t: PolyhedronType) => void;
  onChangeOrientation: (o: BaseOrientation) => void;
  onClearElements: () => void;
  onApplyParsedProblem: (
    polyType: PolyhedronType,
    elements: GivenElement[],
    summary?: string,
    orientation?: BaseOrientation,
    fullParsed?: ParseResult
  ) => void;
}

export const ImageProblemImporter: React.FC<ImageProblemImporterProps> = ({
  mode = 'image_only',
  initialText = '',
  currentPolyType,
  baseOrientation,
  onSelectPolyType,
  onChangeOrientation,
  onClearElements,
  onApplyParsedProblem,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string>('image/jpeg');
  const [detectedMarkersHint, setDetectedMarkersHint] = useState<string | undefined>(undefined);

  const [apiKey, setApiKey] = useState<string>(() => getSavedGeminiKey());
  const [showKeyInput, setShowKeyInput] = useState<boolean>(false);
  const [extraProblemText, setExtraProblemText] = useState<string>(
    mode === 'text_and_image' ? initialText : ''
  );
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const poly = POLYHEDRA[currentPolyType];
  const [selectedEdgeId, setSelectedEdgeId] = useState<string>(poly.edges[0]?.id || '');
  const [selectedRatio, setSelectedRatio] = useState<number>(0.5);
  const [selectedVertexId, setSelectedVertexId] = useState<string>(poly.vertices[0]?.id || '');
  const [stagedElements, setStagedElements] = useState<GivenElement[]>([]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processFile(file);
  };

  const recognizeImageAuto = async (
    b64: string,
    mime: string,
    markersHint?: string,
    textHint?: string
  ) => {
    setIsAnalyzing(true);
    const activeText = (textHint ?? extraProblemText).trim();
    setStatusMessage({
      type: 'ok',
      text: activeText
        ? 'Анализируем чертёж совместно с текстом условия...'
        : markersHint
        ? 'Найдены цветные маркеры на чертеже — сопоставляем их с вершинами и рёбрами...'
        : 'Анализируем загруженный чертёж и выделенные точки...',
    });
    try {
      const parsed = await parseWithAI({
        apiKey,
        problemText: activeText || undefined,
        imageBase64: b64,
        imageMimeType: mime,
        detectedMarkersHint: markersHint,
      });
      const detectedOrientation: BaseOrientation | undefined =
        parsed.frontBottomEdge === 'AD' || parsed.frontBottomEdge === 'BC'
          ? 'AD_front'
          : parsed.frontBottomEdge === 'AB' || parsed.frontBottomEdge === 'CD'
          ? 'AB_front'
          : undefined;

      onApplyParsedProblem(
        parsed.polyhedronType,
        parsed.elements,
        parsed.recognizedSummary.join('; '),
        detectedOrientation,
        parsed
      );
      setStagedElements(parsed.elements);
      const taskLabel =
        parsed.taskType === 'line_plane_intersection'
          ? 'Точка пересечения прямой и плоскости'
          : parsed.taskType === 'planes_intersection'
          ? 'Линия пересечения двух плоскостей'
          : `Распознано элементов: ${parsed.elements.length}`;
      setStatusMessage({
        type: 'ok',
        text: `Готово! Фигура: ${POLYHEDRA[parsed.polyhedronType].name}. ${taskLabel}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Не удалось распознать изображение.';
      if (msg.startsWith('NEEDS_KEY:')) {
        setStatusMessage({
          type: 'warn',
          text: 'Выберите точки с вашего фото кликом на чертеже справа (или укажите ключ Gemini API для авто-распознавания).',
        });
      } else {
        setStatusMessage({
          type: 'err',
          text: msg,
        });
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Compress & resize uploaded image to max 1024px AND run deterministic pixel-level color-dot detector!
  const compressImageFile = (
    file: File
  ): Promise<{ previewUrl: string; base64: string; mime: string; markersHint?: string }> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Ошибка чтения файла'));
      reader.onload = () => {
        const rawDataUrl = reader.result as string;
        const img = new Image();
        img.onerror = () => {
          const comma = rawDataUrl.indexOf(',');
          resolve({
            previewUrl: rawDataUrl,
            base64: comma !== -1 ? rawDataUrl.slice(comma + 1) : '',
            mime: file.type || 'image/jpeg',
          });
        };
        img.onload = () => {
          const maxDim = 1024;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            const comma = rawDataUrl.indexOf(',');
            resolve({
              previewUrl: rawDataUrl,
              base64: comma !== -1 ? rawDataUrl.slice(comma + 1) : '',
              mime: file.type || 'image/jpeg',
            });
            return;
          }
          // Fill white background in case PNG has transparency
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          // Run deterministic RGB/HSV color-dot detector!
          const { markers, annotatedCanvas } = detectAndAnnotateColoredDots(canvas);
          let markersHint: string | undefined;
          let finalPreviewUrl = rawDataUrl;

          if (markers.length >= 2) {
            markersHint =
              `На изображении обнаружено ровно ${markers.length} цветных точек сечения:\n` +
              markers
                .map(
                  (m) =>
                    `- Бирка [#${m.index}]: ${m.colorDesc} кружок в точке (x=${Math.round(
                      m.normX * 100
                    )}%, y=${Math.round(m.normY * 100)}%) — ${m.lineOrientationDesc}`
                )
                .join('\n');
            // Show annotated preview so the student also sees that their colored dots #1, #2, #3 were locked on!
            finalPreviewUrl = annotatedCanvas.toDataURL('image/png');
          }

          const jpegUrl = annotatedCanvas.toDataURL('image/jpeg', 0.9);
          const comma = jpegUrl.indexOf(',');
          resolve({
            previewUrl: finalPreviewUrl,
            base64: comma !== -1 ? jpegUrl.slice(comma + 1) : '',
            mime: 'image/jpeg',
            markersHint,
          });
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });
  };

  const processFile = async (file: File) => {
    // Immediately clear old preset points so stale points never mix with the uploaded drawing!
    setStagedElements([]);
    onClearElements();

    try {
      const { previewUrl, base64, mime, markersHint } = await compressImageFile(file);
      setImagePreviewUrl(previewUrl);
      setImageMimeType(mime);
      setDetectedMarkersHint(markersHint);
      if (base64) {
        setImageBase64(base64);
        void recognizeImageAuto(base64, mime, markersHint, extraProblemText);
      }
    } catch {
      setStatusMessage({ type: 'err', text: 'Не удалось прочитать файл изображения.' });
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          processFile(file);
          break;
        }
      }
    }
  };

  const handleAIRecognize = async () => {
    if (!imageBase64) {
      setStatusMessage({
        type: 'warn',
        text: 'Прикрепите фото или скриншот чертежа выше (либо перейдите во вкладку «По условию», если чертежа нет).',
      });
      return;
    }
    if (apiKey.trim()) {
      saveGeminiKey(apiKey);
    }
    await recognizeImageAuto(imageBase64, imageMimeType, detectedMarkersHint, extraProblemText);
  };

  const handleApplyTextCondition = async () => {
    // 1. If we ALREADY have recognized points on `stagedElements` (e.g. M and N from image),
    // immediately merge any line/plane/parallel/perpendicular rules from `extraProblemText` locally in 0 ms!
    const txt = extraProblemText.trim();
    if (txt && stagedElements.length > 0) {
      const localRes = parseProblemTextLocal(`${POLYHEDRA[currentPolyType].name}. ${txt}`);
      if (
        localRes.taskType === 'line_plane_intersection' ||
        localRes.taskType === 'planes_intersection'
      ) {
        onApplyParsedProblem(currentPolyType, [], localRes.recognizedSummary.join('; '), undefined, {
          ...localRes,
          polyhedronType: currentPolyType,
        });
        setStatusMessage({
          type: 'ok',
          text: `Условие применено: ${localRes.recognizedSummary.join('; ')}`,
        });
        return;
      }

      // Build map of staged image points + polyhedron vertices
      const knownSpecs = new Map<string, PointSpec>();
      for (const v of poly.vertices) {
        knownSpecs.set(v.id.toUpperCase(), { kind: 'vertex', vertexId: v.id });
      }
      for (const el of stagedElements) {
        if (el.kind === 'edge_point') {
          knownSpecs.set(el.label.toUpperCase(), {
            kind: 'edge',
            v1: el.v1,
            v2: el.v2,
            ratio: el.ratio,
            label: el.label,
          });
        }
      }

      // Keep existing image points (stripping old line constraints so user can edit the text freely!)
      const basePoints = stagedElements.filter(
        (e) => e.kind === 'edge_point' || e.kind === 'vertex_point' || e.kind === 'face_point'
      );
      const addedConstraints: GivenElement[] = [];
      for (const le of localRes.elements) {
        if (
          le.kind === 'parallel_edge' ||
          le.kind === 'parallel_line' ||
          le.kind === 'perpendicular_line' ||
          le.kind === 'given_line'
        ) {
          addedConstraints.push(le);
        }
      }

      if (addedConstraints.length > 0 && basePoints.length > 0) {
        const merged = [...basePoints, ...addedConstraints];
        setStagedElements(merged);
        onApplyParsedProblem(
          currentPolyType,
          merged,
          localRes.recognizedSummary.join('; '),
          undefined,
          {
            polyhedronType: currentPolyType,
            taskType: 'section',
            elements: merged,
            recognizedSummary: localRes.recognizedSummary,
            warnings: [],
          }
        );
        setStatusMessage({
          type: 'ok',
          text: `Готово! Объединены точки с чертежа (${basePoints.length}) и условие из текста (${localRes.recognizedSummary.join(', ')}).`,
        });
        return;
      }
    }

    // 2. Otherwise run full AI vision + text recognition!
    await handleAIRecognize();
  };

  const addQuickEdgePoint = () => {
    const edge = poly.edges.find((e) => e.id === selectedEdgeId) || poly.edges[0];
    if (!edge) return;
    const labels = ['M', 'N', 'K', 'P', 'E', 'F'];
    const used = new Set(
      stagedElements.map((s) =>
        s.kind !== 'parallel_edge' &&
        s.kind !== 'parallel_line' &&
        s.kind !== 'perpendicular_line' &&
        s.kind !== 'given_line'
          ? s.label
          : ''
      )
    );
    const lbl = labels.find((l) => !used.has(l)) || `M${stagedElements.length + 1}`;
    const next: GivenElement[] = [
      ...stagedElements,
      {
        kind: 'edge_point',
        id: `img-ep-${Date.now()}`,
        label: lbl,
        edgeId: edge.id,
        v1: edge.v1,
        v2: edge.v2,
        ratio: selectedRatio,
      },
    ];
    setStagedElements(next);
    onApplyParsedProblem(currentPolyType, next);
  };

  const addQuickVertex = () => {
    const v = poly.vertices.find((vx) => vx.id === selectedVertexId) || poly.vertices[0];
    if (!v) return;
    if (stagedElements.some((el) => el.kind === 'vertex_point' && el.vertexId === v.id)) return;
    const next: GivenElement[] = [
      ...stagedElements,
      {
        kind: 'vertex_point',
        id: `img-vp-${Date.now()}`,
        label: v.label,
        vertexId: v.id,
      },
    ];
    setStagedElements(next);
    onApplyParsedProblem(currentPolyType, next);
  };

  return (
    <div onPaste={handlePaste} className="space-y-4">
      {/* Condition Text Box (prominent in 'text_and_image' mode, optional in 'image_only' mode) */}
      <div
        className={`rounded-xl border p-3 space-y-1.5 ${
          mode === 'text_and_image'
            ? 'border-indigo-200 bg-indigo-50/40'
            : 'border-slate-200 bg-white'
        }`}
      >
        <label className="block text-xs font-semibold text-slate-800">
          {mode === 'text_and_image' ? (
            <>1. Введите текстовое условие к чертежу:</>
          ) : (
            <>
              Уточнение к чертежу{' '}
              <span className="font-normal text-slate-400">
                (необязательно — если есть пропорции или доп. условие)
              </span>
              :
            </>
          )}
        </label>
        <textarea
          rows={mode === 'text_and_image' ? 3 : 2}
          value={extraProblemText}
          onChange={(e) => setExtraProblemText(e.target.value)}
          placeholder="Например: Точка M — середина AA1, точка N делит ребро BC в отношении 1:2, считая от B. Постройте сечение по отмеченным на рисунке точкам..."
          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
        />
        {imageBase64 && extraProblemText.trim().length > 0 && (
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={handleApplyTextCondition}
              disabled={isAnalyzing}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {isAnalyzing ? 'Анализируем...' : 'Применить условие к чертежу'}
            </button>
          </div>
        )}
      </div>

      <div className="rounded-xl border-2 border-dashed border-indigo-200 bg-indigo-50/40 p-4 text-center transition hover:border-indigo-400">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          onChange={handleFileChange}
          className="hidden"
        />

        {!imagePreviewUrl ? (
          <div
            onClick={() => fileInputRef.current?.click()}
            className="cursor-pointer py-5 flex flex-col items-center gap-2"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
              <ImagePlus className="h-6 w-6" />
            </div>
            <div className="text-sm font-semibold text-slate-800">
              {mode === 'text_and_image'
                ? '2. Прикрепите фото или скриншот чертежа к задаче'
                : 'Загрузите фото или скриншот готового чертежа'}
            </div>
            <p className="max-w-xs text-xs text-slate-500">
              Нажмите для выбора файла или нажмите{' '}
              <kbd className="rounded bg-white px-1.5 py-0.5 border border-slate-200 font-mono text-[11px]">
                Ctrl+V
              </kbd>
              , чтобы вставить скриншот — ИИ сразу распознает выделенные точки!
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative mx-auto max-h-56 overflow-hidden rounded-lg border border-slate-200 bg-white">
              <img
                src={imagePreviewUrl}
                alt="Загруженный чертеж задачи"
                className="mx-auto max-h-52 object-contain"
              />
              <button
                type="button"
                onClick={() => {
                  setImagePreviewUrl(null);
                  setImageBase64(null);
                  setStatusMessage(null);
                }}
                className="absolute right-2 top-2 rounded-lg bg-slate-900/75 p-1.5 text-white hover:bg-red-600 transition cursor-pointer"
                title="Удалить изображение"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleAIRecognize}
                disabled={isAnalyzing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                <Sparkles className="h-4 w-4" />
                {isAnalyzing
                  ? 'Анализируем условие и чертёж...'
                  : mode === 'text_and_image' || extraProblemText.trim()
                  ? 'Построить по условию + чертежу'
                  : 'Распознать точки заново'}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5" />
                Другое фото
              </button>
              <button
                type="button"
                onClick={() => setShowKeyInput((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 cursor-pointer"
                title="Свой резервный ключ Gemini API"
              >
                <KeyRound className="h-3.5 w-3.5" />
                API-ключ
              </button>
            </div>
          </div>
        )}
      </div>

      {showKeyInput && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2 text-xs">
          <div className="font-semibold text-amber-900">
            Резервный ключ Google Gemini API (опционально)
          </div>
          <p className="text-amber-800/90 leading-relaxed">
            Если серверный ключ уже настроен на Vercel, это поле оставляйте пустым.
          </p>
          <div className="flex gap-2">
            <input
              type="password"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                saveGeminiKey(e.target.value);
              }}
              placeholder="AIzaSy..."
              className="flex-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowKeyInput(false)}
              className="rounded-lg bg-amber-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-900 cursor-pointer"
            >
              ОК
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div
          className={`rounded-xl p-3 text-xs leading-relaxed border ${
            statusMessage.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : statusMessage.type === 'warn'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Side-by-side manual adjustment & orientation switcher */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Wand2 className="h-4 w-4 text-indigo-600" />
          Проверка фигуры, раскладки вершин и ручная правка:
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-600">Фигура:</label>
            <select
              value={currentPolyType}
              onChange={(e) => {
                const nextType = e.target.value as PolyhedronType;
                onSelectPolyType(nextType);
                setStagedElements([]);
                setSelectedEdgeId(POLYHEDRA[nextType].edges[0]?.id || '');
                setSelectedVertexId(POLYHEDRA[nextType].vertices[0]?.id || '');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              {POLYHEDRON_LIST.map((p) => (
                <option key={p.type} value={p.type}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {(currentPolyType === 'cube' ||
            currentPolyType === 'parallelepiped' ||
            currentPolyType === 'quad_pyramid') && (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">
                Переднее ребро на чертеже:
              </label>
              <select
                value={baseOrientation}
                onChange={(e) => onChangeOrientation(e.target.value as BaseOrientation)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
              >
                <option value="AB_front">Спереди ребро AB (D сзади)</option>
                <option value="AD_front">Спереди ребро AD (B сзади)</option>
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex items-center gap-1.5">
            <select
              value={selectedEdgeId}
              onChange={(e) => setSelectedEdgeId(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              {poly.edges.map((e) => {
                const v1L = poly.vertices.find((v) => v.id === e.v1)?.label || e.v1;
                const v2L = poly.vertices.find((v) => v.id === e.v2)?.label || e.v2;
                return (
                  <option key={e.id} value={e.id}>
                    Ребро {v1L}
                    {v2L}
                  </option>
                );
              })}
            </select>
            <select
              value={selectedRatio}
              onChange={(e) => setSelectedRatio(parseFloat(e.target.value))}
              className="w-24 rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 text-xs"
            >
              <option value={0.5}>1:1 (сер.)</option>
              <option value={0.33}>1:2</option>
              <option value={0.67}>2:1</option>
              <option value={0.25}>1:3</option>
            </select>
            <button
              type="button"
              onClick={addQuickEdgePoint}
              className="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
            >
              +
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              value={selectedVertexId}
              onChange={(e) => setSelectedVertexId(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
            >
              {poly.vertices.map((v) => (
                <option key={v.id} value={v.id}>
                  Вершина {v.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addQuickVertex}
              className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 cursor-pointer"
            >
              + Вершина
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-emerald-700 font-medium">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          Любую точку можно подправить или добавить кликом прямо на чертеже справа!
        </div>
      </div>
    </div>
  );
};
