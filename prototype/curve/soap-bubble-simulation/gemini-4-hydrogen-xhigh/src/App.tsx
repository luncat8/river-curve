import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Droplets,
  HelpCircle,
  Magnet,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  StepForward,
} from 'lucide-react';
import { MembraneSim } from './sim/engine';
import { renderSimulation } from './sim/renderer';
import {
  DEFAULT_SIM_PARAMS,
  InteractionTool,
  MagnetPolarity,
  MediumStyle,
  PresetId,
  SimParams,
  SimStats,
} from './sim/types';

const PRESET_OPTIONS: { id: PresetId; label: string }[] = [
  { id: 'foam', label: 'Foam' },
  { id: 'pipes', label: 'Pipes' },
  { id: 'lattice', label: 'Lattice' },
  { id: 'nested', label: 'Nested' },
  { id: 'empty', label: 'Clear' },
];

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<MembraneSim | null>(null);
  const lastMoveStampRef = useRef<number>(0);

  const [paused, setPaused] = useState(false);
  const [preset, setPreset] = useState<PresetId>('foam');
  const [tool, setTool] = useState<InteractionTool>('magnetGas');
  const [params, setParams] = useState<SimParams>({ ...DEFAULT_SIM_PARAMS });
  const [stats, setStats] = useState<SimStats>({
    vertexCount: 0,
    edgeCount: 0,
    cellCount: 0,
    junctionCount: 0,
    totalGas: 0,
  });
  const [showTuning, setShowTuning] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const [hudHovered, setHudHovered] = useState(false);

  // Initialize simulation and animation loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, Math.floor(rect.width || window.innerWidth));
    const h = Math.max(320, Math.floor(rect.height || window.innerHeight));

    const sim = new MembraneSim(w, h, DEFAULT_SIM_PARAMS);
    simRef.current = sim;
    setStats(sim.getStats());

    let dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cw = Math.max(320, Math.floor(entry.contentRect.width));
        const ch = Math.max(320, Math.floor(entry.contentRect.height));
        dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.floor(cw * dpr);
        canvas.height = Math.floor(ch * dpr);
        sim.resize(cw, ch);
      }
    });
    resizeObserver.observe(canvas);

    let rafId = 0;
    let lastTime = performance.now();
    let statsTimer = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      sim.step(dt, now);

      const ctx = canvas.getContext('2d');
      if (ctx) {
        renderSimulation(ctx, sim, dpr, now);
      }

      statsTimer += dt;
      if (statsTimer >= 0.12) {
        statsTimer = 0;
        setStats(sim.getStats());
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
    };
  }, []);

  // Sync params into engine
  useEffect(() => {
    if (simRef.current) {
      simRef.current.params = { ...params };
    }
  }, [params]);

  useEffect(() => {
    if (simRef.current) {
      simRef.current.paused = paused;
    }
  }, [paused]);

  useEffect(() => {
    if (simRef.current) {
      simRef.current.activeTool = tool;
    }
  }, [tool]);

  const updateParam = useCallback(<K extends keyof SimParams>(key: K, val: SimParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: val }));
  }, []);

  const handleLoadPreset = useCallback((id: PresetId) => {
    setPreset(id);
    if (simRef.current) {
      simRef.current.loadPreset(id);
      setStats(simRef.current.getStats());
    }
  }, []);

  const handleReset = useCallback(() => {
    if (simRef.current) {
      simRef.current.loadPreset(preset);
      setStats(simRef.current.getStats());
    }
  }, [preset]);

  const handleStepOnce = useCallback(() => {
    if (simRef.current) {
      simRef.current.stepOnce();
      setStats(simRef.current.getStats());
    }
  }, []);

  // Global keyboard & pointer-up safety listeners
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (simRef.current) simRef.current.pointer.spaceDown = true;
      } else if (e.key === 'Tab' || e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        setParams((prev) => ({
          ...prev,
          magnetPolarity: prev.magnetPolarity === 'pull' ? 'push' : 'pull',
        }));
      } else if (e.key === 'p' || e.key === 'P') {
        setPaused((p) => !p);
      } else if (e.key === 'r' || e.key === 'R') {
        handleReset();
      } else if (e.key === '1') {
        setTool('magnetGas');
      } else if (e.key === '2') {
        setTool('sculptLmb');
      } else if (e.key === '3') {
        setTool('drawCurve');
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && simRef.current) {
        simRef.current.pointer.spaceDown = false;
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      const sim = simRef.current;
      if (!sim) return;
      if (e.button === 0) {
        sim.pointer.leftDown = false;
        sim.endDrawStroke();
      } else if (e.button === 1) {
        sim.pointer.middleDown = false;
      } else if (e.button === 2) {
        sim.pointer.rightDown = false;
      }
    };

    const onBlur = () => {
      const sim = simRef.current;
      if (!sim) return;
      sim.pointer.leftDown = false;
      sim.pointer.rightDown = false;
      sim.pointer.middleDown = false;
      sim.pointer.spaceDown = false;
      sim.pointer.inside = false;
      sim.endDrawStroke();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [handleReset]);

  const updatePointerCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sim = simRef.current;
    const canvas = canvasRef.current;
    if (!sim || !canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const now = performance.now();
    const dt = Math.max(0.006, (now - lastMoveStampRef.current) / 1000);
    lastMoveStampRef.current = now;

    if (sim.pointer.inside) {
      const vx = (x - sim.pointer.x) / dt;
      const vy = (y - sim.pointer.y) / dt;
      sim.pointer.vx = Math.max(-420, Math.min(420, vx));
      sim.pointer.vy = Math.max(-420, Math.min(420, vy));
    }

    sim.pointer.prevX = sim.pointer.x;
    sim.pointer.prevY = sim.pointer.y;
    sim.pointer.x = x;
    sim.pointer.y = y;
    sim.pointer.inside = !hudHovered;
    sim.pointer.lastMoveTime = now;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    updatePointerCoords(e);
    const sim = simRef.current;
    if (!sim) return;

    if (e.button === 0) {
      sim.pointer.leftDown = true;
      if (sim.activeTool === 'drawCurve') {
        sim.startDrawStroke(sim.pointer.x, sim.pointer.y);
      }
    } else if (e.button === 1) {
      e.preventDefault();
      sim.pointer.middleDown = true;
    } else if (e.button === 2) {
      sim.pointer.rightDown = true;
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    updatePointerCoords(e);
    const sim = simRef.current;
    if (!sim) return;

    if (sim.activeTool === 'drawCurve' && sim.pointer.leftDown) {
      sim.continueDrawStroke(sim.pointer.x, sim.pointer.y);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const sim = simRef.current;
    if (!sim) return;
    if (e.button === 0) {
      sim.pointer.leftDown = false;
      sim.endDrawStroke();
    } else if (e.button === 1) {
      sim.pointer.middleDown = false;
    } else if (e.button === 2) {
      sim.pointer.rightDown = false;
    }
  };

  const handlePointerLeave = () => {
    const sim = simRef.current;
    if (!sim) return;
    sim.pointer.inside = false;
    sim.pointer.leftDown = false;
    sim.pointer.rightDown = false;
    sim.pointer.middleDown = false;
    sim.endDrawStroke();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const delta = e.deltaY > 0 ? -3 : 3;
    setParams((prev) => ({
      ...prev,
      brushRadius: Math.max(12, Math.min(92, prev.brushRadius + delta)),
    }));
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#070b10] text-slate-100">
      <canvas
        ref={canvasRef}
        className={`block h-full w-full touch-none ${hudHovered ? 'cursor-default' : 'cursor-none'}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onWheel={handleWheel}
        onContextMenu={(e) => e.preventDefault()}
      />

      {/* Top-Left Minimal Control & Telemetry Bar */}
      <div
        onMouseEnter={() => {
          setHudHovered(true);
          if (simRef.current) simRef.current.pointer.inside = false;
        }}
        onMouseLeave={() => setHudHovered(false)}
        className="pointer-events-auto absolute top-4 left-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-700/50 bg-slate-950/75 px-3 py-2 shadow-2xl backdrop-blur-md"
      >
        <div className="flex items-center gap-2 pr-2 border-r border-slate-800">
          <span className="inline-block h-2 w-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
          <span className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
            Membrane 2D
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => setPaused((p) => !p)}
            title={paused ? 'Resume (P)' : 'Pause (P)'}
            className="flex h-7 items-center gap-1.5 rounded-lg bg-slate-800/80 px-2.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700/80"
          >
            {paused ? <Play className="h-3.5 w-3.5 text-emerald-400" /> : <Pause className="h-3.5 w-3.5 text-cyan-300" />}
            <span>{paused ? 'Play' : 'Pause'}</span>
          </button>

          {paused && (
            <button
              onClick={handleStepOnce}
              title="Step 1 Frame"
              className="flex h-7 items-center gap-1 rounded-lg bg-slate-800/80 px-2 text-xs text-slate-200 transition hover:bg-slate-700/80"
            >
              <StepForward className="h-3.5 w-3.5 text-amber-300" />
            </button>
          )}

          <button
            onClick={handleReset}
            title="Reset Scene (R)"
            className="flex h-7 items-center gap-1 rounded-lg bg-slate-800/80 px-2 text-xs text-slate-300 transition hover:bg-slate-700/80 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-1 pl-2 border-l border-slate-800">
          {PRESET_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              onClick={() => handleLoadPreset(opt.id)}
              className={`h-7 rounded-lg px-2.5 text-xs font-medium transition ${
                preset === opt.id
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="hidden md:flex items-center gap-3 pl-2 border-l border-slate-800 font-mono text-[11px] text-slate-400">
          <span>
            <strong className="text-slate-200">{stats.vertexCount}</strong> dots
          </span>
          <span>
            <strong className="text-cyan-300">{stats.cellCount}</strong> cells
          </span>
          <span>
            <strong className="text-amber-300">{stats.junctionCount}</strong> junc
          </span>
        </div>
      </div>

      {/* Top-Right Compact Help Toggle & Controls Hint */}
      <div
        onMouseEnter={() => {
          setHudHovered(true);
          if (simRef.current) simRef.current.pointer.inside = false;
        }}
        onMouseLeave={() => setHudHovered(false)}
        className="pointer-events-auto absolute top-4 right-4 flex items-center gap-2"
      >
        {showHint && (
          <div className="hidden lg:flex items-center gap-3 rounded-xl border border-slate-700/50 bg-slate-950/75 px-3 py-1.5 text-[11px] text-slate-300 shadow-xl backdrop-blur-md">
            <span>
              <strong className="text-emerald-300">LMB</strong> +Gas
            </span>
            <span className="text-slate-600">·</span>
            <span>
              <strong className="text-rose-300">RMB</strong> -Gas
            </span>
            <span className="text-slate-600">·</span>
            <span>
              <strong className="text-cyan-300">Move / Space</strong> Magnet
            </span>
            <span className="text-slate-600">·</span>
            <span>
              <strong className="text-slate-200">Wheel</strong> Brush ({params.brushRadius}px)
            </span>
            <span className="text-slate-600">·</span>
            <span>
              <strong className="text-amber-300">Tab</strong> Pull/Push
            </span>
          </div>
        )}
        <button
          onClick={() => setShowHint((h) => !h)}
          title="Toggle Shortcut Legend"
          className={`flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700/50 backdrop-blur-md transition ${
            showHint
              ? 'bg-slate-900/80 text-cyan-300'
              : 'bg-slate-950/70 text-slate-400 hover:text-slate-200'
          }`}
        >
          <HelpCircle className="h-4 w-4" />
        </button>
      </div>

      {/* Collapsible Physics & Brush Tuning Drawer */}
      {showTuning && (
        <div
          onMouseEnter={() => {
            setHudHovered(true);
            if (simRef.current) simRef.current.pointer.inside = false;
          }}
          onMouseLeave={() => setHudHovered(false)}
          className="pointer-events-auto absolute bottom-20 left-1/2 w-[min(92vw,540px)] -translate-x-1/2 rounded-2xl border border-slate-700/60 bg-slate-950/88 p-4 shadow-2xl backdrop-blur-xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
              Surface & Gas Dynamics
            </span>
            <button
              onClick={() => setParams({ ...DEFAULT_SIM_PARAMS })}
              className="rounded-md px-2 py-0.5 text-[11px] text-cyan-300 hover:bg-slate-800"
            >
              Reset Defaults
            </button>
          </div>

          <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
            <SliderRow
              label="Brush Radius"
              value={params.brushRadius}
              min={12}
              max={92}
              step={1}
              format={(v) => `${v} px`}
              onChange={(v) => updateParam('brushRadius', v)}
            />
            <SliderRow
              label="Surface Tension"
              value={params.surfaceTension}
              min={0}
              max={1.2}
              step={0.02}
              format={(v) => v.toFixed(2)}
              onChange={(v) => updateParam('surfaceTension', v)}
            />
            <SliderRow
              label="Pipe Smoothness (Bend)"
              value={params.bendingStiffness}
              min={0}
              max={1.5}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => updateParam('bendingStiffness', v)}
            />
            <SliderRow
              label="Friction / Viscosity"
              value={params.frictionDamping}
              min={2}
              max={14}
              step={0.2}
              format={(v) => v.toFixed(1)}
              onChange={(v) => updateParam('frictionDamping', v)}
            />
            <SliderRow
              label="Relax Speed Cap"
              value={params.maxRelaxSpeed}
              min={15}
              max={140}
              step={5}
              format={(v) => `${v} px/s`}
              onChange={(v) => updateParam('maxRelaxSpeed', v)}
            />
            <SliderRow
              label="Junction Angle Relax"
              value={params.junctionRelaxRate}
              min={0}
              max={1.5}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => updateParam('junctionRelaxRate', v)}
            />
            <SliderRow
              label="Elastic Recoil"
              value={params.elasticStiffness}
              min={0}
              max={1.4}
              step={0.04}
              format={(v) => v.toFixed(2)}
              onChange={(v) => updateParam('elasticStiffness', v)}
            />
            <SliderRow
              label="Max Dot Spacing"
              value={params.segmentMax}
              min={10}
              max={26}
              step={1}
              format={(v) => `${v} px`}
              onChange={(v) => {
                updateParam('segmentMax', v);
                updateParam('segmentMin', Math.max(5, Math.round(v * 0.48)));
              }}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-800/80 pt-3 text-xs text-slate-300">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={params.autoMerge}
                onChange={(e) => updateParam('autoMerge', e.target.checked)}
                className="accent-cyan-400"
              />
              <span>Collision Junction Merge</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={params.showPressureLabels}
                onChange={(e) => updateParam('showPressureLabels', e.target.checked)}
                className="accent-cyan-400"
              />
              <span>Show Cell Pressures (P₀)</span>
            </label>
          </div>
        </div>
      )}

      {/* Bottom-Center Minimal Studio Dock */}
      <div
        onMouseEnter={() => {
          setHudHovered(true);
          if (simRef.current) simRef.current.pointer.inside = false;
        }}
        onMouseLeave={() => setHudHovered(false)}
        className="pointer-events-auto absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-2xl border border-slate-700/50 bg-slate-950/80 px-2.5 py-2 shadow-2xl backdrop-blur-md"
      >
        {/* Interaction Tool Mode */}
        <div className="flex items-center gap-1 pr-2 border-r border-slate-800">
          <button
            onClick={() => setTool('magnetGas')}
            title="Default: Move/Space = Magnet, LMB = +Gas, RMB = -Gas (1)"
            className={`flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition ${
              tool === 'magnetGas'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <Magnet className="h-3.5 w-3.5" />
            <span>Magnet + Gas</span>
          </button>

          <button
            onClick={() => setTool('sculptLmb')}
            title="Hold LMB to Magnet-Grab & Drag (RMB = -Gas) (2)"
            className={`flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition ${
              tool === 'sculptLmb'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <span>LMB Grab</span>
          </button>

          <button
            onClick={() => setTool('drawCurve')}
            title="Draw Free Dot-Chain Curves (3)"
            className={`flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition ${
              tool === 'drawCurve'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/40'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <Pencil className="h-3.5 w-3.5" />
            <span>Draw</span>
          </button>
        </div>

        {/* Magnet Polarity Toggle */}
        <div className="flex items-center gap-1 pr-2 border-r border-slate-800">
          {(['pull', 'push'] as MagnetPolarity[]).map((pol) => (
            <button
              key={pol}
              onClick={() => updateParam('magnetPolarity', pol)}
              title="Switch Magnet Polarity (Tab)"
              className={`h-8 rounded-xl px-2.5 text-xs font-medium capitalize transition ${
                params.magnetPolarity === pol
                  ? pol === 'pull'
                    ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/40'
                    : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              {pol}
            </button>
          ))}
        </div>

        {/* Soap vs Water Style */}
        <div className="flex items-center gap-1 pr-2 border-r border-slate-800">
          {(['soap', 'water'] as MediumStyle[]).map((style) => (
            <button
              key={style}
              onClick={() => updateParam('mediumStyle', style)}
              className={`flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-medium capitalize transition ${
                params.mediumStyle === style
                  ? 'bg-teal-500/20 text-teal-200 ring-1 ring-teal-400/40'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              {style === 'soap' ? (
                <Sparkles className="h-3 w-3" />
              ) : (
                <Droplets className="h-3 w-3" />
              )}
              <span>{style}</span>
            </button>
          ))}
        </div>

        {/* Tuning Drawer Button */}
        <button
          onClick={() => setShowTuning((s) => !s)}
          className={`flex h-8 items-center gap-1.5 rounded-xl px-2.5 text-xs font-medium transition ${
            showTuning
              ? 'bg-slate-700 text-white'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Tune</span>
        </button>
      </div>
    </div>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (val: number) => string;
  onChange: (val: number) => void;
}

function SliderRow({ label, value, min, max, step, format, onChange }: SliderRowProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono text-cyan-300">{format(value)}</span>
      </div>
      <input
        type="range"
        className="sim-slider w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </div>
  );
}
