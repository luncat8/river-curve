// owns: shared DOM lookup, feature wiring and animation boot
// edit for: script ownership order and application startup
const $ = id => document.getElementById(id);
function frame(now) {
	water.advance(now);
	render.draw(now);
	requestAnimationFrame(frame);
}
function boot() {
	water.reset();
	ui.setup();
	render.setup($('river-view'));
	requestAnimationFrame(frame);
}
window.addEventListener('DOMContentLoaded', boot);
