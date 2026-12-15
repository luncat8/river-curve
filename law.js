// owns: shared hydraulic and section rate formulas
// edit for: speed, reference width and section laws

const LAW = {
	// Routing supplies zero discharge at flat or adverse head.
	speed(q, width, depth) {
		if (q <= 0 || width <= 0 || depth <= 0) return 0;
		return q / (width * depth);
	},

	referenceWidth(q, depth, slope, roughness) {
		if (q <= 0 || depth <= 0 || slope <= 0 || roughness <= 0) return 0;
		return q * roughness / (Math.pow(depth, 5 / 3) * Math.sqrt(slope));
	},

	widthAfterReferenceChange(width, oldReference, newReference, slope) {
		if (slope <= 0) return width;
		return Math.max(0, width + newReference - oldReference);
	}
};

if (typeof module !== 'undefined') module.exports = LAW;
