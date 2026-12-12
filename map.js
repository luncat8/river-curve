// owns: heightmap, noise, hills, ground sampling, true gradients, ero(g)
// edit for: map size, noise field, slope model, erodibility

var MAPW = 128;
var MAPH = 256;
var S_REF = 1 / 2560;
var HSCALE = 16;

var heights = new Float32Array(MAPW * MAPH);

function hashCell(x, y, seed) {
	var h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
	h = (h ^ (h >>> 13)) * 1274126177 | 0;
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noiseCell(x, y, seed) {
	var xi = Math.floor(x), yi = Math.floor(y);
	var xf = x - xi, yf = y - yi;
	var a = hashCell(xi, yi, seed), b = hashCell(xi + 1, yi, seed);
	var c = hashCell(xi, yi + 1, seed), d = hashCell(xi + 1, yi + 1, seed);
	var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
	return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function mapRebuild(seed, noiseAmp) {
	for (var y = 0; y < MAPH; y++) {
		for (var x = 0; x < MAPW; x++) {
			heights[y * MAPW + x] = 0.5 + noiseAmp * (2 * noiseCell(x / 24, y / 24, seed) - 1);
		}
	}
}

function mapHill(x0, y0, r, h) {
	for (var y = 0; y < MAPH; y++) {
		for (var x = 0; x < MAPW; x++) {
			var dx = x - x0, dy = y - y0;
			heights[y * MAPW + x] += h * Math.exp(-(dx * dx + dy * dy) / (r * r));
		}
	}
}

function mapSample(x, y) {
	var xi = x < 0 ? 0 : x > MAPW - 1 ? MAPW - 1 : Math.round(x);
	var yi = y < 0 ? 0 : y > MAPH - 1 ? MAPH - 1 : Math.round(y);
	return heights[yi * MAPW + xi];
}

function mapGrad(x, y, out) {
	var d = 2;
	out.x = (mapSample(x + d, y) - mapSample(x - d, y)) / (2 * d * HSCALE);
	out.y = (mapSample(x, y + d) - mapSample(x, y - d)) / (2 * d * HSCALE);
}

function mapEro(g) {
	return 1 / (1 + 10 * Math.max(0, g - 0.5));
}

if (typeof module !== 'undefined') module.exports = { MAPW, MAPH, S_REF, HSCALE, heights, mapRebuild, mapHill, mapSample, mapGrad, mapEro, noiseCell };
