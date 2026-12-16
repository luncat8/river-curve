// one-off WGSL syntax check: parses the shader blocks in src/sim/webgpu.js
import { WgslReflect } from "../node_modules/wgsl_reflect/wgsl_reflect.module.js";
import fs from "node:fs";
const src = fs.readFileSync(new URL("../src/sim/webgpu.js", import.meta.url), "utf8");
const blocks = [...src.matchAll(/const (WGSL_\w+) = \/\* wgsl \*\/ `([\s\S]*?)`;/g)];
let fail = 0;
for (const [, name, code] of blocks) {
  try {
    const r = new WgslReflect(code);
    const entries = [...r.entry.vertex, ...r.entry.fragment].map(e => e.name);
    console.log(`ok  ${name}: entries=[${entries.join(", ")}] uniforms=${r.uniforms.length} textures=${r.textures.length} samplers=${r.samplers.length}`);
    if (entries.length !== 2) { console.log(`FAIL ${name}: expected 2 entry points`); fail++; }
  } catch (e) {
    console.log(`FAIL ${name}: ${e.message}`); fail++;
  }
}
console.log(fail ? `WGSL FAIL (${fail})` : "WGSL PASS");
process.exit(fail ? 1 : 0);
