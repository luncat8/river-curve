import type { CSSProperties, ReactNode } from "react";
import type { Params, SceneName } from "../sim/Sim";

export type PrimaryTool = "add" | "sink" | "bubble" | "none";

const SCENES: { id: SceneName; label: string }[] = [
  { id: "strata", label: "Strata" },
  { id: "drift", label: "Drift" },
  { id: "foam", label: "Foam" },
  { id: "void", label: "Void" },
];

const SCENE_NOTES: Record<SceneName, string> = {
  strata: "Two water lines pinned to nothing — their feet slide along the border — with bubbles above and below.",
  drift: "Loose bubbles in one big cell. Push them together and they weld.",
  foam: "Packed bubbles are fed gas until they meet and knit into a mesh.",
  void: "One bubble in an empty vessel. Blow more with B.",
};

const TOOLS: { id: PrimaryTool; label: string }[] = [
  { id: "add", label: "+ gas" },
  { id: "sink", label: "− gas" },
  { id: "bubble", label: "bubble" },
  { id: "none", label: "push" },
];

const KEYS: [string, string][] = [
  ["move", "push films · the halo carries them along"],
  ["LMB", "add gas to the cell under the pointer"],
  ["RMB", "sink gas from it"],
  ["wheel", "brush size"],
  ["B", "blow a new bubble"],
  ["shift", "lift the brush"],
  ["space", "pause"],
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-white/10 px-5 py-4">
      <h2 className="mb-3 text-[10px] font-medium uppercase tracking-[0.24em] text-white/40">{title}</h2>
      {children}
    </section>
  );
}

