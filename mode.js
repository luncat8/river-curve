// owns: active solver mode selection and adapter dispatch
// edit for: mode catalog, transition state, mode step routing

const MODE = {
	active: 'central-line',
	options: [
		{ id: 'central-line', label: 'Central-line' },
		{ id: 'two-shores', label: 'Two shores' },
	],

	select(id) {
		for (const option of this.options) {
			if (option.id !== id) continue;
			this.active = id;
			return true;
		}
		return false;
	},

	step(map, river, dt, dnMax, options) {
		if (this.active !== 'central-line') return false;
		WATER.stepRiver(map, river, dt, dnMax, options);
		return true;
	},

	note() {
		if (this.active === 'central-line')
			return 'Central-line solver active.';
		return 'Two shores is scaffold-only: the canvas is a frozen Central-line snapshot. Switch back to resume simulation.';
	},
};

if (typeof module !== 'undefined') module.exports = MODE;
