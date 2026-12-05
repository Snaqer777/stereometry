import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Image as ImageIcon,
  Layers,
  MousePointerClick,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { ImageProblemImporter } from './components/ImageProblemImporter';
import { ProjectionMode, StereometryCanvas } from './components/StereometryCanvas';
import { PROBLEM_PRESETS } from './data/presets';
import { getSavedGeminiKey, parseWithAI } from './engine/aiParser';
import {
  buildLinePlaneIntersection,
  buildTwoPlanesIntersection,
} from './engine/intersectionSolvers';
import { BaseOrientation, getOrientedPolyhedron, POLYHEDRA, POLYHEDRON_LIST } from './engine/polyhedra';
import { buildSection } from './engine/sectionBuilder';
import { parseProblemTextLocal, ParseResult } from './engine/textParser';
import {
  GivenElement,
  LinePlaneTaskSpec,
  PolyhedronType,
  TaskType,
  TwoPlanesTaskSpec,
} from './types/geometry';

type InputTab = 'constructor' | 'text' | 'image' | 'combo' | 'presets';

const POINT_NAME_POOL = ['M', 'N', 'K', 'P', 'E', 'F', 'T'];

interface UrlStatePayload {
  p: PolyhedronType;
  e: GivenElement[];
  t?: string;
  o?: BaseOrientation;
  k?: TaskType;
  lp?: LinePlaneTaskSpec;
  tp?: TwoPlanesTaskSpec;
}

function decodeStateFromHash(): UrlStatePayload | null {
  try {
    const hash = window.location.hash.slice(1);
    if (!hash.startsWith('s=')) return null;
    const json = decodeURIComponent(escape(atob(hash.slice(2))));
    const parsed = JSON.parse(json) as UrlStatePayload;
    if (parsed && parsed.p && POLYHEDRA[parsed.p] && Array.isArray(parsed.e)) {
      return parsed;
    }
  } catch {
    // ignore malformed hash
  }
  return null;
}

function encodeStateToHash(payload: UrlStatePayload): string {
  const json = JSON.stringify(payload);
  const b64 = btoa(unescape(encodeURIComponent(json)));
  return `#s=${b64}`;
}

