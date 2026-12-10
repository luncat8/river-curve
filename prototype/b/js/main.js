// owns: root, $, shared CFG, boot tail wiring only
// edit for: CFG defaults, dependency wiring, frame loop
const $ = id => document.getElementById(id);
const CFG = {
	seed: 1, spacing: 1.5, mapW: 128, mapH: 256,
	srcX: 64, srcY: 32, srcQ: 9,
	S: 0.01, n: 0.3, capExp: 2.5, capK: 1,
	eroTh: 0.02, depTh: 0.02, migRate: 1, thetaMax: 1.222,
	widthRate: 0.03, waterline: 0.45, bankH: 0.45,
	tight: 'damp', view: 'height', speed: 4
};
function bootDeps() {
	return {
		hydGeo: flowHydGeo, vel: flowVel, weq: flowWeq, capacity: flowCapacity,
		relaxWidth: flowRelaxWidth, deposit: hmStampDeposit, erode: hmStampErode,
		oxbow: hmStampOxbowPoint, addEroded: hmAddEroded,
		addDeposited: hmAddDeposited, addExported: hmAddExported
	};
}
function bootReset() {
	hmInit(CFG.seed);
	riverInit(CFG, bootDeps());
	uiMarkBaseline();
}
var frameAcc = 0;
function frameLoop() {
	frameAcc += CFG.speed;
	var steps = Math.floor(frameAcc);
	frameAcc -= steps;
	if (steps > 48) {
		steps = 48;
		frameAcc = 0;
	}
	for (var i = 0; i < steps; i++) stepChannel(1);
	rendDraw(CFG.view);
	uiHud();
	requestAnimationFrame(frameLoop);
}
rendInit($('canv'));
uiInit(CFG, bootReset);
bootReset();
requestAnimationFrame(frameLoop);
