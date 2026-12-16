import { isErosionScene, isRiverScene } from "../sim/Sim";
const SCENES = [
    { id: "banks", label: "Banks" },
    { id: "erosion", label: "Erosion" },
    { id: "river", label: "River" },
    { id: "particles", label: "Particles" },
    { id: "strata", label: "Strata" },
    { id: "drift", label: "Drift" },
    { id: "foam", label: "Foam" },
    { id: "void", label: "Void" },
];
const SCENE_NOTES = {
    banks: "Bank segments store eroded sediment, exchange it with passing water, drift downhill, and deposit raised point bars as shores shrink.",
    erosion: "River flow erodes hills behind outer banks (cyan), deposits golden point bars inside bends, and gradually smooths the wet riverbed.",
    river: "Particles spawn below the pinned crown, roll downhill along total height gradient, and shape shrinking walls into river banks.",
    particles: "A circular film pinned at its crown. Flying particles push the film and bounce from it.",
    strata: "Two water lines pinned to nothing — their feet slide along the border — with bubbles above and below.",
    drift: "Loose bubbles in one big cell. Push them together and they weld.",
    foam: "Packed bubbles are fed gas until they meet and knit into a mesh.",
    void: "One bubble in an empty vessel. Blow more with B.",
};
const MAP_VIEWS = [
    { id: "height", label: "Height" },
    { id: "total", label: "Total" },
    { id: "gradient", label: "Grad" },
    { id: "off", label: "Off" },
];
const EROSION_MAP_VIEWS = [
    { id: "height", label: "Height" },
    { id: "total", label: "Total" },
    { id: "delta", label: "Δh" },
    { id: "gradient", label: "Grad" },
    { id: "off", label: "Off" },
];
const TOOLS = [
    { id: "add", label: "+ gas" },
    { id: "sink", label: "− gas" },
    { id: "bubble", label: "bubble" },
    { id: "none", label: "push" },
];
const KEYS = [
    ["move", "push films · the halo carries them along"],
    ["LMB", "add gas to the cell under the pointer"],
    ["RMB", "sink gas from it"],
    ["wheel", "brush size"],
    ["B", "blow a new bubble"],
    ["shift", "lift the brush"],
    ["R", "restart scene"],
    ["space", "pause"],
];
function Section({ title, action, children }) {
    return (<section className="border-t border-white/10 px-5 py-4">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h2 className="text-[10px] font-medium uppercase tracking-[0.24em] text-white/40">{title}</h2>
        {action}
      </div>
      {children}
    </section>);
}
function Seg(props) {
    const { value, options, onChange, label, cols, fullFirst, topPair } = props;
    const count = cols || options.length;
    return (<div role="group" aria-label={label} className="grid gap-px overflow-hidden rounded-[3px] border border-white/15 bg-white/15" style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}>
      {options.map((o, idx) => {
            const on = value === o.id;
            const span = topPair ? (idx < 2 ? "col-span-3 " : "col-span-2 ") : (fullFirst && idx === 0 ? "col-span-full " : "");
            return (<button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(o.id)} className={"px-1 py-[7px] text-[11px] leading-none transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb86b] " +
                    span +
                    (on ? "bg-[#ffb86b] text-[#0a0d13]" : "bg-[#0a0e15] text-white/60 hover:bg-[#111724] hover:text-white")}>
            {o.label}
          </button>);
        })}
    </div>);
}
function Slider(props) {
    const { label, note, value, min, max, step, format, onChange } = props;
    const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
    return (<label className="block">
      <span className="flex items-baseline justify-between text-[11px]">
        <span className="text-white/75">{label}</span>
        <span className="tabular-nums text-[#ffb86b]">{format(value)}</span>
      </span>
      <input type="range" className="slider" min={min} max={max} step={step} value={value} style={{ "--p": `${pct}%` }} onChange={(e) => onChange(Number(e.target.value))}/>
      {note && <span className="block text-[10px] leading-snug text-white/35">{note}</span>}
    </label>);
}
function Toggle(props) {
    const { on, label, onChange } = props;
    return (<button type="button" aria-pressed={on} onClick={() => onChange(!on)} className={"flex items-center justify-center gap-2 rounded-[3px] border px-2 py-[7px] text-[11px] leading-none transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb86b] " +
            (on ? "border-[#ffb86b]/60 text-[#ffb86b]" : "border-white/15 text-white/45 hover:text-white/80")}>
      <span className={"h-[6px] w-[6px] rounded-full " + (on ? "bg-[#ffb86b]" : "bg-white/25")}/>
      {label}
    </button>);
}
function CopyButton({ label, copied, onClick }) {
    return (<button type="button" onClick={onClick} className={"rounded-[3px] border px-2 py-[7px] text-[11px] leading-none transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb86b] " +
            (copied
                ? "border-[#ffb86b] bg-[#ffb86b]/15 text-[#ffb86b]"
                : "border-white/15 text-white/70 hover:border-white/40 hover:text-white")}>
      {copied ? "Copied" : label}
    </button>);
}
export default function Panel(props) {
    const { open, onToggle, params, onParam, scene, onScene, onReset, onResetRiverDefaults, primary, onPrimary, mapView, onMapView, onCopyParams, onCopyTopology, copied } = props;
    const m = params.magnet;
    const isRiver = isRiverScene(scene);
    const isErosion = isErosionScene(scene);
    const isBanks = scene === "banks";
    const bumpSeed = (delta) => onParam("terrainSeed", Math.max(0, Math.round(params.terrainSeed) + delta));
    const randSeed = () => onParam("terrainSeed", Math.floor(Math.random() * 9999) + 1);
    return (<aside className="z-10 flex shrink-0 flex-col border-b border-white/10 bg-[#080b11] md:h-full md:w-[312px] md:border-b-0 md:border-r">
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
        <button type="button" onClick={onToggle} aria-expanded={open} className="rounded-[3px] border border-white/20 px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-white/70 md:hidden">
          {open ? "close" : "controls"}
        </button>
      </header>

      <div className={(open ? "block" : "hidden") + " panel-scroll max-h-[46dvh] overflow-y-auto md:block md:max-h-none md:flex-1"}>
        <Section title="Scene">
          <Seg label="Scene" value={scene} options={SCENES} cols={6} topPair onChange={onScene}/>
          <p className="mt-2.5 min-h-[2.6em] text-[11px] leading-snug text-white/40">{SCENE_NOTES[scene]}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={onReset} className="rounded-[3px] border border-white/15 px-2 py-[7px] text-[11px] leading-none text-white/70 transition-colors hover:border-white/40 hover:text-white focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffb86b]">
              {isRiver ? "↻ restart" : "↻ reshuffle"}
            </button>
            <Toggle on={params.paused} label="paused" onChange={(v) => onParam("paused", v)}/>
          </div>
        </Section>

        {isRiver && (<>
            <Section title="Terrain">
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-white/75">Seed</span>
                  <div className="flex items-center gap-1">
                    <button type="button" onClick={() => bumpSeed(-1)} aria-label="Previous terrain seed" className="rounded-[3px] border border-white/15 px-2 py-[4px] text-white/70 hover:border-white/40 hover:text-white">
                      −
                    </button>
                    <input type="number" min={0} max={99999} step={1} aria-label="Terrain seed" value={Math.round(params.terrainSeed)} onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n))
                    onParam("terrainSeed", Math.max(0, Math.round(n)));
            }} className="w-[62px] rounded-[3px] border border-white/15 bg-[#0a0e15] px-1.5 py-[4px] text-center text-[11px] tabular-nums text-[#ffb86b] focus:border-[#ffb86b] focus:outline-none"/>
                    <button type="button" onClick={() => bumpSeed(1)} aria-label="Next terrain seed" className="rounded-[3px] border border-white/15 px-2 py-[4px] text-white/70 hover:border-white/40 hover:text-white">
                      +
                    </button>
                    <button type="button" onClick={randSeed} className="rounded-[3px] border border-white/15 px-2 py-[4px] text-[10px] text-white/60 hover:border-white/40 hover:text-white">
                      rand
                    </button>
                  </div>
                </div>
                <Slider label="Noise amplitude" value={params.noise} min={0} max={0.2} step={0.005} format={(v) => v.toFixed(3)} onChange={(v) => onParam("noise", v)}/>
                <Slider label="Global tilt (±)" note="main map ramp from +tilt at top to −tilt at bottom" value={params.tilt} min={0} max={0.45} step={0.01} format={(v) => `±${v.toFixed(2)}`} onChange={(v) => onParam("tilt", v)}/>
                <div>
                  <div className="mb-1.5 flex items-baseline justify-between text-[11px]">
                    <span className="text-white/75">Map view</span>
                    <span className="text-white/35">{isErosion && mapView === "delta" ? "teal cut · gold fill" : "heightmap overlay"}</span>
                  </div>
                  <Seg label="Map view" value={mapView} options={isErosion ? EROSION_MAP_VIEWS : MAP_VIEWS} onChange={onMapView}/>
                </div>
              </div>
            </Section>

            {isBanks && (<Section title="Bank Sediment" action={<button type="button" onClick={onResetRiverDefaults} className="text-[10px] uppercase tracking-[0.14em] text-white/40 transition-colors hover:text-[#ffb86b]">
                    defaults
                  </button>}>
                <div className="space-y-3.5">
                  <Slider label="Segment capacity" note="sediment per bank segment · over-cap slows cut and speeds fill" value={params.segCapacity} min={0.01} max={0.25} step={0.005} format={(v) => v.toFixed(3)} onChange={(v) => onParam("segCapacity", v)}/>
                  <Slider label="Bar height" note="target terrace height deposited above local river bed on shrink" value={params.barHeight} min={0} max={0.06} step={0.002} format={(v) => `+${v.toFixed(3)}`} onChange={(v) => onParam("barHeight", v)}/>
                  <Slider label="Shore exchange" note="particle ↔ bank transfer on wall hits and nearby gliding" value={params.shoreExchange} min={0} max={8} step={0.1} format={(v) => v.toFixed(1)} onChange={(v) => onParam("shoreExchange", v)}/>
                  <Slider label="Riverbed exchange" note="gentler particle ↔ riverbed transfer (keep below shore exchange)" value={params.bedExchange} min={0} max={2} step={0.02} format={(v) => v.toFixed(2)} onChange={(v) => onParam("bedExchange", v)}/>
                  <Slider label="Alongshore drift" note="segment-to-segment sediment transport down the height gradient" value={params.bankDrift} min={0} max={4} step={0.05} format={(v) => v.toFixed(2)} onChange={(v) => onParam("bankDrift", v)}/>
                  <Slider label="Bank undercut" note="slight extra shave depth below local bed on pressed outer bends" value={params.bankUndercut} min={0} max={0.04} step={0.002} format={(v) => v.toFixed(3)} onChange={(v) => onParam("bankUndercut", v)}/>
                </div>
              </Section>)}

            {isErosion && (<Section title="Erosion & Sediment" action={<button type="button" onClick={onResetRiverDefaults} className="text-[10px] uppercase tracking-[0.14em] text-white/40 transition-colors hover:text-[#ffb86b]">
                    defaults
                  </button>}>
                <div className="space-y-3.5">
                  <Slider label="Erosion rate" note={isBanks ? "how fast pressed outer segments shave ground into bank storage" : "how quickly undersaturated flow cuts terrain and banks"} value={params.erodeRate} min={0} max={3} step={0.02} format={(v) => v.toFixed(2)} onChange={(v) => onParam("erodeRate", v)}/>
                  <Slider label="Deposition rate" note={isBanks ? "how fast shrinking or overloaded segments deposit raised bars" : "how quickly loaded flow drops sediment (point bars)"} value={params.depositRate} min={0} max={2.5} step={0.01} format={(v) => v.toFixed(2)} onChange={(v) => onParam("depositRate", v)}/>
                  <Slider label="Sediment capacity" note="scales total load carried per particle (cyan → gold)" value={params.sedimentCapacity} min={0} max={0.08} step={0.001} format={(v) => v.toFixed(3)} onChange={(v) => onParam("sedimentCapacity", v)}/>
                  <Slider label="Source sediment" note="initial load at spawn · lower cuts harder near crown" value={params.sourceSediment} min={0} max={1} step={0.02} format={(v) => v.toFixed(2)} onChange={(v) => onParam("sourceSediment", v)}/>
                  {!isBanks && <Slider label="Outer-bank cut" note="extra erosion focus where flow presses or curves into hills" value={params.bankErode} min={0} max={8} step={0.1} format={(v) => `×${v.toFixed(1)}`} onChange={(v) => onParam("bankErode", v)}/>}
                  <Slider label="Hill resistance" note="how strongly higher hills hold back pushing walls until eaten" value={params.bankResistance} min={0} max={120} step={2} format={(v) => v.toFixed(0)} onChange={(v) => onParam("bankResistance", v)}/>
                  {!isBanks && <Slider label="Helical bar shift" note="shifts deposited silt toward the inside of each bend" value={params.helicalShift} min={0} max={10} step={0.2} format={(v) => `${v.toFixed(1)} c`} onChange={(v) => onParam("helicalShift", v)}/>}
                  <Slider label="Bed smoothing" note="gradually levels stored heights inside the wet riverbed" value={params.bedSmooth} min={0} max={5} step={0.02} format={(v) => v.toFixed(2)} onChange={(v) => onParam("bedSmooth", v)}/>
                  <Slider label="Bank slumping" note="relaxes steep dry bank edges into the wet channel" value={params.bankSlump} min={0} max={2.5} step={0.02} format={(v) => v.toFixed(2)} onChange={(v) => onParam("bankSlump", v)}/>
                  <Slider label="Bed floor" note="minimum carved stored height (below live tilt)" value={params.bedFloor} min={-0.06} max={0.02} step={0.002} format={(v) => v.toFixed(3)} onChange={(v) => onParam("bedFloor", v)}/>
                </div>
              </Section>)}

            <Section title="River & Particles" action={<button type="button" onClick={onResetRiverDefaults} className="text-[10px] uppercase tracking-[0.14em] text-white/40 transition-colors hover:text-[#ffb86b]">
                  defaults
                </button>}>
              <div className="space-y-3.5">
                <Slider label="Spawn rate" note="particles released per second near the pinned crown" value={params.spawnRate} min={0} max={60} step={1} format={(v) => `${v.toFixed(0)} /s`} onChange={(v) => onParam("spawnRate", v)}/>
                <Slider label="Wall shrink speed" note={isBanks ? "stocked shores retreat briskly to build bars · empty shores shrink slowly" : "how fast banks pull inward around the stream"} value={params.shrinkSpeed} min={0} max={80} step={1} format={(v) => `${v.toFixed(0)} px/s`} onChange={(v) => onParam("shrinkSpeed", v)}/>
                <Slider label="Gravity" note="downhill pull along the total height gradient" value={params.riverGravity} min={0} max={350} step={5} format={(v) => v.toFixed(0)} onChange={(v) => onParam("riverGravity", v)}/>
                <Slider label="Inertia" note="low tracks steepest slope · high carries momentum into bends" value={params.inertia} min={0.02} max={2} step={0.02} format={(v) => `${v.toFixed(2)} s`} onChange={(v) => onParam("inertia", v)}/>
                <Slider label="Wall bounce" note="0 slides along banks · 1 reflects elastically" value={params.bounce} min={0} max={1} step={0.02} format={(v) => v.toFixed(2)} onChange={(v) => onParam("bounce", v)}/>
                <Slider label="Wall push" note="outward push particles exert on nearby banks" value={params.wallPush} min={0} max={600} step={10} format={(v) => `${v.toFixed(0)} px/s`} onChange={(v) => onParam("wallPush", v)}/>
                <Slider label="Particle spread" note="soft spacing between particles (widens the channel)" value={params.particleSpread} min={0} max={250} step={5} format={(v) => v.toFixed(0)} onChange={(v) => onParam("particleSpread", v)}/>
                <Slider label="Spawn spread" value={params.spawnSpread} min={2} max={30} step={1} format={(v) => `${v.toFixed(0)} px`} onChange={(v) => onParam("spawnSpread", v)}/>
                <Slider label="Max speed" value={params.maxSpeed} min={80} max={420} step={10} format={(v) => `${v.toFixed(0)} px/s`} onChange={(v) => onParam("maxSpeed", v)}/>
                <Slider label="Max particles" value={params.maxParticles} min={20} max={350} step={10} format={(v) => v.toFixed(0)} onChange={(v) => onParam("maxParticles", v)}/>
              </div>
            </Section>
          </>)}

        {scene === "particles" && (<Section title="Particles">
            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-white/75">
              <input type="checkbox" checked={!!params.gravity} onChange={(e) => onParam("gravity", e.target.checked)} className="h-3.5 w-3.5 accent-[#ffb86b]"/>
              <span>Gravity</span>
            </label>
            <p className="mt-2 text-[10px] leading-snug text-white/40">Pulls the particles downward; turn it off for free flight.</p>
          </Section>)}

        <Section title="Report">
          <div className="grid grid-cols-2 gap-2">
            <CopyButton label="Parameters" copied={copied === "params"} onClick={onCopyParams}/>
            <CopyButton label="Topology" copied={copied === "topology"} onClick={onCopyTopology}/>
          </div>
          <p className="mt-2 text-[10px] leading-snug text-white/35">Copy compact plain text to clipboard for chat.</p>
        </Section>

        <Section title="Pointer">
          <div className="space-y-3.5">
            <Slider label="Brush radius" value={params.brushRadius} min={14} max={90} step={1} format={(v) => `${v.toFixed(0)} px`} onChange={(v) => onParam("brushRadius", v)}/>
            <Slider label="Magnet" note={m > 0 ? "points in the halo follow the pointer" : m < 0 ? "a cushion pushes points away early" : "off — contact only"} value={m} min={-1} max={1} step={0.05} format={(v) => (v > 0 ? `pull ${v.toFixed(2)}` : v < 0 ? `push ${(-v).toFixed(2)}` : "0")} onChange={(v) => onParam("magnet", Math.abs(v) < 0.025 ? 0 : v)}/>
            {isRiver ? (<p className="text-[10px] leading-snug text-white/35">Move across the vessel to push river banks and deflect particles.</p>) : (<div>
                <div className="mb-1.5 flex items-baseline justify-between text-[11px]">
                  <span className="text-white/75">Primary button / tap</span>
                  <span className="text-white/35">RMB always sinks</span>
                </div>
                <Seg label="Primary button action" value={primary} options={TOOLS} onChange={onPrimary}/>
              </div>)}
          </div>
        </Section>

        <Section title="Film">
          <div className="space-y-3.5">
            <Slider label="Surface tension" note="low: shapes and pipes hold · high: everything rounds off" value={params.tension} min={0} max={30} step={0.5} format={(v) => v.toFixed(1)} onChange={(v) => onParam("tension", v)}/>
            <Slider label="Elasticity" note="how hard a stretched film pulls back before it forgets" value={params.elasticity} min={0} max={80} step={1} format={(v) => v.toFixed(0)} onChange={(v) => onParam("elasticity", v)}/>
            <Slider label="Return speed" value={params.returnSpeed} min={4} max={120} step={1} format={(v) => `${v.toFixed(0)} px/s`} onChange={(v) => onParam("returnSpeed", v)}/>
            <Slider label="Friction" note="points stay put below this push" value={params.friction} min={0} max={8} step={0.1} format={(v) => `${v.toFixed(1)} px/s`} onChange={(v) => onParam("friction", v)}/>
            <Slider label="Junction relaxation" note="rate at which angles drift to 120° (90° at the border)" value={params.angleRate} min={0} max={4} step={0.1} format={(v) => `${v.toFixed(1)} /s`} onChange={(v) => onParam("angleRate", v)}/>
          </div>
        </Section>

        <Section title="View">
          <div className="grid grid-cols-2 gap-2">
            <Toggle on={props.dots} label="dots" onChange={props.onDots}/>
            <Toggle on={props.fill} label="cell tint" onChange={props.onFill}/>
          </div>
        </Section>

        <Section title="Keys">
          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-2 text-[11px]">
            {KEYS.map(([k, d]) => (<div key={k} className="contents">
                <dt>
                  <kbd className="inline-block min-w-[44px] rounded-[3px] border border-white/20 px-1.5 py-[3px] text-center text-[10px] leading-none text-white/80">
                    {k}
                  </kbd>
                </dt>
                <dd className="leading-snug text-white/50">{d}</dd>
              </div>))}
          </dl>
        </Section>
      </div>
    </aside>);
}
