// Headless smoke test for the WebGPU frame builder: runs _build() (all CPU-side
// tessellation, triangulation, stencil batching) against real simulations for every
// scene family and asserts the produced draw list is well-formed.
// Run: npm run smoke  (or: node scripts/smoke.mjs)

// WebGPU globals referenced by webgpu.js (real ones exist in the browser)
globalThis.GPUBufferUsage = { VERTEX: 0x20, COPY_DST: 0x8, UNIFORM: 0x40 };
globalThis.GPUTextureUsage = { TEXTURE_BINDING: 0x4, COPY_DST: 0x2, RENDER_ATTACHMENT: 0x10 };
globalThis.GPUShaderStage = { VERTEX: 0x1, FRAGMENT: 0x2 };
globalThis.GPUColorWrite = { NONE: 0x0, ALL: 0xf };

// minimal DOM stub for ensureTerrainCanvas (only used by river scenes)
globalThis.document = {
    createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
            createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
            putImageData: () => {},
        }),
    }),
};

const { createServer } = await import("vite");

const server = await createServer({
    root: new URL("..", import.meta.url).pathname,
    server: { middlewareMode: true, hmr: false },
    logLevel: "error",
    appType: "custom",
    optimizeDeps: { noDiscovery: true, include: [] },
});

let failures = 0;
const check = (cond, msg) => {
    if (!cond) {
        failures++;
        console.error("FAIL:", msg);
    }
};

