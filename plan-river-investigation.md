# Centerline river evolution

## Exchange and bank targets

The section's suspended concentration determines straight-flow exchange: below half capacity, clear-water erosion acts on both banks; above half capacity, sediment can deposit on both. Neither symmetric process steers a straight centerline, even if bank heights differ. Curvature adds outer-bank erosion and biases deposition toward the inner bank. The downstream curvature lag is tapered by local curvature, so a lag from an upstream bend cannot by itself drive a locally straight section.

Bank footprints follow the virtual wet edges. An eroded cell approaches the local waterline while its virtual reserve supplies additional sediment. A deposit cell approaches the current elevation of its immediate outward grid neighbor (the dominant component of the section normal), including live tilt. Positive height difference, footprint coverage, transport rate and available load govern each incremental fill. A stored fill cannot exceed that neighbor or the available sediment. The target is live, not a snapshot taken before the channel was dug; local high ground farther away cannot by itself create a raised bar. At a map boundary without an outward neighbor there is no fill headroom.

Curvature-driven motion and material cost respond continuously to changing conditions. The flow-column resistance in the displacement solve avoids a free jump across an exhausted terrain footprint. Width changes are based on the measured stored cut and fill, not on artificial sediment. Clear source water is the default; recycling and source sediment remain optional.

## Geometry and validation

Do not repeatedly interpolate a stationary polyline. Resample to the target arc spacing only when an interval falls outside one-half to one-and-a-half times that spacing; conserve sediment and section history on each remap. This reduces unnecessary corner cutting, but does not prove that remapping was the sole cause of every reported stall. Test both zero-motion geometry and actual motion over successive long windows; instantaneous migration or ledger closure alone is insufficient evidence of visual evolution.

Regression fixtures cover live unequal and tilted neighbor elevations, partial-cell and finite-precision fills, straight clear/neutral/sediment-rich exchange, an upstream bend followed by a straight reach, stationary and moving curves, long-run clear and sediment-rich scenes, and sediment ledger closure. Visual review across seeds, source concentrations and map-edge cases is still needed; the finite map and simplified virtual banks do not guarantee indefinite meandering.

## Open: pixels adjacent to the displayed centerline

The current footprints remain at the virtual wet edges, not necessarily at the nearest cells to the displayed centerline. Moving both cut and fill footprints directly onto the same centerline-adjacent cells requires an ownership rule: a naive global exclusion of cells touched by erosion suppresses downstream deposition when clear-water erosion touches both banks. Resolve the per-side exchange and raster-cell ownership together, then repeat the sediment, long-run and visual checks before claiming this part of the requested behavior.
