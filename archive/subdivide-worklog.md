subdivide
changed: river.js — bounded c52 cubic splits and preserved retired channel paths
changed: render.js — draw retired paths without returning them to topology or hydraulics
changed: experiments/remap_stability_test.js, experiments/topology_test.js — curve and preservation regressions
validation: node syntax checks; remap, migration, sediment capacity, topology, and render fixtures pass
decisions: retired paths stay visible but inactive, avoiding repeated topology cuts and double-counting sediment.
