// owns: regression checks for node flow, load, and topological ordering
// edit for: split, confluence, inactive outlet, and graph validation scenarios

const assert = require('node:assert/strict');
const NODE = require('../prototypes/node.js');
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);
const graph = NODE.create();
// Deliberately add nodes out of flow order.
const sink = NODE.addNode(graph, 'sink');
const junction = NODE.addNode(graph, 'lake');
const source = NODE.addNode(graph, 'source', 12, 6);
const source2 = NODE.addNode(graph, 'source', 8, 2);
const sink2 = NODE.addNode(graph, 'sink');
const a = NODE.addReach(graph, source, junction, 2, 1, 0.01, 10);
NODE.addReach(graph, source2, junction, 3, 1, 0.01, 10);
const narrow = NODE.addReach(graph, junction, sink, 2, 1, 0.01, 10);
const wide = NODE.addReach(graph, junction, sink2, 4, 1, 0.01, 10);
assert.equal(NODE.compile(graph), true);
NODE.route(graph);
close(junction.q, 20); close(junction.load, 8);
close(narrow.q + wide.q, 20); close(narrow.load + wide.load, 8);
close(wide.q, 2 * narrow.q); close(wide.load, 2 * narrow.load);
close(sink.retainedQ + sink2.retainedQ, 20);
close(sink.retainedLoad + sink2.retainedLoad, 8);
// Zero and negative slopes cannot transport, and are reset after a previous route.
narrow.slope = 0; wide.slope = -1;
NODE.route(graph);
close(narrow.q, 0); close(wide.q, 0); close(wide.load, 0);
close(junction.retainedQ, 20); close(junction.retainedLoad, 8);
// Load with no water stays at the node even if an outlet conducts.
narrow.slope = 0.01;
source.sourceQ = 0; source2.sourceQ = 0;
NODE.route(graph);
close(source.retainedLoad + source2.retainedLoad, 8); close(narrow.load, 0);
// Flow rates are recomputed, not accumulated, and disconnected input is preserved.
source2.sourceQ = 8; narrow.slope = 0;
source.sourceQ = 0; source.sourceLoad = 0;
NODE.route(graph);
close(a.q, 0); close(junction.retainedQ, 8);
NODE.addReach(graph, junction, source, 1, 1, 0, 1);
assert.throws(() => NODE.route(graph), /compile/);
assert.equal(NODE.compile(graph), false);
assert.throws(() => NODE.route(graph), /acyclic/);
assert.throws(() => NODE.addReach(graph, source, sink, 0, 1, 1, 1), RangeError);

const storage = NODE.create();
const feed = NODE.addNode(storage, 'source', 0, 0);
const basin = NODE.addNode(storage, 'lake');
const outlet = NODE.addNode(storage, 'sink');
NODE.addReach(storage, feed, basin, 1, 1, 1, 1);
const discharge = NODE.addReach(storage, basin, outlet, 1, 1, 1, 1);
const ring = NODE.addReach(storage, basin, basin, 1, 1, 0, 1);
basin.settled = 100;
ring.sent = 100;
assert.equal(NODE.compile(storage), true);
NODE.walk(storage, true);
close(basin.settled, 100); close(basin.settledTotal, 0); close(discharge.load, 0);
feed.sourceQ = 10;
discharge.slope = 0;
NODE.walk(storage, true);
close(basin.settled, 100); close(basin.settledTotal, 0); close(discharge.load, 0);
discharge.slope = 1;
ring.sent = 100;
NODE.walk(storage, true);
close(basin.settled, 5); close(basin.settledTotal, 95); close(discharge.load, 95);
// A routed query reads the same state without draining it.
NODE.route(storage);
close(basin.settled, 5); close(basin.settledTotal, 95);
NODE.walk(storage, true);
close(basin.settled, 0.25); close(basin.settledTotal, 99.75); close(discharge.load, 4.75);

// A lake with no conducting outlet stores this pass's incoming load, then releases it by fraction.
const deadEnd = NODE.create();
const spring = NODE.addNode(deadEnd, 'source', 1, 3);
const isolated = NODE.addNode(deadEnd, 'lake');
const outlet2 = NODE.addNode(deadEnd, 'sink');
NODE.addReach(deadEnd, spring, isolated, 1, 1, 1, 1);
assert.equal(NODE.compile(deadEnd), true);
NODE.walk(deadEnd, true);
close(isolated.settled, 3);
assert.equal(isolated.retainedLoad, 3);
NODE.addReach(deadEnd, isolated, outlet2, 1, 1, 1, 1);
assert.equal(NODE.compile(deadEnd), true);
NODE.walk(deadEnd, true);
close(isolated.settled, 0.15);
close(isolated.settledTotal, 2.85);
close(isolated.outgoing[0].load, 5.85);
console.log('scenario=node_graph confluence=pass split=pass retention=pass cycle=pass storage=pass dead_end=pass');
