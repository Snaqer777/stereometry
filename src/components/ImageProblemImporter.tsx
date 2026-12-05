import React, { useRef, useState } from 'react';
import { Camera, CheckCircle2, ImagePlus, KeyRound, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { getSavedGeminiKey, parseWithGemini, saveGeminiKey } from '../engine/aiParser';
import { POLYHEDRA, POLYHEDRON_LIST } from '../engine/polyhedra';
import { GivenElement, PolyhedronType } from '../types/geometry';

interface ImageProblemImporterProps {
  currentPolyType: PolyhedronType;
  onSelectPolyType: (t: PolyhedronType) => void;
  onApplyParsedProblem: (polyType: PolyhedronType, elements: GivenElement[], summary?: string) => void;
}

export const ImageProblemImporter: React.FC<ImageProblemImporterProps> = ({
  currentPolyType,
  onSelectPolyType,
  onApplyParsedProblem,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string>('image/jpeg');

  const [apiKey, setApiKey] = useState<string>(() => getSavedGeminiKey());
  const [showKeyInput, setShowKeyInput] = useState<boolean>(false);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Quick manual edge-point builder right next to the photo (works 100% offline/free!)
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

  const processFile = (file: File) => {
    setStatusMessage(null);
    setImageMimeType(file.type || 'image/jpeg');
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setImagePreviewUrl(dataUrl);
      const commaIdx = dataUrl.indexOf(',');
      if (commaIdx !== -1) {
        setImageBase64(dataUrl.slice(commaIdx + 1));
      }
    };
    reader.readAsDataURL(file);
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
    if (!imageBase64) return;
    if (!apiKey.trim()) {
      setShowKeyInput(true);
      setStatusMessage({
        type: 'warn',
        text: 'Для автоматического ИИ-распознавания фото вставьте бесплатный ключ Google Gemini API — либо отметьте точки с вашего фото кликом на 3D-чертеже справа (это полностью бесплатно и не требует ключей).',
      });
      return;
    }

    setIsAnalyzing(true);
    setStatusMessage(null);
    try {
      saveGeminiKey(apiKey);
      const parsed = await parseWithGemini({
        apiKey,
        imageBase64,
        imageMimeType,
      });
      onApplyParsedProblem(
        parsed.polyhedronType,
        parsed.elements,
        parsed.recognizedSummary.join('; ')
      );
      setStagedElements(parsed.elements);
      setStatusMessage({
        type: 'ok',
        text: `Чертеж распознан (${POLYHEDRA[parsed.polyhedronType].name})! Проверьте точки на интерактивном чертеже справа.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Не удалось распознать изображение.',
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const addQuickEdgePoint = () => {
    const edge = poly.edges.find((e) => e.id === selectedEdgeId) || poly.edges[0];
    if (!edge) return;
    const labels = ['M', 'N', 'K', 'P', 'E', 'F'];
    const used = new Set(stagedElements.map((s) => (s.kind !== 'parallel_edge' ? s.label : '')));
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
              Загрузите фото или скриншот готового чертежа
            </div>
            <p className="max-w-xs text-xs text-slate-500">
              Нажмите для выбора файла или просто нажмите <kbd className="rounded bg-white px-1.5 py-0.5 border border-slate-200 font-mono text-[11px]">Ctrl+V</kbd>, чтобы вставить скриншот из задачника (например, Рабиновича)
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
                className="absolute right-2 top-2 rounded-lg bg-slate-900/75 p-1.5 text-white hover:bg-red-600 transition"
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
                {isAnalyzing ? 'Распознаём чертеж...' : 'Распознать точки через ИИ'}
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
                title="Настроить бесплатный ключ Gemini API"
              >
                <KeyRound className="h-3.5 w-3.5" />
                API-ключ
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Optional API key box */}
      {showKeyInput && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2 text-xs">
          <div className="font-semibold text-amber-900 flex items-center justify-between">
            <span>Ключ Google Gemini API (опционально для автораспознавания фото)</span>
          </div>
          <p className="text-amber-800/90 leading-relaxed">
            Бесплатный ключ создается за 30 секунд в Google AI Studio (aistudio.google.com) и хранится только в вашем браузере. Без ключа вы можете просто перенести 3 точки с загруженного фото на чертеж ниже!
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
              Сохранить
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

      {/* Side-by-side manual transfer helper (works 100% free without AI keys!) */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Wand2 className="h-4 w-4 text-indigo-600" />
          Быстрый перенос с вашего чертежа (без ИИ и без ключей):
        </div>

        <div className="space-y-2">
          <label className="block text-[11px] font-medium text-slate-600">1. Какая фигура на вашем чертеже?</label>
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

        <div className="text-[11px] text-slate-600 leading-relaxed">
          2. <strong>Кликните прямо по нужным рёбрам или вершинам</strong> на интерактивном чертеже справа, глядя на ваше загруженное фото, — либо добавьте точки из списка:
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
          Сечение и школьное описание строятся мгновенно после выбора 3 точек!
        </div>
      </div>
    </div>
  );
};