try {
    const { createWebGPURenderer } = await server.ssrLoadModule("/src/sim/webgpu.js");
    const { Sim, MAP_NX, MAP_NY, defaultParams, banksDefaults, erosionDefaults, riverFlowDefaults } =
        await server.ssrLoadModule("/src/sim/Sim.js");

    // renderer boots without navigator.gpu (init fails) — we only exercise _build
    const origError = console.error;
    console.error = () => {};
    const renderer = createWebGPURenderer({ width: 1024, height: 768 });
    console.error = origError;
    // stub the GPU device bits that _build touches (terrain texture upload only)
    renderer.device = {
        queue: { copyExternalImageToTexture: () => {} },
        createTexture: (desc) => ({
            width: desc.size[0],
            height: desc.size[1],
            destroy() {},
            createView: () => ({}),
        }),
        createBindGroup: (desc) => desc,
    };
    renderer.bglTex = {};
    renderer.ubuf = {};
    renderer.sampler = {};

    const view = { scale: 0.6, ox: 12, oy: 24, dpr: 1, w: 1024, h: 768 };
    const CW = 1024;
    const CH = 768;

    const assertMesh = (label) => {
        const color = renderer.color;
        const tex = renderer.tex;
        check(color.n > 0, `${label}: color mesh empty`);
        // stride 12 = [x, y, packed RGBA] — only x/y are floats; RGBA bytes must not be read as f32
        for (let i = 0; i < color.n; i++) {
            if (!Number.isFinite(color.f32[i * 3]) || !Number.isFinite(color.f32[i * 3 + 1])) {
                check(false, `${label}: non-finite color vertex at vert ${i}`);
                break;
            }
        }
        // stride 20 = [x, y, u, v, packed RGBA]
        for (let i = 0; i < tex.n; i++) {
            const q = i * 5;
            if (!Number.isFinite(tex.f32[q]) || !Number.isFinite(tex.f32[q + 1]) ||
                !Number.isFinite(tex.f32[q + 2]) || !Number.isFinite(tex.f32[q + 3])) {
                check(false, `${label}: non-finite tex vertex at vert ${i}`);
                break;
            }
        }
        let inv = 0;
        let col = 0;
        for (const c of renderer.cmds) {
            const mesh = c.p === "tex" ? tex : color;
            check(c.n > 0, `${label}: zero-length draw`);
            check(c.s >= 0 && c.s + c.n <= mesh.n, `${label}: draw range ${c.s}+${c.n} > ${mesh.n} (${c.p})`);
            check(["bg", "color", "inv", "col", "tex"].includes(c.p), `${label}: unknown pipeline ${c.p}`);
            if (c.p === "inv") inv++;
            if (c.p === "col") col++;
        }
        // every _unionDraw emits inv, col, inv
        check(inv === 2 * col, `${label}: stencil unbalanced (inv=${inv}, col=${col})`);
        check(col > 0, `${label}: no shaded batches`);
        // world coords stay in a sane range (vessel is ~10^3 px)
        for (let i = 0; i < color.n; i++) {
            const x = color.f32[i * 3];
            const y = color.f32[i * 3 + 1];
            if (Math.abs(x) > 1e6 || Math.abs(y) > 1e6) {
                check(false, `${label}: vertex out of range (${x}, ${y})`);
                break;
            }
        }
        return { inv, col };
    };

    const build = (sim, opts, label) => {
        renderer.color.reset();
        renderer.tex.reset();
        renderer.cmds.length = 0;
        renderer._build(sim, view, opts, CW, CH);
        const counts = assertMesh(label);
        return counts;
    };

    const scenarios = [
        { scene: "banks", params: () => ({ ...defaultParams(), ...banksDefaults() }), river: true, mapView: "height" },
        { scene: "erosion", params: () => ({ ...defaultParams(), ...erosionDefaults() }), river: true, mapView: "delta" },
        { scene: "river", params: () => ({ ...defaultParams(), ...riverFlowDefaults() }), river: true, mapView: "gradient" },
        { scene: "particles", params: () => ({ ...defaultParams() }), river: false, mapView: "total" },
        { scene: "void", params: () => ({ ...defaultParams() }), river: false, mapView: "total" },
    ];

    for (const sc of scenarios) {
        const params = sc.params();
        const W = sc.river ? MAP_NX * 4 + 24 : 1000;
        const H = sc.river ? MAP_NY * 4 + 24 : 750;
        const sim = new Sim(W, H, params, 4242);
        sim.reset(sc.scene);
        for (let f = 0; f < 8; f++)
            sim.frame(1 / 60);
        // exercise hover, brush, gas mode, cursor paths
        sim.hoverFace = sim.falive.length > 1 ? 1 : 0;
        sim.brush.x = 300;
        sim.brush.y = 300;
        sim.brush.r = 42;
        sim.gasMode = sc.river ? 0 : 1;
        sim.time = 1.25;

        let opts = { dots: true, fill: true, mapView: sc.mapView, lite: false, cursorX: 120, cursorY: 140, cursorShown: true };
        let counts = build(sim, opts, `${sc.scene} full`);
        const fullCmds = renderer.cmds.length;
        const fullHist = {};
        for (const c of renderer.cmds)
            fullHist[c.p] = (fullHist[c.p] || 0) + 1;
        check(renderer.cmds.some((c) => c.p === "bg") === !sc.river, `${sc.scene}: bg gradient presence`);
        check(renderer.cmds.some((c) => c.p === "tex") === sc.river, `${sc.scene}: terrain tex presence`);
        check(fullHist.col > 0 && fullHist.inv === 2 * fullHist.col, `${sc.scene}: cell/union stencil batches missing`);
        if (sc.river && sc.mapView === "gradient")
            check(counts.col > 4, `${sc.scene}: arrows should add batches`);

        // topology changes between frames → triangulation cache rebuild
        for (let f = 0; f < 4; f++)
            sim.frame(1 / 60);
        build(sim, opts, `${sc.scene} rebuilt`);

        // lite + no dots/fill variant
        opts = { dots: false, fill: false, mapView: "off", lite: true, cursorX: 10, cursorY: 10, cursorShown: false };
        renderer.color.reset();
        renderer.tex.reset();
        renderer.cmds.length = 0;
        renderer._build(sim, view, opts, CW, CH);
        check(renderer.cmds.length > 0, `${sc.scene}: lite draw list empty`);
        for (const c of renderer.cmds) {
            const mesh = c.p === "tex" ? renderer.tex : renderer.color;
            if (c.s + c.n > mesh.n) {
                check(false, `${sc.scene}: lite range overflow`);
                break;
            }
        }

        console.log(
            `ok  ${sc.scene.padEnd(10)} full=${String(fullCmds).padStart(3)} lite=${String(renderer.cmds.length).padStart(3)} ` +
            `hist=${JSON.stringify(fullHist)}`
        );
    }

    console.log(failures === 0 ? "\nSMOKE PASS" : `\nSMOKE FAIL (${failures})`);
    if (failures > 0)
        process.exitCode = 1;
} finally {
    await server.close();
}
