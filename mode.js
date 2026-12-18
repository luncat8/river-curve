// owns: active solver mode selection and adapter dispatch
// edit for: mode catalog, transition state, mode step routing

const MODE = {
	active: 'central-line',
	options: [
		{ id: 'central-line', label: 'Central-line' },
		{ id: 'two-shores', label: 'Two shores' },
	],

	select(id, river, map) {
		for (const option of this.options) {
			if (option.id !== id) continue;
			this.active = id;
			if (id === 'two-shores') SHORE.seed(river, map);
			return true;
		}
		return false;
	},

	refresh(river, map) {
		if (this.active === 'two-shores') SHORE.seed(river, map);
	},

	geometry() {
		return this.active === 'two-shores' ? SHORE.current : null;
	},

	step(map, river, dt, dnMax, options) {
		if (this.active !== 'central-line') return false;
		WATER.stepRiver(map, river, dt, dnMax, options);
		return true;
	},

	note() {
		if (this.active === 'central-line')
			return 'Central-line solver active.';
		return 'Two-shore bank curves are seeded from the current reach; flow and bank evolution are not active yet.';
	},
};

if (typeof module !== 'undefined') module.exports = MODE;
