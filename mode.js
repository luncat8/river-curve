// owns: active solver mode selection and adapter dispatch
// edit for: mode catalog, transition state, mode step routing

const MODE = {
	active: 'central-line',
	options: [
		{ id: 'central-line', label: 'Central-line' },
		{ id: 'two-shores', label: 'Two shores' },
	],

	select(id, map, river, fraction) {
		for (const option of this.options) {
			if (option.id !== id) continue;
			this.active = id;
			if (id === 'two-shores') TWOSHORES.seed(map, river, fraction);
			return true;
		}
		return false;
	},

	refresh(map, river, fraction) {
		if (this.active === 'two-shores') TWOSHORES.seed(map, river, fraction);
	},

	geometry() {
		return this.active === 'two-shores' ? TWOSHORES.current : null;
	},

	stepping() {
		return this.active === 'central-line' || this.active === 'two-shores';
	},

	step(map, river, dt, dnMax, options) {
		if (this.active === 'central-line') {
			WATER.stepRiver(map, river, dt, dnMax, options);
			return true;
		}
		if (this.active === 'two-shores') {
			TWOSHORES.step(map, dt, options);
			return true;
		}
		return false;
	},

	note() {
		if (this.active === 'central-line')
			return 'Central-line solver active.';
		return 'Shores are closed curves around the water. They erode, silt up, join and part; there is no centre line.';
	},
};

if (typeof module !== 'undefined') module.exports = MODE;
