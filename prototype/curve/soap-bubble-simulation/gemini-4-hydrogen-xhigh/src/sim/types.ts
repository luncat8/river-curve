export interface Vertex {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fx: number;
  fy: number;
  degree: number;
}

export interface Edge {
  id: number;
  v0: number;
  v1: number;
  restLength: number;
  /** Cell ID to the left/interior of directed half-edge v0 -> v1 (-1 = exterior/ambient) */
  prevCell01: number;
  /** Cell ID to the left/interior of directed half-edge v1 -> v0 (-1 = exterior/ambient) */
  prevCell10: number;
}

export interface HalfEdge {
  index: number;
  edgeIndex: number;
  from: number;
  to: number;
  angle: number;
  twin: number;
  next: number;
  prevCellId: number;
}

export interface Cycle {
  id: number;
  vertexIds: number[];
  halfEdgeIndices: number[];
  signedArea: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  interiorX: number;
  interiorY: number;
  parentId: number;
}

export interface Cell {
  id: number;
  vertexIds: number[];
  halfEdgeIndices: number[];
  rawArea: number;
  effectiveArea: number;
  gasAmount: number; // nRT constant (PV = nRT)
  pressure: number;
  parentId: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  interiorX: number;
  interiorY: number;
  hue: number;
}

export type MediumStyle = 'soap' | 'water';
export type MagnetPolarity = 'pull' | 'push';
export type InteractionTool = 'magnetGas' | 'sculptLmb' | 'drawCurve';
export type PresetId = 'foam' | 'pipes' | 'lattice' | 'nested' | 'empty';

export interface SimParams {
  segmentMin: number;
  segmentMax: number;
  surfaceTension: number;
  elasticStiffness: number;
  plasticRelaxRate: number;
  bendingStiffness: number;
  junctionRelaxRate: number;
  frictionDamping: number;
  maxRelaxSpeed: number;
  ambientPressure: number;
  pressureScale: number;
  gasPumpRate: number;
  brushRadius: number;
  magnetRadiusMultiplier: number;
  magnetStrength: number;
  magnetPolarity: MagnetPolarity;
  autoMerge: boolean;
  borderMargin: number;
  mediumStyle: MediumStyle;
  showPressureLabels: boolean;
}

export const DEFAULT_SIM_PARAMS: SimParams = {
  segmentMin: 7,
  segmentMax: 15,
  surfaceTension: 0.22,       // Low surface tension so pipes & sculpted curves persist
  elasticStiffness: 0.56,     // Gentle partial elastic return
  plasticRelaxRate: 0.85,     // Rest length slowly adapts -> no resin rubber-band snap-back
  bendingStiffness: 0.65,     // Biharmonic fairness keeps smooth shapes & open pipes
  junctionRelaxRate: 0.55,    // Slow angle relaxation toward 2pi/deg (e.g. 120 deg)
  frictionDamping: 7.2,       // Viscous damping for calm slow px/s behavior
  maxRelaxSpeed: 54,          // Slow px/s relaxation speed cap
  ambientPressure: 1.0,
  pressureScale: 135,
  gasPumpRate: 14000,         // Smooth rate of gas added (LMB) / sunk (RMB) per sec
  brushRadius: 26,
  magnetRadiusMultiplier: 3.4,
  magnetStrength: 0.85,
  magnetPolarity: 'pull',
  autoMerge: true,
  borderMargin: 24,
  mediumStyle: 'soap',
  showPressureLabels: false,
};

export interface PointerState {
  inside: boolean;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  leftDown: boolean;
  rightDown: boolean;
  middleDown: boolean;
  spaceDown: boolean;
  lastMoveTime: number;
  magnetActive: boolean;
  hoveredCellId: number;
}

export interface SimStats {
  vertexCount: number;
  edgeCount: number;
  cellCount: number;
  junctionCount: number;
  totalGas: number;
}