export function App() {
  const initialUrlState = useMemo(() => decodeStateFromHash(), []);
  const defaultPreset = PROBLEM_PRESETS[1]; // Pentagon in cube with trace + parallel!

  const [activeTab, setActiveTab] = useState<InputTab>('constructor');
  const [polyType, setPolyType] = useState<PolyhedronType>(
    initialUrlState?.p || defaultPreset.polyhedronType
  );
  const [baseOrientation, setBaseOrientation] = useState<BaseOrientation>(
    initialUrlState?.o || 'AB_front'
  );
  const [taskType, setTaskType] = useState<TaskType>(
    initialUrlState?.k || defaultPreset.taskType || 'section'
  );
  const [linePlaneSpec, setLinePlaneSpec] = useState<LinePlaneTaskSpec | undefined>(
    initialUrlState?.lp || defaultPreset.linePlaneSpec
  );
  const [twoPlanesSpec, setTwoPlanesSpec] = useState<TwoPlanesTaskSpec | undefined>(
    initialUrlState?.tp || defaultPreset.twoPlanesSpec
  );
  const [elements, setElements] = useState<GivenElement[]>(
    initialUrlState?.e || defaultPreset.elements
  );
  const [problemText, setProblemText] = useState<string>(
    initialUrlState?.t || defaultPreset.problemText
  );

  // Camera & view controls
  const polyhedron = useMemo(
    () => getOrientedPolyhedron(polyType, baseOrientation),
    [polyType, baseOrientation]
  );
  const [projectionMode, setProjectionMode] = useState<ProjectionMode>('3d_interactive');
  const [azimuth, setAzimuth] = useState<number>(polyhedron.defaultCamera.azimuth);
  const [elevation, setElevation] = useState<number>(polyhedron.defaultCamera.elevation);

  // Step playback state — automatically dispatches to the right geometric solver!
  const sectionResult = useMemo(() => {
    if (taskType === 'line_plane_intersection' && linePlaneSpec) {
      return buildLinePlaneIntersection(polyhedron, linePlaneSpec);
    }
    if (taskType === 'planes_intersection' && twoPlanesSpec) {
      return buildTwoPlanesIntersection(polyhedron, twoPlanesSpec);
    }
    return buildSection(polyhedron, elements);
  }, [polyhedron, taskType, linePlaneSpec, twoPlanesSpec, elements]);
  const [currentStepIdx, setCurrentStepIdx] = useState<number>(() =>
    Math.max(0, sectionResult.steps.length - 1)
  );
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  // Text parser status
  const [textParseFeedback, setTextParseFeedback] = useState<{
    kind: 'ok' | 'warn' | 'err';
    msg: string;
  } | null>(null);
  const [isAiParsingText, setIsAiParsingText] = useState<boolean>(false);

  // Parallel line selector in constructor (any two vertices — edges, face diagonals, or space diagonals like BD1)
  const [parV1, setParV1] = useState<string>(polyhedron.vertices[1]?.id || 'B');
  const [parV2, setParV2] = useState<string>(polyhedron.vertices[polyhedron.vertices.length - 1]?.id || 'D1');

  // Copy/share feedback
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [copiedTextSteps, setCopiedTextSteps] = useState<boolean>(false);

  const svgRef = useRef<SVGSVGElement | null>(null);

  // Jump to final step whenever problem changes
  useEffect(() => {
    setIsPlaying(false);
    if (sectionResult.steps.length > 0) {
      setCurrentStepIdx(sectionResult.steps.length - 1);
    } else {
      setCurrentStepIdx(0);
    }
  }, [sectionResult]);

  // Auto-advance timer when playing step-by-step
  useEffect(() => {
    if (!isPlaying || !sectionResult.success) return;
    const timer = window.setInterval(() => {
      setCurrentStepIdx((prev) => {
        if (prev >= sectionResult.steps.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1800);
    return () => window.clearInterval(timer);
  }, [isPlaying, sectionResult]);

  const handlePolyhedronChange = (newType: PolyhedronType) => {
    setPolyType(newType);
    const nextPoly = POLYHEDRA[newType];
    setAzimuth(nextPoly.defaultCamera.azimuth);
    setElevation(nextPoly.defaultCamera.elevation);
    setParV1(nextPoly.vertices[1]?.id || nextPoly.vertices[0]?.id || '');
    setParV2(nextPoly.vertices[nextPoly.vertices.length - 1]?.id || '');

    // Load a default preset for that polyhedron so student immediately sees a valid example
    const matchingPreset = PROBLEM_PRESETS.find(
      (pr) => pr.polyhedronType === newType && (!pr.taskType || pr.taskType === 'section')
    );
    setTaskType('section');
    setLinePlaneSpec(undefined);
    setTwoPlanesSpec(undefined);
    if (matchingPreset) {
      setElements(matchingPreset.elements);
      setProblemText(matchingPreset.problemText);
    } else {
      setElements([]);
    }
  };

  const applyParsedResultToState = (res: ParseResult, detectedOrientation?: BaseOrientation) => {
    const targetPoly = POLYHEDRA[res.polyhedronType];
    setPolyType(res.polyhedronType);
    setAzimuth(targetPoly.defaultCamera.azimuth);
    setElevation(targetPoly.defaultCamera.elevation);
    if (detectedOrientation) {
      setBaseOrientation(detectedOrientation);
      setProjectionMode('textbook_oblique');
    }

    const nextTask: TaskType = res.taskType || 'section';
    setTaskType(nextTask);
    setLinePlaneSpec(res.linePlaneSpec);
    setTwoPlanesSpec(res.twoPlanesSpec);
    setElements(res.elements);
  };

  const getNextPointLabel = (currentEls: GivenElement[]): string => {
    const used = new Set<string>([
      ...polyhedron.vertices.map((v) => v.label),
      ...currentEls.map((el) =>
        el.kind !== 'parallel_edge' &&
        el.kind !== 'parallel_line' &&
        el.kind !== 'perpendicular_line' &&
        el.kind !== 'given_line'
          ? el.label
          : ''
      ),
    ]);
    for (const c of POINT_NAME_POOL) {
      if (!used.has(c)) return c;
    }
    return `M${currentEls.length + 1}`;
  };

  const handleCanvasAddEdgePoint = (edgeId: string, v1: string, v2: string, ratio: number) => {
    setTaskType('section');
    setElements((prev) => {
      // If we already have 3 elements and all 3 define a full plane, replace the oldest or allow up to 3?
      // Better UX: if already >= 3 elements, replace the last one OR let user clear; actually replacing when >= 3 only if they want, or cap at 3 with sliding window!
      // Let's check: if user clicks an edge that ALREADY has an edge_point, move that point's ratio!
      const existingIdx = prev.findIndex((el) => el.kind === 'edge_point' && el.edgeId === edgeId);
      if (existingIdx !== -1) {
        const updated = [...prev];
        const old = updated[existingIdx];
        if (old.kind === 'edge_point') {
          updated[existingIdx] = { ...old, v1, v2, ratio };
        }
        return updated;
      }

      const base = prev.length >= 3 ? prev.slice(1) : prev;
      const lbl = getNextPointLabel(base);
      return [
        ...base,
        {
          kind: 'edge_point',
          id: `ep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          label: lbl,
          edgeId,
          v1,
          v2,
          ratio,
        },
      ];
    });
  };

  const handleCanvasAddVertexPoint = (vertexId: string) => {
    const vObj = polyhedron.vertices.find((v) => v.id === vertexId);
    if (!vObj) return;
    setTaskType('section');

    setElements((prev) => {
      // Toggle off if clicking an already selected vertex!
      if (prev.some((el) => el.kind === 'vertex_point' && el.vertexId === vertexId)) {
        return prev.filter((el) => !(el.kind === 'vertex_point' && el.vertexId === vertexId));
      }
      const base = prev.length >= 3 ? prev.slice(1) : prev;
      return [
        ...base,
        {
          kind: 'vertex_point',
          id: `vp-${vertexId}-${Date.now()}`,
          label: vObj.label,
          vertexId,
        },
      ];
    });
  };

  const handleAddParallelLine = () => {
    if (!parV1 || !parV2 || parV1 === parV2) return;
    setTaskType('section');
    const v1L = polyhedron.vertices.find((v) => v.id === parV1)?.label || parV1;
    const v2L = polyhedron.vertices.find((v) => v.id === parV2)?.label || parV2;
    setElements((prev) => {
      const base = prev.length >= 3 ? prev.slice(1) : prev;
      return [
        ...base,
        {
          kind: 'parallel_line',
          id: `par-line-${parV1}-${parV2}-${Date.now()}`,
          p1: { kind: 'vertex', vertexId: parV1 },
          p2: { kind: 'vertex', vertexId: parV2 },
          label: `${v1L}${v2L}`,
        },
      ];
    });
  };

  const handleParseTextLocal = () => {
    if (!problemText.trim()) return;
    const res = parseProblemTextLocal(problemText);
    applyParsedResultToState(res);

    const targetPoly = POLYHEDRA[res.polyhedronType];
    const isComplete =
      res.taskType === 'line_plane_intersection' ||
      res.taskType === 'planes_intersection' ||
      res.elements.reduce((acc, el) => acc + (el.kind === 'given_line' ? 2 : 1), 0) >= 3;

    if (isComplete) {
      setTextParseFeedback({
        kind: 'ok',
        msg: `Условие успешно разобрано (${targetPoly.name}): ${res.recognizedSummary.join(', ')}.`,
      });
    } else {
      setTextParseFeedback({
        kind: 'warn',
        msg:
          res.warnings[0] ||
          'Часть условий не удалось однозначно извлечь локальным парсером — нажмите «ИИ-разбор» для свободной формулировки.',
      });
    }
  };

  const handleParseTextWithAI = async () => {
    if (!problemText.trim()) return;
    setIsAiParsingText(true);
    setTextParseFeedback(null);
    try {
      const res = await parseWithAI({ apiKey: getSavedGeminiKey(), problemText });
      applyParsedResultToState(res);
      setTextParseFeedback({
        kind: 'ok',
        msg: `ИИ успешно разобрал условие: ${res.recognizedSummary.join('; ')}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка обращения к ИИ';
      if (msg.startsWith('NEEDS_KEY:')) {
        handleParseTextLocal();
        setTextParseFeedback({
          kind: 'warn',
          msg: 'Серверный ключ GEMINI_API_KEY ещё не добавлен — выполнен разбор встроенным бесплатным парсером.',
        });
      } else {
        setTextParseFeedback({
          kind: 'err',
          msg,
        });
      }
    } finally {
      setIsAiParsingText(false);
    }
  };

  const handleShareLink = async () => {
    const hash = encodeStateToHash({
      p: polyType,
      e: elements,
      t: problemText,
      o: baseOrientation,
      k: taskType,
      lp: linePlaneSpec,
      tp: twoPlanesSpec,
    });
    window.history.replaceState(null, '', hash);
    const fullUrl = window.location.href;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // fallback
    }
  };

  const handleDownloadSvg = () => {
    const svg = svgRef.current;
    if (!svg) return;
    const serializer = new XMLSerializer();
    let source = serializer.serializeToString(svg);
    if (!source.match(/^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)) {
      source = source.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sechenie-${polyType}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopySolutionText = async () => {
    if (!sectionResult.success) return;
    const lines = [
      `Построение сечения ${polyhedron.genitiveName}`,
      `Дано: ${sectionResult.givenDescription}`,
      '',
      ...sectionResult.steps.map(
        (st) => `${st.stepNumber}. ${st.title} [${st.ruleBadge}]\n   ${st.explanation}`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedTextSteps(true);
      setTimeout(() => setCopiedTextSteps(false), 2500);
    } catch {
      // ignore
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
              <Box className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900 sm:text-lg">
                  Стереометрия 10 • Построение сечений
                </h1>
                <span className="hidden rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 sm:inline-block">
                  Интерактивный тренажёр
                </span>
              </div>
              <p className="text-xs text-slate-500">
                По условию задачи или готовому чертежу — с пошаговым обоснованием
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShareLink}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 cursor-pointer transition"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Ссылка скопирована!
                </>
              ) : (
                <>
                  <Share2 className="h-3.5 w-3.5 text-indigo-600" />
                  Поделиться задачей
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadSvg}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shadow-2xs hover:bg-slate-800 cursor-pointer transition"
            >
              <Download className="h-3.5 w-3.5" />
              Скачать чертёж (SVG)
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Grid */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* LEFT COLUMN: Input Mode Tabs & Problem Setup (5 cols) */}
          <div className="space-y-5 lg:col-span-5">
            {/* Input Mode Switcher */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
              <div className="mb-4 flex flex-wrap gap-1.5 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('constructor')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    activeTab === 'constructor'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MousePointerClick className="h-3.5 w-3.5 shrink-0" />
                  <span>Конструктор</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('text')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    activeTab === 'text'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span>По условию</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('image')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    activeTab === 'image'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>По чертежу</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('combo')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    activeTab === 'combo'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                  <span>Условие + чертёж</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('presets')}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    activeTab === 'presets'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>Примеры</span>
                </button>
              </div>

              {/* TAB 1: Interactive Constructor */}
              {activeTab === 'constructor' && (
                <div className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Выберите многогранник (10 класс):
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {POLYHEDRON_LIST.map((p) => (
                        <button
                          key={p.type}
                          type="button"
                          onClick={() => handlePolyhedronChange(p.type)}
                          className={`rounded-xl border px-3 py-2 text-left transition cursor-pointer ${
                            polyType === p.type
                              ? 'border-indigo-600 bg-indigo-50/70 text-indigo-950 ring-1 ring-indigo-600'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          <div className="text-xs font-bold leading-snug">{p.name.split(' ')[0]}</div>
                          <div className="truncate text-[11px] text-slate-500">
                            {p.name.split(' ').slice(1).join(' ')}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {(polyType === 'cube' ||
                    polyType === 'parallelepiped' ||
                    polyType === 'quad_pyramid') && (
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                        Раскладка вершин основания (как на вашем чертеже):
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setBaseOrientation('AB_front')}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                            baseOrientation === 'AB_front'
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Спереди ребро AB
                        </button>
                        <button
                          type="button"
                          onClick={() => setBaseOrientation('AD_front')}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                            baseOrientation === 'AD_front'
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Спереди ребро AD
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl bg-indigo-50/60 border border-indigo-100 p-3 text-xs text-indigo-950 leading-relaxed">
                    <strong>Как задать точки:</strong> просто кликайте мышкой или пальцем прямо по рёбрам или вершинам многогранника на чертеже справа! Ниже можно точно настроить положение каждой точки.
                  </div>

                  {/* Optional parallel line/edge/diagonal rule */}
                  <div className="pt-1 border-t border-slate-100">
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Дополнительно: параллельно прямой / диагонали / ребру
                    </label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={parV1}
                        onChange={(e) => setParV1(e.target.value)}
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
                      >
                        {polyhedron.vertices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <span className="text-xs text-slate-400">—</span>
                      <select
                        value={parV2}
                        onChange={(e) => setParV2(e.target.value)}
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-800"
                      >
                        {polyhedron.vertices.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAddParallelLine}
                        disabled={parV1 === parV2}
                        className="flex-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 cursor-pointer"
                      >
                        + Параллельно ∥
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: Problem Text Input */}
              {activeTab === 'text' && (
                <div className="space-y-3.5">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Введите или вставьте текст задачи:
                    </label>
                    <textarea
                      rows={4}
                      value={problemText}
                      onChange={(e) => setProblemText(e.target.value)}
                      placeholder="Например: В кубе ABCDA1B1C1D1 точка M — середина AA1, N — середина CC1. Постройте линию пересечения плоскостей (B1MN) и (ABCD)."
                      className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none"
                    />
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {[
                        {
                          label: 'Прямая + точка',
                          txt: 'В правильной четырёхугольной пирамиде SABCD постройте сечение плоскостью, проходящей через прямую AC и точку M — середину ребра SD.',
                        },
                        {
                          label: 'Прямая ∩ плоскость',
                          txt: 'В тетраэдре DABC точка M — середина ребра AD, точка N делит ребро BD в отношении 1:2, считая от вершины D. Постройте точку пересечения прямой MN с плоскостью ABC.',
                        },
                        {
                          label: 'Пересечение плоскостей',
                          txt: 'В кубе ABCDA1B1C1D1 точка M — середина ребра AA1, точка N — середина ребра CC1. Постройте линию пересечения плоскостей (B1MN) и (ABCD).',
                        },
                      ].map((sample) => (
                        <button
                          key={sample.label}
                          type="button"
                          onClick={() => {
                            setProblemText(sample.txt);
                            const res = parseProblemTextLocal(sample.txt);
                            applyParsedResultToState(res);
                            setTextParseFeedback({
                              kind: 'ok',
                              msg: `Пример загружен и построен: ${res.recognizedSummary.join(', ')}`,
                            });
                          }}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 cursor-pointer transition"
                        >
                          + {sample.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleParseTextLocal}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 cursor-pointer transition"
                    >
                      <Layers className="h-4 w-4" />
                      Построить по тексту
                    </button>
                    <button
                      type="button"
                      onClick={handleParseTextWithAI}
                      disabled={isAiParsingText}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 cursor-pointer transition"
                      title="Разобрать сложную свободную формулировку с помощью Gemini AI"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {isAiParsingText ? 'Анализ...' : 'ИИ-разбор'}
                    </button>
                  </div>

                  {textParseFeedback && (
                    <div
                      className={`rounded-xl border p-3 text-xs leading-relaxed ${
                        textParseFeedback.kind === 'ok'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : textParseFeedback.kind === 'warn'
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-rose-200 bg-rose-50 text-rose-900'
                      }`}
                    >
                      {textParseFeedback.msg}
                    </div>
                  )}

                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-[11px] text-slate-600 space-y-1">
                    <div className="font-semibold text-slate-700">Автоматически определяет тип задачи по тексту:</div>
                    <p>
                      • <strong>Сечение по 3 точкам</strong> или <strong>по прямой и точке</strong> (напр., «через прямую AC и точку M»).
                    </p>
                    <p>
                      • <strong>Точка пересечения прямой с плоскостью</strong> (напр., «постройте точку пересечения прямой MN с плоскостью ABC»).
                    </p>
                    <p>
                      • <strong>Линия пересечения двух плоскостей</strong> (напр., «постройте прямую пересечения плоскостей (B₁MN) и (ABCD)»).
                    </p>
                  </div>
                </div>
              )}

              {/* TAB 3: Image / Ready Drawing Input */}
              {activeTab === 'image' && (
                <ImageProblemImporter
                  key="importer-image"
                  mode="image_only"
                  currentPolyType={polyType}
                  baseOrientation={baseOrientation}
                  onSelectPolyType={handlePolyhedronChange}
                  onChangeOrientation={setBaseOrientation}
                  onClearElements={() => setElements([])}
                  onApplyParsedProblem={(newPoly, newEls, summary, detectedOrientation, fullParsed) => {
                    if (fullParsed) {
                      applyParsedResultToState(fullParsed, detectedOrientation);
                    } else {
                      if (newPoly !== polyType) {
                        setPolyType(newPoly);
                        setAzimuth(POLYHEDRA[newPoly].defaultCamera.azimuth);
                        setElevation(POLYHEDRA[newPoly].defaultCamera.elevation);
                      }
                      if (detectedOrientation) {
                        setBaseOrientation(detectedOrientation);
                        setProjectionMode('textbook_oblique');
                      }
                      setTaskType('section');
                      setElements(newEls);
                    }
                    if (summary) setProblemText(summary);
                  }}
                />
              )}

              {/* TAB 4: Combined Condition Text + Drawing Input */}
              {activeTab === 'combo' && (
                <ImageProblemImporter
                  key="importer-combo"
                  mode="text_and_image"
                  currentPolyType={polyType}
                  baseOrientation={baseOrientation}
                  onSelectPolyType={handlePolyhedronChange}
                  onChangeOrientation={setBaseOrientation}
                  onClearElements={() => setElements([])}
                  onApplyParsedProblem={(newPoly, newEls, summary, detectedOrientation, fullParsed) => {
                    if (fullParsed) {
                      applyParsedResultToState(fullParsed, detectedOrientation);
                    } else {
                      if (newPoly !== polyType) {
                        setPolyType(newPoly);
                        setAzimuth(POLYHEDRA[newPoly].defaultCamera.azimuth);
                        setElevation(POLYHEDRA[newPoly].defaultCamera.elevation);
                      }
                      if (detectedOrientation) {
                        setBaseOrientation(detectedOrientation);
                        setProjectionMode('textbook_oblique');
                      }
                      setTaskType('section');
                      setElements(newEls);
                    }
                    if (summary) setProblemText(summary);
                  }}
                />
              )}

              {/* TAB 5: School Presets */}
              {activeTab === 'presets' && (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {PROBLEM_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setPolyType(preset.polyhedronType);
                        const pDef = POLYHEDRA[preset.polyhedronType];
                        setAzimuth(pDef.defaultCamera.azimuth);
                        setElevation(pDef.defaultCamera.elevation);
                        setTaskType(preset.taskType || 'section');
                        setLinePlaneSpec(preset.linePlaneSpec);
                        setTwoPlanesSpec(preset.twoPlanesSpec);
                        setElements(preset.elements);
                        setProblemText(preset.problemText);
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-indigo-400 hover:bg-indigo-50/30 cursor-pointer"
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">{preset.title}</span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            preset.difficulty === 'Базовый'
                              ? 'bg-emerald-100 text-emerald-800'
                              : preset.difficulty === 'Средний'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-purple-100 text-purple-800'
                          }`}
                        >
                          {preset.difficulty}
                        </span>
                      </div>
                      <p className="text-[11px] leading-relaxed text-slate-600">{preset.problemText}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Active Given Elements Editor Card */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  {taskType === 'line_plane_intersection'
                    ? 'Режим: Прямая ∩ Плоскость'
                    : taskType === 'planes_intersection'
                    ? 'Режим: Пересечение двух плоскостей'
                    : `Заданные элементы сечения (${elements.length})`}
                </h2>
                {(elements.length > 0 || taskType !== 'section') && (
                  <button
                    type="button"
                    onClick={() => {
                      setTaskType('section');
                      setLinePlaneSpec(undefined);
                      setTwoPlanesSpec(undefined);
                      setElements([]);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Сбросить
                  </button>
                )}
              </div>

              {taskType === 'line_plane_intersection' && linePlaneSpec ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs text-emerald-950 space-y-1">
                  <div className="font-semibold">
                    Построение точки пересечения прямой с плоскостью {linePlaneSpec.planeLabel || ''}
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    Задача распознана автоматически из условия. Чтобы перейти к ручному сечению по точкам, кликните на любое ребро чертежа или нажмите «Сбросить».
                  </div>
                </div>
              ) : taskType === 'planes_intersection' && twoPlanesSpec ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs text-emerald-950 space-y-1">
                  <div className="font-semibold">
                    Построение линии пересечения плоскостей {twoPlanesSpec.plane1Label || 'α'} и{' '}
                    {twoPlanesSpec.plane2Label || 'β'}
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    Задача распознана автоматически из условия. Искомая прямая выделена зелёным цветом на чертеже.
                  </div>
                </div>
              ) : elements.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-5 text-center text-xs text-slate-500">
                  Точки ещё не выбраны. Кликните на любые 3 ребра или вершины на чертеже, либо введите условие задачи текстом!
                </div>
              ) : (
                <div className="space-y-2.5">
                  {elements.map((el) => {
                    if (el.kind === 'edge_point') {
                      const v1L = polyhedron.vertices.find((v) => v.id === el.v1)?.label || el.v1;
                      const v2L = polyhedron.vertices.find((v) => v.id === el.v2)?.label || el.v2;
                      return (
                        <div
                          key={el.id}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">
                                {el.label}
                              </span>
                              <select
                                value={el.edgeId}
                                onChange={(e) => {
                                  const nextEdge = polyhedron.edges.find(
                                    (ed) => ed.id === e.target.value
                                  );
                                  if (!nextEdge) return;
                                  setElements((prev) =>
                                    prev.map((item) =>
                                      item.id === el.id && item.kind === 'edge_point'
                                        ? {
                                            ...item,
                                            edgeId: nextEdge.id,
                                            v1: nextEdge.v1,
                                            v2: nextEdge.v2,
                                          }
                                        : item
                                    )
                                  );
                                }}
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800 hover:border-indigo-300 focus:border-indigo-500 focus:outline-none cursor-pointer"
                                title="Сменить ребро для этой точки"
                              >
                                {polyhedron.edges.map((ed) => {
                                  const ev1 =
                                    polyhedron.vertices.find((v) => v.id === ed.v1)?.label || ed.v1;
                                  const ev2 =
                                    polyhedron.vertices.find((v) => v.id === ed.v2)?.label || ed.v2;
                                  return (
                                    <option key={ed.id} value={ed.id}>
                                      Ребро {ev1}
                                      {ev2}
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                            <div className="flex items-center gap-1">
                              {[
                                { label: '1:2', val: 0.33 },
                                { label: 'Сер.', val: 0.5 },
                                { label: '2:1', val: 0.67 },
                              ].map((btn) => (
                                <button
                                  key={btn.label}
                                  type="button"
                                  onClick={() =>
                                    setElements((prev) =>
                                      prev.map((item) =>
                                        item.id === el.id && item.kind === 'edge_point'
                                          ? { ...item, ratio: btn.val }
                                          : item
                                      )
                                    )
                                  }
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold cursor-pointer ${
                                    Math.abs(el.ratio - btn.val) < 0.03
                                      ? 'bg-indigo-600 text-white'
                                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  {btn.label}
                                </button>
                              ))}
                              <button
                                type="button"
                                onClick={() => setElements((prev) => prev.filter((i) => i.id !== el.id))}
                                className="ml-1 rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                                title="Удалить точку"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 px-1">
                            <span className="text-[11px] font-semibold text-slate-500">{v1L}</span>
                            <input
                              type="range"
                              min={0.1}
                              max={0.9}
                              step={0.01}
                              value={el.ratio}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value);
                                setElements((prev) =>
                                  prev.map((item) =>
                                    item.id === el.id && item.kind === 'edge_point'
                                      ? { ...item, ratio: val }
                                      : item
                                  )
                                );
                              }}
                              className="h-1.5 flex-1 accent-indigo-600 cursor-pointer"
                            />
                            <span className="text-[11px] font-semibold text-slate-500">{v2L}</span>
                          </div>
                        </div>
                      );
                    }

                    if (el.kind === 'vertex_point') {
                      return (
                        <div
                          key={el.id}
                          className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-red-600 text-xs font-bold text-white">
                              {el.label}
                            </span>
                            <span className="text-xs font-semibold text-slate-800">
                              Вершина многогранника {el.label}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setElements((prev) => prev.filter((i) => i.id !== el.id))}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    }

                    if (el.kind === 'given_line') {
                      const lineTxt = el.label || 'прямая';
                      return (
                        <div
                          key={el.id}
                          className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/50 p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 px-2 items-center justify-center rounded-full bg-red-600 text-[11px] font-bold text-white">
                              Прямая
                            </span>
                            <span className="text-xs font-semibold text-slate-800">
                              Задана прямая {lineTxt}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setElements((prev) => prev.filter((i) => i.id !== el.id))}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    }

                    if (el.kind === 'perpendicular_line') {
                      const lineTxt = el.label || 'прямой';
                      return (
                        <div
                          key={el.id}
                          className="flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50/60 p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-sky-600 text-xs font-bold text-white">
                              ⊥
                            </span>
                            <span className="text-xs font-semibold text-sky-950">
                              Плоскость перпендикулярна прямой {lineTxt}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setElements((prev) => prev.filter((i) => i.id !== el.id))}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    }

                    if (el.kind === 'parallel_line') {
                      const lineTxt = el.label || 'прямой';
                      return (
                        <div
                          key={el.id}
                          className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/50 p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">
                              ∥
                            </span>
                            <span className="text-xs font-semibold text-indigo-950">
                              Плоскость параллельна прямой {lineTxt}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setElements((prev) => prev.filter((i) => i.id !== el.id))}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    }

                    if (el.kind === 'parallel_edge') {
                      const v1L = polyhedron.vertices.find((v) => v.id === el.v1)?.label || el.v1;
                      const v2L = polyhedron.vertices.find((v) => v.id === el.v2)?.label || el.v2;
                      return (
                        <div
                          key={el.id}
                          className="flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50/50 p-2.5"
                        >
                          <div className="flex items-center gap-2">
                            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 text-xs font-bold text-white">
                              ∥
                            </span>
                            <span className="text-xs font-semibold text-indigo-950">
                              Плоскость параллельна ребру {v1L}
                              {v2L}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setElements((prev) => prev.filter((i) => i.id !== el.id))}
                            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    }

                    return null;
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Drawing Canvas + Step-by-step Construction Player & Commentary (7 cols) */}
          <div className="space-y-5 lg:col-span-7">
            {/* View Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-2xs">
              <div className="flex items-center gap-1.5 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setProjectionMode('3d_interactive')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    projectionMode === '3d_interactive'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Интерактивный 3D-вид
                </button>
                <button
                  type="button"
                  onClick={() => setProjectionMode('textbook_oblique')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    projectionMode === 'textbook_oblique'
                      ? 'bg-white text-indigo-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Чертёж как в учебнике (2D)
                </button>
              </div>

              <div className="flex items-center gap-2">
                {sectionResult.success && (
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
                    {sectionResult.resultBadgeText
                      ? sectionResult.resultBadgeText
                      : `Сечение: ${sectionResult.polygonTypeName} ${sectionResult.sectionPolygon
                          .map((p) => p.label)
                          .join('')}`}
                  </span>
                )}
                {projectionMode === '3d_interactive' && (
                  <button
                    type="button"
                    onClick={() => {
                      setAzimuth(polyhedron.defaultCamera.azimuth);
                      setElevation(polyhedron.defaultCamera.elevation);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                    title="Сбросить ракурс камеры"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Ракурс
                  </button>
                )}
              </div>
            </div>

            {/* Interactive SVG Stereometry Drawing */}
            <StereometryCanvas
              polyhedron={polyhedron}
              sectionResult={sectionResult}
              currentStepIndex={currentStepIdx}
              projectionMode={projectionMode}
              azimuth={azimuth}
              elevation={elevation}
              onRotate={(az, el) => {
                setAzimuth(az);
                setElevation(el);
              }}
              interactiveClickEnabled={true}
              onAddPointOnEdge={handleCanvasAddEdgePoint}
              onAddVertexPoint={handleCanvasAddVertexPoint}
              svgRef={svgRef}
            />

            {/* Validation Warning OR Step-by-Step Construction Player & Commentary */}
            {!sectionResult.success ? (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950 shadow-2xs">
                <div className="font-bold mb-1">Ожидание корректного задания секущей плоскости</div>
                <p className="text-xs leading-relaxed text-amber-900/90">{sectionResult.error}</p>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
                {/* Player Header & Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Пошаговое построение и комментарии (оформление в тетрадь)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Шаг {currentStepIdx + 1} из {sectionResult.steps.length}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setCurrentStepIdx(0);
                      }}
                      disabled={currentStepIdx === 0}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      В начало
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setCurrentStepIdx((i) => Math.max(0, i - 1));
                      }}
                      disabled={currentStepIdx === 0}
                      className="inline-flex items-center rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      title="Предыдущий шаг"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (isPlaying) {
                          setIsPlaying(false);
                        } else {
                          if (currentStepIdx >= sectionResult.steps.length - 1) {
                            setCurrentStepIdx(0);
                          }
                          setIsPlaying(true);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          Пауза
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          Анимация шагов
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setCurrentStepIdx((i) => Math.min(sectionResult.steps.length - 1, i + 1));
                      }}
                      disabled={currentStepIdx >= sectionResult.steps.length - 1}
                      className="inline-flex items-center rounded-lg border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                      title="Следующий шаг"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setCurrentStepIdx(sectionResult.steps.length - 1);
                      }}
                      disabled={currentStepIdx >= sectionResult.steps.length - 1}
                      className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                    >
                      Готовый чертёж
                    </button>
                  </div>
                </div>

                {/* Step Progress Pills */}
                <div className="flex gap-1.5">
                  {sectionResult.steps.map((st, idx) => (
                    <button
                      key={st.stepNumber}
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setCurrentStepIdx(idx);
                      }}
                      className={`h-2 flex-1 rounded-full transition cursor-pointer ${
                        idx === currentStepIdx
                          ? 'bg-indigo-600'
                          : idx < currentStepIdx
                          ? 'bg-indigo-300'
                          : 'bg-slate-200 hover:bg-slate-300'
                      }`}
                      title={`Шаг ${st.stepNumber}: ${st.title}`}
                    />
                  ))}
                </div>

                {/* All Steps List (clickable, highlights active step) */}
                <div className="space-y-2.5">
                  {sectionResult.steps.map((st, idx) => {
                    const isActive = idx === currentStepIdx;
                    const isPast = idx < currentStepIdx;
                    return (
                      <div
                        key={st.stepNumber}
                        onClick={() => {
                          setIsPlaying(false);
                          setCurrentStepIdx(idx);
                        }}
                        className={`cursor-pointer rounded-xl border p-3.5 transition ${
                          isActive
                            ? 'border-indigo-500 bg-indigo-50/60 shadow-2xs'
                            : isPast
                            ? 'border-slate-200 bg-white hover:border-slate-300'
                            : 'border-slate-100 bg-slate-50/60 opacity-65 hover:opacity-95'
                        }`}
                      >
                        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                                isActive
                                  ? 'bg-indigo-600 text-white'
                                  : isPast
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {st.stepNumber}
                            </span>
                            <span className="text-xs font-bold text-slate-900">{st.title}</span>
                          </div>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              st.isFinalStep
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {st.ruleBadge}
                          </span>
                        </div>
                        <p className="pl-8 text-xs leading-relaxed text-slate-700">{st.explanation}</p>
                      </div>
                    );
                  })}
                </div>

                {/* Copy full solution button */}
                <div className="flex justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleCopySolutionText}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    {copiedTextSteps ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Описание скопировано в буфер!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Скопировать текст построения для тетради
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default App;
