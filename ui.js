// owns: settings panel controls and live status labels
// edit for: control layout behavior and simulation settings
const ui = {
	play: null,
	flow: null,
	flowValue: null,
	erosion: null,
	erosionValue: null,
	rule: null,
	status: null,
	setup() {
		this.play = $('play');
		this.flow = $('flow');
		this.flowValue = $('flow-value');
		this.erosion = $('erosion');
		this.erosionValue = $('erosion-value');
		this.rule = $('tight-rule');
		this.status = $('status');
		this.play.addEventListener('click', () => {
			water.running = !water.running;
			this.play.textContent = water.running ? 'Pause flow' : 'Resume flow';
			this.status.textContent = water.running ? 'Channel evolving' : 'Simulation paused';
		});
		$('reset').addEventListener('click', () => {
			water.reset();
			this.status.textContent = 'New watershed seeded';
		});
		this.flow.addEventListener('input', () => {
			water.sourceFlow = Number(this.flow.value);
			this.flowValue.textContent = water.sourceFlow.toFixed(1);
		});
		this.erosion.addEventListener('input', () => {
			water.erosion = Number(this.erosion.value);
			this.erosionValue.textContent = (water.erosion / 0.000035).toFixed(1) + '×';
		});
		this.rule.addEventListener('change', () => {
			curve.rule = this.rule.value;
			this.status.textContent = this.rule.options[this.rule.selectedIndex].text + ' active';
		});
		$('rule-help').addEventListener('click', event => {
			const description = $('rule-description');
			description.hidden = !description.hidden;
			event.currentTarget.setAttribute('aria-expanded', String(!description.hidden));
		});
	}
};
if (typeof module !== 'undefined') module.exports = ui;