function Seg<T extends string>(props: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  const { value, options, onChange, label } = props;
  return (
    <div
      role="group"
      aria-label={label}
      className="grid gap-px overflow-hidden rounded-[3px] border border-white/15 bg-white/15"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => {
        const on = value === o.id;
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.id)}
            className={
              "px-1 py-[7px] text-[11px] leading-none transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb86b] " +
              (on ? "bg-[#ffb86b] text-[#0a0d13]" : "bg-[#0a0e15] text-white/60 hover:bg-[#111724] hover:text-white")
            }
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function Slider(props: {
  label: string;
  note?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const { label, note, value, min, max, step, format, onChange } = props;
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="block">
      <span className="flex items-baseline justify-between text-[11px]">
        <span className="text-white/75">{label}</span>
        <span className="tabular-nums text-[#ffb86b]">{format(value)}</span>
      </span>
      <input
        type="range"
        className="slider"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ "--p": `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {note && <span className="block text-[10px] leading-snug text-white/35">{note}</span>}
    </label>
  );
}

function Toggle(props: { on: boolean; label: string; onChange: (v: boolean) => void }) {
  const { on, label, onChange } = props;
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={
        "flex items-center justify-center gap-2 rounded-[3px] border px-2 py-[7px] text-[11px] leading-none transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb86b] " +
        (on ? "border-[#ffb86b]/60 text-[#ffb86b]" : "border-white/15 text-white/45 hover:text-white/80")
      }
    >
      <span className={"h-[6px] w-[6px] rounded-full " + (on ? "bg-[#ffb86b]" : "bg-white/25")} />
      {label}
    </button>
  );
}

export interface PanelProps {
  open: boolean;
  onToggle: () => void;
  params: Params;
  onParam: <K extends keyof Params>(k: K, v: Params[K]) => void;
  scene: SceneName;
  onScene: (s: SceneName) => void;
  onReset: () => void;
  primary: PrimaryTool;
  onPrimary: (p: PrimaryTool) => void;
  dots: boolean;
  onDots: (v: boolean) => void;
  fill: boolean;
  onFill: (v: boolean) => void;
}

export default function Panel(props: PanelProps) {
  const { open, onToggle, params, onParam, scene, onScene, onReset, primary, onPrimary } = props;
  const m = params.magnet;
  return (
    <aside className="z-10 flex shrink-0 flex-col border-b border-white/10 bg-[#080b11] md:h-full md:w-[312px] md:border-b-0 md:border-r">
      <header className="flex items-end justify-between gap-4 px-5 pb-3 pt-3 md:block md:pb-5 md:pt-7">
        <div>
          <h1 className="font-display text-[34px] italic leading-[0.9] text-white md:text-[62px]">Plateau</h1>
          <p className="mt-1.5 text-[10px] uppercase tracking-[0.26em] text-[#ffb86b]/85 md:mt-3">
            films · cells · pressure
          </p>
        </div>
        <p className="mt-4 hidden text-[12px] leading-relaxed text-white/50 md:block">
          Soap films drawn as chains of dots. Every closed region holds a fixed amount of gas and leans on its
          borders; where films touch they weld into junctions.
        </p>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="rounded-[3px] border border-white/20 px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-white/70 md:hidden"
        >
          {open ? "close" : "controls"}
        </button>
      </header>

      <div className={(open ? "block" : "hidden") + " panel-scroll max-h-[46dvh] overflow-y-auto md:block md:max-h-none md:flex-1"}>
        <Section title="Scene">
          <Seg label="Scene" value={scene} options={SCENES} onChange={onScene} />
          <p className="mt-2.5 min-h-[2.6em] text-[11px] leading-snug text-white/40">{SCENE_NOTES[scene]}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onReset}
              className="rounded-[3px] border border-white/15 px-2 py-[7px] text-[11px] leading-none text-white/70 transition-colors hover:border-white/40 hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb86b]"
            >
              ↻ reshuffle
            </button>
            <Toggle on={params.paused} label="paused" onChange={(v) => onParam("paused", v)} />
          </div>
        </Section>

        <Section title="Pointer">
          <div className="space-y-3.5">
            <Slider
              label="Brush radius"
              value={params.brushRadius}
              min={14}
              max={90}
              step={1}
              format={(v) => `${v.toFixed(0)} px`}
              onChange={(v) => onParam("brushRadius", v)}
            />
            <Slider
              label="Magnet"
              note={m > 0 ? "points in the halo follow the pointer" : m < 0 ? "a cushion pushes points away early" : "off — contact only"}
              value={m}
              min={-1}
              max={1}
              step={0.05}
              format={(v) => (v > 0 ? `pull ${v.toFixed(2)}` : v < 0 ? `push ${(-v).toFixed(2)}` : "0")}
              onChange={(v) => onParam("magnet", Math.abs(v) < 0.025 ? 0 : v)}
            />
            <div>
              <div className="mb-1.5 flex items-baseline justify-between text-[11px]">
                <span className="text-white/75">Primary button / tap</span>
                <span className="text-white/35">RMB always sinks</span>
              </div>
              <Seg label="Primary button action" value={primary} options={TOOLS} onChange={onPrimary} />
            </div>
          </div>
        </Section>

        <Section title="Film">
          <div className="space-y-3.5">
            <Slider
              label="Surface tension"
              note="low: shapes and pipes hold · high: everything rounds off"
              value={params.tension}
              min={0}
              max={30}
              step={0.5}
              format={(v) => v.toFixed(1)}
              onChange={(v) => onParam("tension", v)}
            />
            <Slider
              label="Elasticity"
              note="how hard a stretched film pulls back before it forgets"
              value={params.elasticity}
              min={0}
              max={80}
              step={1}
              format={(v) => v.toFixed(0)}
              onChange={(v) => onParam("elasticity", v)}
            />
            <Slider
              label="Return speed"
              value={params.returnSpeed}
              min={4}
              max={120}
              step={1}
              format={(v) => `${v.toFixed(0)} px/s`}
              onChange={(v) => onParam("returnSpeed", v)}
            />
            <Slider
              label="Friction"
              note="points stay put below this push"
              value={params.friction}
              min={0}
              max={8}
              step={0.1}
              format={(v) => `${v.toFixed(1)} px/s`}
              onChange={(v) => onParam("friction", v)}
            />
            <Slider
              label="Junction relaxation"
              note="rate at which angles drift to 120° (90° at the border)"
              value={params.angleRate}
              min={0}
              max={4}
              step={0.1}
              format={(v) => `${v.toFixed(1)} /s`}
              onChange={(v) => onParam("angleRate", v)}
            />
          </div>
        </Section>

        <Section title="View">
          <div className="grid grid-cols-2 gap-2">
            <Toggle on={props.dots} label="dots" onChange={props.onDots} />
            <Toggle on={props.fill} label="cell tint" onChange={props.onFill} />
          </div>
        </Section>

        <Section title="Keys">
          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-2 text-[11px]">
            {KEYS.map(([k, d]) => (
              <div key={k} className="contents">
                <dt>
                  <kbd className="inline-block min-w-[44px] rounded-[3px] border border-white/20 px-1.5 py-[3px] text-center text-[10px] leading-none text-white/80">
                    {k}
                  </kbd>
                </dt>
                <dd className="leading-snug text-white/50">{d}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
    </aside>
  );
}
