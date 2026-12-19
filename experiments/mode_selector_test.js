// owns: mode selection and solver-dispatch fixtures
// edit for: mode catalog, active mode and adapter routing checks

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let steps = 0;
let shoreSeeds = 0;
let shoreSteps = 0;
let shoreFraction;
const context = vm.createContext({
	SHORE: {
		current: null,
		seed(river, fraction) {
			shoreSeeds++;
			shoreFraction = fraction;
			this.current = { river };
		},
		step() {
			shoreSteps++;
		},
	},
	WATER: {
		stepRiver(map, river, dt, dnMax, options) {
			steps++;
			assert.deepEqual([map, river, dt, dnMax, options], ['map', 'river', 0.25, 0.1, 'options']);
		},
	},
});
const source = fs.readFileSync(path.join(__dirname, '..', 'mode.js'), 'utf8');
vm.runInContext(source, context, { filename: 'mode.js' });

assert.equal(vm.runInContext('MODE.active', context), 'central-line');
assert.deepEqual(
	Array.from(vm.runInContext('MODE.options', context), option => [option.id, option.label]),
	[['central-line', 'Central-line'], ['two-shores', 'Two shores']],
);
assert.equal(vm.runInContext('MODE.step("map", "river", 0.25, 0.1, "options")', context), true);
assert.equal(steps, 1, 'central-line dispatches to the existing water solver');
assert.equal(vm.runInContext('MODE.select("two-shores", "reach", 0.5)', context), true);
assert.equal(shoreSeeds, 1, 'Two shores seeds its own geometry');
assert.equal(shoreFraction, 0.5, 'Two shores forwards the source-sediment fraction to its seed');
assert.equal(vm.runInContext('MODE.geometry().river', context), 'reach');
assert.equal(vm.runInContext('MODE.stepping()', context), true, 'Two shores runs the shared step loop');
assert.equal(vm.runInContext('MODE.step("map", "river", 0.25, 0.1, "options")', context), true);
assert.equal(shoreSteps, 1, 'Two shores dispatches to the shore step');
assert.equal(steps, 1, 'Two shores does not run the central-line solver');
assert.match(vm.runInContext('MODE.note()', context), /banks erode and weld through the shared laws/);
assert.equal(vm.runInContext('MODE.select("unknown")', context), false);
assert.equal(vm.runInContext('MODE.active', context), 'two-shores', 'unknown modes leave selection unchanged');
assert.equal(vm.runInContext('MODE.select("central-line")', context), true);
assert.equal(vm.runInContext('MODE.step("map", "river", 0.25, 0.1, "options")', context), true);
assert.equal(steps, 2, 'Central-line resumes through the existing solver adapter');
assert.equal(shoreSteps, 1, 'Central-line does not advance the shore step');
console.log('mode_selector=pass');
