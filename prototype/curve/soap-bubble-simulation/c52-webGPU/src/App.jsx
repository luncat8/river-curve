import { useCallback, useEffect, useRef, useState } from "react";
import { MAP_NX, MAP_NY, Sim, banksDefaults, defaultParams, erosionDefaults, isErosionScene, isRiverScene, riverFlowDefaults } from "./sim/Sim";
import { render as render2D } from "./sim/render";
import { createWebGPURenderer } from "./sim/webgpu";
import { copyText, formatParameters, formatTopology } from "./sim/report";
import Panel from "./components/Panel";
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fmtGas = (g) => (g >= 1000 ? `${(g / 1000).toFixed(1)}k` : g.toFixed(0));
const fmtSigned = (v, d = 3) => (v >= 0 ? `+${v.toFixed(d)}` : v.toFixed(d));
const RIVER_CELL_PX = 4;
const RIVER_MARGIN = 12;
const RIVER_DEFAULT_KEYS = [
    "terrainSeed",
    "noise",
    "tilt",
    "spawnRate",
    "shrinkSpeed",
    "riverGravity",
    "inertia",
    "bounce",
    "wallPush",
    "particleSpread",
    "spawnSpread",
    "maxSpeed",
    "maxParticles",
    "tension",
    "elasticity",
    "returnSpeed",
    "friction",
    "angleRate",
    "erodeRate",
    "depositRate",
    "sedimentCapacity",
    "sourceSediment",
    "bankErode",
    "bankResistance",
    "helicalShift",
    "bedSmooth",
    "bankSlump",
    "bedFloor",
    "segCapacity",
    "shoreExchange",
    "bedExchange",
    "barHeight",
    "bankDrift",
    "bankUndercut",
];
/** touch screens have no hover and no right button: a tap should only push by default */
const COARSE = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
const START_TOOL = COARSE ? "none" : "add";
const START_SCENE = "banks";
const START_MAP_VIEW = "height";
const initialParams = () => ({ ...defaultParams(), ...banksDefaults() });
export default function App() {
    const wrapRef = useRef(null);
    const canvasRef = useRef(null);
    const simRef = useRef(null);
    const viewRef = useRef({ scale: 1, ox: 0, oy: 0, dpr: 1, w: 1, h: 1 });
    const simParams = useRef(initialParams());
    const cursor = useRef({ x: 0, y: 0, inside: false });
    const shift = useRef(false);
    const seed = useRef(0);
    const copyTimer = useRef(0);
    const probeScratch = useRef({ height: 0, ground: 0, delta: 0, gx: 0, gy: 0, mag: 0 });
    const viewOpts = useRef({ dots: true, fill: true, mapView: START_MAP_VIEW });
    const mapViewManual = useRef(false);
    const [params, setParams] = useState(initialParams);
    const [scene, setScene] = useState(START_SCENE);
    const sceneRef = useRef(START_SCENE);
    const [primary, setPrimary] = useState(START_TOOL);
    const primaryRef = useRef(START_TOOL);
    const [dots, setDots] = useState(true);
    const [fill, setFill] = useState(true);
    const [mapView, setMapView] = useState(START_MAP_VIEW);
    const [copied, setCopied] = useState(null);
    const [open, setOpen] = useState(false);
    const [touched, setTouched] = useState(false);
    const [hud, setHud] = useState({
        cells: 0,
        points: 0,
        junctions: 0,
        particles: 0,
        fps: 60,
        hover: false,
        p: 1,
        gas: 0,
        height: 0,
        ground: 0,
        delta: 0,
        slope: 0,
        inRiver: false,
        eroded: 0,
        deposited: 0,
        bank: 0,
    });
    const onParam = useCallback((k, v) => {
        simParams.current[k] = v;
        setParams((p) => ({ ...p, [k]: v }));
        if ((k === "terrainSeed" || k === "noise" || k === "tilt") && isRiverScene(simRef.current?.scene))
            simRef.current.syncTerrain();
    }, []);
    const onResetRiverDefaults = useCallback(() => {
        const fresh = defaultParams();
        if (sceneRef.current === "banks")
            Object.assign(fresh, banksDefaults());
        else if (sceneRef.current === "erosion")
            Object.assign(fresh, erosionDefaults());
        for (const k of RIVER_DEFAULT_KEYS)
            simParams.current[k] = fresh[k];
        setParams((p) => {
            const next = { ...p };
            for (const k of RIVER_DEFAULT_KEYS)
                next[k] = fresh[k];
            return next;
        });
        if (isRiverScene(simRef.current?.scene))
            simRef.current.syncTerrain(isErosionScene(sceneRef.current));
    }, []);
    const flashCopy = useCallback((kind, text) => {
        copyText(text);
        setCopied(kind);
        window.clearTimeout(copyTimer.current);
        copyTimer.current = window.setTimeout(() => setCopied(null), 900);
    }, []);
    const onCopyParams = useCallback(() => {
        const sim = simRef.current;
        if (!sim)
            return;
        flashCopy("params", formatParameters(sim, viewOpts.current));
    }, [flashCopy]);
    const onCopyTopology = useCallback(() => {
        const sim = simRef.current;
        if (!sim)
            return;
        flashCopy("topology", formatTopology(sim, viewOpts.current));
    }, [flashCopy]);
    /** fit the fixed-size world into whatever room the canvas has */
    const fit = useCallback(() => {
        const wrap = wrapRef.current;
        const canvas = canvasRef.current;
        if (!wrap || !canvas)
            return;
        const r = wrap.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const cw = Math.max(1, Math.round(r.width * dpr));
        const ch = Math.max(1, Math.round(r.height * dpr));
        if (canvas.width !== cw)
            canvas.width = cw;
        if (canvas.height !== ch)
            canvas.height = ch;
        const v = viewRef.current;
        v.dpr = dpr;
        v.w = r.width;
        v.h = r.height;
        const sim = simRef.current;
        if (sim) {
            v.scale = Math.min(r.width / sim.W, r.height / sim.H);
            v.ox = (r.width - sim.W * v.scale) / 2;
            v.oy = (r.height - sim.H * v.scale) / 2;
        }
    }, []);
    const build = useCallback((which) => {
        const wrap = wrapRef.current;
        if (!wrap)
            return;
        let W;
        let H;
        if (isRiverScene(which)) {
            // match the 128x256 main heightmap aspect so terrain gradients stay isotropic
            W = MAP_NX * RIVER_CELL_PX + 2 * RIVER_MARGIN;
            H = MAP_NY * RIVER_CELL_PX + 2 * RIVER_MARGIN;
        }
        else {
            const r = wrap.getBoundingClientRect();
            const cw = Math.max(r.width, 240);
            const ch = Math.max(r.height, 240);
            const aspect = clamp(cw / ch, 0.5, 2.4);
            const area = clamp(cw * ch, 520000, 1250000);
            W = Math.round(Math.sqrt(area * aspect));
            H = Math.round(area / W);
        }
        seed.current += 1;
        const sim = new Sim(W, H, simParams.current, seed.current * 7919 + (Date.now() & 0xffff));
        sim.reset(which);
        simRef.current = sim;
        cursor.current.inside = false;
        fit();
    }, [fit]);
    const onScene = useCallback((s) => {
        const prev = sceneRef.current;
        if (s !== prev && isRiverScene(s)) {
            const preset = s === "banks" ? banksDefaults() : s === "erosion" ? erosionDefaults() : riverFlowDefaults();
            Object.assign(simParams.current, preset);
            setParams((p) => ({ ...p, ...preset }));
            if (s === "river" && viewOpts.current.mapView === "delta") {
                viewOpts.current.mapView = "total";
                setMapView("total");
            }
            else if (!mapViewManual.current) {
                const nextView = isErosionScene(s) ? "height" : "total";
                viewOpts.current.mapView = nextView;
                setMapView(nextView);
            }
        }
        sceneRef.current = s;
        setScene(s);
        build(s);
    }, [build]);
    const onPrimary = useCallback((p) => {
        primaryRef.current = p;
        setPrimary(p);
    }, []);
    // ---- boot, resize, main loop
    useEffect(() => {
        build(sceneRef.current);
        const wrap = wrapRef.current;
        const canvas = canvasRef.current;
        if (!wrap || !canvas)
            return;
        const gpu = createWebGPURenderer(canvas);
        let ctx2d = null;
        let alive = true;
        gpu.ready.then((ok) => {
            if (alive && !ok)
                ctx2d = canvas.getContext("2d");
        });
        const drawFrame = (sim, view, opts) => {
            if (gpu.state === "ready")
                gpu.render(sim, view, opts);
            else if (ctx2d)
                render2D(ctx2d, sim, view, opts);
        };
        const ro = new ResizeObserver(fit);
        ro.observe(wrap);
        const hintTimer = window.setTimeout(() => setTouched(true), 12000);
        let raf = 0;
        let last = performance.now();
        let hudAt = 0;
        let fps = 60;
        // drawing quality steps down if the device cannot keep up, and back up only cautiously
        let lite = false;
        let slowFor = 0;
        let fastFor = 0;
        let drops = 0;
        const tick = (now) => {
            const sim = simRef.current;
            const el = (now - last) / 1000;
            last = now;
            if (sim) {
                sim.frame(el);
                const c = cursor.current;
                drawFrame(sim, viewRef.current, {
                    dots: viewOpts.current.dots,
                    fill: viewOpts.current.fill,
                    mapView: viewOpts.current.mapView,
                    lite,
                    cursorX: c.x,
                    cursorY: c.y,
                    cursorShown: c.inside,
                });
                if (el > 0 && el < 0.5) {
                    fps += (1 / el - fps) * 0.08;
                    if (!lite) {
                        slowFor = fps < 40 ? slowFor + el : 0;
                        if (slowFor > 1.5) {
                            lite = true;
                            drops++;
                            fastFor = 0;
                        }
                    }
                    else if (drops < 2) {
                        fastFor = fps > 57 ? fastFor + el : 0;
                        if (fastFor > 8) {
                            lite = false;
                            slowFor = 0;
                        }
                    }
                }
                if (now - hudAt > 220) {
                    hudAt = now;
                    const f = sim.hoverFace;
                    const pr = probeScratch.current;
                    const inRiverScene = isRiverScene(sim.scene);
                    const inErosion = isErosionScene(sim.scene) && !!sim.erosion;
                    const inBanks = sim.scene === "banks" && !!sim.banks;
                    if (inRiverScene && f >= 0)
                        sim.sampleTerrain(c.x, c.y, pr);
                    setHud({
                        cells: sim.stats.cells,
                        points: sim.stats.points,
                        junctions: sim.stats.junctions,
                        particles: sim.particles.length,
                        fps: Math.round(fps),
                        hover: f >= 0,
                        p: f >= 0 ? sim.fP[f] : 1,
                        gas: f >= 0 ? sim.fgas[f] : 0,
                        height: inRiverScene && f >= 0 ? pr.height : 0,
                        ground: inRiverScene && f >= 0 ? pr.ground : 0,
                        delta: inErosion && f >= 0 ? pr.delta : 0,
                        slope: inRiverScene && f >= 0 ? pr.mag : 0,
                        inRiver: inRiverScene && f >= 0 && sim.friver[f] === 1,
                        eroded: inErosion ? sim.erosion.eroded : 0,
                        deposited: inErosion ? sim.erosion.deposited : 0,
                        bank: inBanks ? sim.banks.bankStored : 0,
                    });
                }
            }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => {
            alive = false;
            gpu.destroy();
            cancelAnimationFrame(raf);
            ro.disconnect();
            window.clearTimeout(hintTimer);
            window.clearTimeout(copyTimer.current);
        };
    }, [build, fit]);
    // ---- wheel + keyboard
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas)
            return;
        const bump = (d) => onParam("brushRadius", clamp(simParams.current.brushRadius + d, 14, 90));
        const onWheel = (e) => {
            e.preventDefault();
            bump(e.deltaY > 0 ? -3 : 3);
        };
        const syncBrush = () => {
            const sim = simRef.current;
            const c = cursor.current;
            if (sim && c.inside)
                sim.pointerAt(c.x, c.y, !shift.current);
        };
        const onKeyDown = (e) => {
            const t = e.target;
            const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");
            if (e.key === "Shift") {
                shift.current = true;
                syncBrush();
                return;
            }
            if (e.metaKey || e.ctrlKey || e.altKey)
                return;
            const k = e.key.toLowerCase();
            if (k === " " && !(t && t.tagName === "BUTTON")) {
                e.preventDefault();
                onParam("paused", !simParams.current.paused);
            }
            else if (typing) {
                return;
            }
            else if (k === "b") {
                const sim = simRef.current;
                const c = cursor.current;
                if (sim && c.inside)
                    sim.addBubble(c.x, c.y);
            }
            else if (k === "r") {
                build(sceneRef.current);
            }
            else if (k === "[")
                bump(-4);
            else if (k === "]")
                bump(4);
        };
        const onKeyUp = (e) => {
            if (e.key === "Shift") {
                shift.current = false;
                syncBrush();
            }
        };
        const onBlur = () => {
            shift.current = false;
            const sim = simRef.current;
            if (sim)
                sim.gasMode = 0;
        };
        canvas.addEventListener("wheel", onWheel, { passive: false });
        window.addEventListener("keydown", onKeyDown);
        window.addEventListener("keyup", onKeyUp);
        window.addEventListener("blur", onBlur);
        return () => {
            canvas.removeEventListener("wheel", onWheel);
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
            window.removeEventListener("blur", onBlur);
        };
    }, [build, onParam]);
    // ---- pointer
    const place = (e) => {
        const sim = simRef.current;
        if (!sim)
            return null;
        const r = e.currentTarget.getBoundingClientRect();
        const v = viewRef.current;
        const x = (e.clientX - r.left - v.ox) / v.scale;
        const y = (e.clientY - r.top - v.oy) / v.scale;
        const c = cursor.current;
        c.x = x;
        c.y = y;
        c.inside = true;
        shift.current = e.shiftKey;
        sim.pointerAt(x, y, !e.shiftKey);
        return sim;
    };
    const onPointerMove = (e) => {
        place(e);
    };
    const onPointerDown = (e) => {
        const sim = place(e);
        if (!sim)
            return;
        e.currentTarget.setPointerCapture(e.pointerId);
        if (!touched)
            setTouched(true);
        if (isRiverScene(sim.scene))
            return;
        const c = cursor.current;
        if (e.button === 2 || (e.button === 0 && (e.altKey || e.ctrlKey))) {
            sim.gasMode = -1;
        }
        else if (e.button === 1) {
            e.preventDefault();
            sim.addBubble(c.x, c.y);
        }
        else if (e.button === 0) {
            const tool = primaryRef.current;
            if (tool === "add")
                sim.gasMode = 1;
            else if (tool === "sink")
                sim.gasMode = -1;
            else if (tool === "bubble")
                sim.addBubble(c.x, c.y);
        }
    };
    const leave = () => {
        cursor.current.inside = false;
        simRef.current?.pointerGone();
    };
    /** once the pointer is on the canvas, keys belong to the simulation, not to the last-clicked control */
    const releaseFocus = () => {
        const a = document.activeElement;
        if (a instanceof HTMLElement && a !== document.body)
            a.blur();
    };
    const onPointerUp = (e) => {
        const sim = simRef.current;
        if (sim && e.buttons === 0)
            sim.gasMode = 0;
        if (e.pointerType !== "mouse")
            leave();
    };
    const onPointerCancel = () => {
        const sim = simRef.current;
        if (sim)
            sim.gasMode = 0;
        leave();
    };
    const isRiver = isRiverScene(scene);
    const isErosion = isErosionScene(scene);
    const isBanks = scene === "banks";
    return (<div className="flex h-dvh w-screen select-none flex-col overflow-hidden bg-[#05070b] font-mono text-[#dfe8f2] md:flex-row">
      <Panel open={open} onToggle={() => setOpen((o) => !o)} params={params} onParam={onParam} scene={scene} onScene={onScene} onReset={() => build(sceneRef.current)} onResetRiverDefaults={onResetRiverDefaults} primary={primary} onPrimary={onPrimary} mapView={mapView} onMapView={(v) => {
            mapViewManual.current = true;
            viewOpts.current.mapView = v;
            setMapView(v);
        }} onCopyParams={onCopyParams} onCopyTopology={onCopyTopology} copied={copied} dots={dots} onDots={(v) => {
            viewOpts.current.dots = v;
            setDots(v);
        }} fill={fill} onFill={(v) => {
            viewOpts.current.fill = v;
            setFill(v);
        }}/>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref={wrapRef} className="relative min-h-0 flex-1">
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full cursor-crosshair touch-none" aria-label={isRiver
            ? "River bank soap film simulation. Particles roll downhill and shape shrinking film walls. Move the pointer to push banks."
            : "Soap film simulation. Move the pointer to push films, hold the left button to add gas, the right button to sink gas."} onPointerEnter={releaseFocus} onPointerMove={onPointerMove} onPointerDown={(e) => {
            releaseFocus();
            onPointerDown(e);
        }} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onPointerLeave={leave} onContextMenu={(e) => e.preventDefault()} onAuxClick={(e) => e.preventDefault()}/>

          <div aria-hidden={touched} className={"pointer-events-none absolute inset-x-0 bottom-8 flex justify-center px-4 transition-opacity duration-700 " +
            (touched ? "opacity-0" : "opacity-100")}>
            {isBanks ? (<p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                banks shift <span className="text-[#dcf2ff]">white</span> → <span className="text-[#fcc45c]">gold</span> → <span className="text-[#f27634]">amber</span> as they load · shrinking shores deposit raised bars
              </p>) : isErosion ? (<p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                <span className="text-[#86e4ff]">cyan</span> cuts outer hills · <span className="text-[#ffb65c]">gold</span> deposits inner bars · move pointer to nudge banks
              </p>) : isRiver ? (<p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                particles roll downhill and shape shrinking banks&nbsp;·&nbsp;move pointer to push walls
              </p>) : scene === "particles" ? (<p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                particles push and bounce from the circular film&nbsp;·&nbsp;toggle gravity in <span className="text-[#ffb86b]">controls</span>
              </p>) : COARSE ? (<p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                drag to push the films&nbsp;·&nbsp;open <span className="text-[#ffb86b]">controls</span> to make a tap add
                or sink gas
              </p>) : (<p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                move to push the films&nbsp;·&nbsp;hold <span className="text-[#ffb86b]">left</span> to add
                gas&nbsp;·&nbsp;hold <span className="text-[#ff8fb0]">right</span> to sink it
              </p>)}
          </div>
        </div>

        <footer className="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-white/10 px-5 text-[10px] uppercase tracking-[0.18em] tabular-nums text-white/40">
          <div className="flex gap-4 whitespace-nowrap">
            {(isRiver || scene === "particles") && (<span>
                particles <span className="text-white/80">{hud.particles}</span>
              </span>)}
            {isErosion && (<span className="hidden md:inline">
                cut <span className="text-[#86e4ff]">{hud.eroded.toFixed(1)}</span>
                &nbsp;fill <span className="text-[#ffb65c]">{hud.deposited.toFixed(1)}</span>
                {isBanks && (<>
                    &nbsp;bank <span className="text-[#f27634]">{hud.bank.toFixed(1)}</span>
                  </>)}
              </span>)}
            <span>
              cells <span className="text-white/80">{hud.cells}</span>
            </span>
            <span>
              dots <span className="text-white/80">{hud.points}</span>
            </span>
            <span className="hidden sm:inline">
              junctions <span className="text-white/80">{hud.junctions}</span>
            </span>
            <span className="hidden lg:inline">
              <span className="text-white/80">{hud.fps}</span> fps
            </span>
          </div>
          <div className="flex gap-4 whitespace-nowrap">
            {params.paused && <span className="tracking-[0.3em] text-[#ffb86b]">paused</span>}
            {hud.hover ? (isRiver ? (<span>
                  <span className={hud.inRiver ? "text-[#7ad6ff]" : "text-white/60"}>
                    {hud.inRiver ? "river" : "land"}
                  </span>
                  &nbsp;&nbsp;h <span className="text-white/90">{hud.height.toFixed(3)}</span>
                  {isErosion && (<>
                      &nbsp;&nbsp;Δh <span className={hud.delta > 0.0005 ? "text-[#ffb65c]" : hud.delta < -0.0005 ? "text-[#86e4ff]" : "text-white/70"}>{fmtSigned(hud.delta, 3)}</span>
                    </>)}
                  &nbsp;&nbsp;g <span className="text-white/90">{hud.ground.toFixed(3)}</span>
                  &nbsp;&nbsp;|∇g| <span className="text-white/90">{hud.slope.toFixed(4)}</span>
                </span>) : (<span>
                  cell&nbsp;&nbsp;p <span className="text-white/90">{hud.p.toFixed(3)}</span>
                  &nbsp;&nbsp;gas <span className="text-white/90">{fmtGas(hud.gas)}</span>
                </span>)) : (<span className="hidden text-white/25 sm:inline">{isRiver ? "−∇(h + tilt)" : "p·v = n·r·t"}</span>)}
          </div>
        </footer>
      </main>
    </div>);
}
