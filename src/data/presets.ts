import { ProblemPreset } from '../types/geometry';

export const PROBLEM_PRESETS: ProblemPreset[] = [
  {
    id: 'cube-hexagon',
    title: 'Правильный шестиугольник в кубе',
    category: 'Куб',
    difficulty: 'Средний',
    problemText:
      'В кубе ABCDA₁B₁C₁D₁ постройте сечение плоскостью, проходящей через середины рёбер AB, BC и A₁D₁ (точки M, N и K).',
    polyhedronType: 'cube',
    elements: [
      { kind: 'edge_point', id: 'p1', label: 'M', edgeId: 'A-B', v1: 'A', v2: 'B', ratio: 0.5 },
      { kind: 'edge_point', id: 'p2', label: 'N', edgeId: 'B-C', v1: 'B', v2: 'C', ratio: 0.5 },
      { kind: 'edge_point', id: 'p3', label: 'K', edgeId: 'A1-D1', v1: 'A1', v2: 'D1', ratio: 0.5 },
    ],
  },
  {
    id: 'cube-pentagon',
    title: 'Пятиугольное сечение куба (метод следов + параллельность)',
    category: 'Куб',
    difficulty: 'Продвинутый',
    problemText:
      'В кубе ABCDA₁B₁C₁D₁ точка M — середина ребра AA₁, точка N — середина ребра BC. Постройте сечение куба плоскостью, проходящей через точки M, N и вершину D₁.',
    polyhedronType: 'cube',
    elements: [
      { kind: 'edge_point', id: 'p1', label: 'M', edgeId: 'A-A1', v1: 'A', v2: 'A1', ratio: 0.5 },
      { kind: 'edge_point', id: 'p2', label: 'N', edgeId: 'B-C', v1: 'B', v2: 'C', ratio: 0.5 },
      { kind: 'vertex_point', id: 'p3', label: 'D₁', vertexId: 'D1' },
    ],
  },
  {
    id: 'tetra-trace',
    title: 'Сечение тетраэдра методом следов (Рабинович)',
    category: 'Тетраэдр',
    difficulty: 'Средний',
    problemText:
      'В тетраэдре DABC точка M — середина ребра AD, точка N делит ребро BD в отношении 1:2, считая от вершины D, а точка K — середина ребра BC. Постройте сечение тетраэдра плоскостью MNK.',
    polyhedronType: 'tetrahedron',
    elements: [
      { kind: 'edge_point', id: 'p1', label: 'M', edgeId: 'A-D', v1: 'A', v2: 'D', ratio: 0.5 },
      { kind: 'edge_point', id: 'p2', label: 'N', edgeId: 'B-D', v1: 'D', v2: 'B', ratio: 0.33 },
      { kind: 'edge_point', id: 'p3', label: 'K', edgeId: 'B-C', v1: 'B', v2: 'C', ratio: 0.5 },
    ],
  },
  {
    id: 'pyramid-quad',
    title: 'Сечение четырёхугольной пирамиды SABCD',
    category: 'Пирамида',
    difficulty: 'Средний',
    problemText:
      'В правильной четырёхугольной пирамиде SABCD точки M и N — середины боковых рёбер SA и SB, а точка K делит ребро SC в отношении 2:1, считая от вершины S. Постройте сечение пирамиды плоскостью MNK.',
    polyhedronType: 'quad_pyramid',
    elements: [
      { kind: 'edge_point', id: 'p1', label: 'M', edgeId: 'A-S', v1: 'S', v2: 'A', ratio: 0.5 },
      { kind: 'edge_point', id: 'p2', label: 'N', edgeId: 'B-S', v1: 'S', v2: 'B', ratio: 0.5 },
      { kind: 'edge_point', id: 'p3', label: 'K', edgeId: 'C-S', v1: 'S', v2: 'C', ratio: 0.68 },
    ],
  },
  {
    id: 'tri-prism-sec',
    title: 'Сечение треугольной призмы ABCA₁B₁C₁',
    category: 'Призма',
    difficulty: 'Базовый',
    problemText:
      'В треугольной призме ABCA₁B₁C₁ постройте сечение плоскостью, проходящей через точки M — середину AA₁, N — середину BB₁ и K — середину B₁C₁.',
    polyhedronType: 'tri_prism',
    elements: [
      { kind: 'edge_point', id: 'p1', label: 'M', edgeId: 'A-A1', v1: 'A', v2: 'A1', ratio: 0.5 },
      { kind: 'edge_point', id: 'p2', label: 'N', edgeId: 'B-B1', v1: 'B', v2: 'B1', ratio: 0.4 },
      { kind: 'edge_point', id: 'p3', label: 'K', edgeId: 'B1-C1', v1: 'B1', v2: 'C1', ratio: 0.5 },
    ],
  },
  {
    id: 'parallelepiped-parallel',
    title: 'Сечение параллельно ребру (параллелепипед)',
    category: 'Параллелепипед',
    difficulty: 'Средний',
    problemText:
      'В прямоугольном параллелепипеде ABCDA₁B₁C₁D₁ постройте сечение через середину ребра AB (точку M), вершину D₁ параллельно ребру BC.',
    polyhedronType: 'parallelepiped',
    elements: [
      { kind: 'edge_point', id: 'p1', label: 'M', edgeId: 'A-B', v1: 'A', v2: 'B', ratio: 0.5 },
      { kind: 'vertex_point', id: 'p2', label: 'D₁', vertexId: 'D1' },
      { kind: 'parallel_edge', id: 'p3', edgeId: 'B-C', v1: 'B', v2: 'C' },
    ],
  },
  {
    id: 'hex-prism-sec',
    title: 'Сечение правильной шестиугольной призмы',
    category: 'Шестиугольная призма',
    difficulty: 'Продвинутый',
    problemText:
      'В правильной шестиугольной призме ABCDEFA₁B₁C₁D₁E₁F₁ постройте сечение через середины рёбер AB и BC (точки M и N) и вершину E₁.',
    polyhedronType: 'hex_prism',
    elements: [
      { kind: 'edge_point', id: 'p1', label: 'M', edgeId: 'A-B', v1: 'A', v2: 'B', ratio: 0.5 },
      { kind: 'edge_point', id: 'p2', label: 'N', edgeId: 'B-C', v1: 'B', v2: 'C', ratio: 0.5 },
      { kind: 'vertex_point', id: 'p3', label: 'E₁', vertexId: 'E1' },
    ],
  },
  {
    id: 'line-and-point-sec',
    title: 'Сечение по данной прямой и точке (диагональ AC и точка M)',
    category: 'Прямая и точка',
    difficulty: 'Базовый',
    problemText:
      'В правильной четырёхугольной пирамиде SABCD постройте сечение плоскостью, проходящей через прямую AC и точку M — середину ребра SD.',
    polyhedronType: 'quad_pyramid',
    taskType: 'section',
    elements: [
      {
        kind: 'given_line',
        id: 'gl-1',
        p1: { kind: 'vertex', vertexId: 'A' },
        p2: { kind: 'vertex', vertexId: 'C' },
        label: 'AC',
      },
      { kind: 'edge_point', id: 'p-m', label: 'M', edgeId: 'D-S', v1: 'S', v2: 'D', ratio: 0.5 },
    ],
  },
  {
    id: 'line-plane-inter',
    title: 'Точка пересечения прямой с плоскостью основания',
    category: 'Прямая ∩ Плоскость',
    difficulty: 'Средний',
    problemText:
      'В тетраэдре DABC точка M — середина ребра AD, точка N делит ребро BD в отношении 1:2, считая от вершины D. Постройте точку пересечения прямой MN с плоскостью ABC.',
    polyhedronType: 'tetrahedron',
    taskType: 'line_plane_intersection',
    elements: [],
    linePlaneSpec: {
      lineP1: { kind: 'edge', v1: 'A', v2: 'D', ratio: 0.5, label: 'M' },
      lineP2: { kind: 'edge', v1: 'D', v2: 'B', ratio: 0.33, label: 'N' },
      planePoints: [
        { kind: 'vertex', vertexId: 'A' },
        { kind: 'vertex', vertexId: 'B' },
        { kind: 'vertex', vertexId: 'C' },
      ],
      planeLabel: '(ABC)',
    },
  },
  {
    id: 'two-planes-inter',
    title: 'Линия пересечения двух плоскостей в кубе',
    category: 'Плоскость ∩ Плоскость',
    difficulty: 'Средний',
    problemText:
      'В кубе ABCDA₁B₁C₁D₁ точка M — середина AA₁, точка N — середина CC₁. Постройте линию пересечения плоскостей (B₁MN) и (ABCD).',
    polyhedronType: 'cube',
    taskType: 'planes_intersection',
    elements: [],
    twoPlanesSpec: {
      plane1Points: [
        { kind: 'vertex', vertexId: 'B1' },
        { kind: 'edge', v1: 'A', v2: 'A1', ratio: 0.5, label: 'M' },
        { kind: 'edge', v1: 'C', v2: 'C1', ratio: 0.5, label: 'N' },
      ],
      plane1Label: '(B₁MN)',
      plane2Points: [
        { kind: 'vertex', vertexId: 'A' },
        { kind: 'vertex', vertexId: 'B' },
        { kind: 'vertex', vertexId: 'C' },
      ],
      plane2Label: '(ABCD)',
    },
  },
  {
      id: 'parallelepiped-parallel-diag',
    title: 'Сечение параллельно диагонали BD₁ (через точки M и N)',
    category: 'Параллелепипед',
    difficulty: 'Продвинутый',
    problemText:
      'В прямоугольном параллелепипеде ABCDA₁B₁C₁D₁ точки M и N лежат на рёбрах A₁D₁ и D₁C₁. Постройте сечение параллелепипеда плоскостью, проходящей через точки M и N параллельно прямой BD₁.',
    polyhedronType: 'parallelepiped',
    taskType: 'section',
    elements: [
      { kind: 'edge_point', id: 'p-m', label: 'M', edgeId: 'A1-D1', v1: 'A1', v2: 'D1', ratio: 0.5 },
      { kind: 'edge_point', id: 'p-n', label: 'N', edgeId: 'C1-D1', v1: 'D1', v2: 'C1', ratio: 0.67 },
      {
        kind: 'parallel_line',
        id: 'par-bd1',
        p1: { kind: 'vertex', vertexId: 'B' },
        p2: { kind: 'vertex', vertexId: 'D1' },
        label: 'BD₁',
      },
    ],
  },
];
