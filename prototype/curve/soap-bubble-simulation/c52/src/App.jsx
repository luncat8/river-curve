import { useCallback, useEffect, useRef, useState } from "react";
import { Sim, defaultParams } from "./sim/Sim";
import { render } from "./sim/render";
import Panel from "./components/Panel";
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const fmtGas = (g) => (g >= 1000 ? `${(g / 1000).toFixed(1)}k` : g.toFixed(0));
/** touch screens have no hover and no right button: a tap should only push by default */
const COARSE = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
const START_TOOL = COARSE ? "none" : "add";
export default function App() {
    const wrapRef = useRef(null);
    const canvasRef = useRef(null);
    const simRef = useRef(null);
    const viewRef = useRef({ scale: 1, ox: 0, oy: 0, dpr: 1, w: 1, h: 1 });
    const simParams = useRef(defaultParams());
    const cursor = useRef({ x: 0, y: 0, inside: false });
    const shift = useRef(false);
    const seed = useRef(0);
    const viewOpts = useRef({ dots: true, fill: true });
    const [params, setParams] = useState(defaultParams);
    const [scene, setScene] = useState("particles");
    const sceneRef = useRef("particles");
    const [primary, setPrimary] = useState(START_TOOL);
    const primaryRef = useRef(START_TOOL);
    const [dots, setDots] = useState(true);
    const [fill, setFill] = useState(true);
    const [open, setOpen] = useState(false);
    const [touched, setTouched] = useState(false);
    const [hud, setHud] = useState({ cells: 0, points: 0, junctions: 0, fps: 60, hover: false, p: 1, gas: 0 });
    const onParam = useCallback((k, v) => {
        simParams.current[k] = v;
        setParams((p) => ({ ...p, [k]: v }));
    }, []);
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
        const r = wrap.getBoundingClientRect();
        const cw = Math.max(r.width, 240);
        const ch = Math.max(r.height, 240);
        const aspect = clamp(cw / ch, 0.5, 2.4);
        const area = clamp(cw * ch, 520000, 1250000);
        const W = Math.round(Math.sqrt(area * aspect));
        const H = Math.round(area / W);
        seed.current += 1;
        const sim = new Sim(W, H, simParams.current, seed.current * 7919 + (Date.now() & 0xffff));
        sim.reset(which);
        simRef.current = sim;
        cursor.current.inside = false;
        fit();
    }, [fit]);
    const onScene = useCallback((s) => {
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
        const ctx = canvas.getContext("2d");
        if (!ctx)
            return;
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
                render(ctx, sim, viewRef.current, {
                    dots: viewOpts.current.dots,
                    fill: viewOpts.current.fill,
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
                    setHud({
                        cells: sim.stats.cells,
                        points: sim.stats.points,
                        junctions: sim.stats.junctions,
                        fps: Math.round(fps),
                        hover: f >= 0,
                        p: f >= 0 ? sim.fP[f] : 1,
                        gas: f >= 0 ? sim.fgas[f] : 0,
                    });
                }
            }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(raf);
            ro.disconnect();
            window.clearTimeout(hintTimer);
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
    return (<div className="flex h-dvh w-screen select-none flex-col overflow-hidden bg-[#05070b] font-mono text-[#dfe8f2] md:flex-row">
      <Panel open={open} onToggle={() => setOpen((o) => !o)} params={params} onParam={onParam} scene={scene} onScene={onScene} onReset={() => build(sceneRef.current)} primary={primary} onPrimary={onPrimary} dots={dots} onDots={(v) => {
            viewOpts.current.dots = v;
            setDots(v);
        }} fill={fill} onFill={(v) => {
            viewOpts.current.fill = v;
            setFill(v);
        }}/>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref={wrapRef} className="relative min-h-0 flex-1">
        <canvas ref={canvasRef} className="absolute inset-0 h-full w-full cursor-crosshair touch-none" aria-label="Soap film simulation. Move the pointer to push films, hold the left button to add gas, the right button to sink gas." onPointerEnter={releaseFocus} onPointerMove={onPointerMove} onPointerDown={(e) => {
            releaseFocus();
            onPointerDown(e);
        }} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onPointerLeave={leave} onContextMenu={(e) => e.preventDefault()} onAuxClick={(e) => e.preventDefault()}/>

          <div aria-hidden={touched} className={"pointer-events-none absolute inset-x-0 bottom-8 flex justify-center px-4 transition-opacity duration-700 " +
            (touched ? "opacity-0" : "opacity-100")}>
            {scene === "particles" ? (
              <p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                particles push and bounce from the circular film&nbsp;·&nbsp;toggle gravity in <span className="text-[#ffb86b]">controls</span>
              </p>
            ) : COARSE ? (
              <p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                drag to push the films&nbsp;·&nbsp;open <span className="text-[#ffb86b]">controls</span> to make a tap add
                or sink gas
              </p>
            ) : (
              <p className="rounded-full border border-white/15 bg-[#05070b]/75 px-4 py-2 text-center text-[11px] leading-snug text-white/70">
                move to push the films&nbsp;·&nbsp;hold <span className="text-[#ffb86b]">left</span> to add
                gas&nbsp;·&nbsp;hold <span className="text-[#ff8fb0]">right</span> to sink it
              </p>
            )}
          </div>
        </div>

        <footer className="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-white/10 px-5 text-[10px] uppercase tracking-[0.18em] tabular-nums text-white/40">
          <div className="flex gap-4 whitespace-nowrap">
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
            {hud.hover ? (<span>
                cell&nbsp;&nbsp;p <span className="text-white/90">{hud.p.toFixed(3)}</span>
                &nbsp;&nbsp;gas <span className="text-white/90">{fmtGas(hud.gas)}</span>
              </span>) : (<span className="hidden text-white/25 sm:inline">p·v = n·r·t</span>)}
          </div>
        </footer>
      </main>
    </div>);
}
