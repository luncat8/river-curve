plan: plan-central-line-flow.md (Y-wrap continuation; source changes travel as waves)
changed: flow_graph.js — lap return gated on live external inflow: with every spring at zero the circulating discharge drains at the wrap outlet instead of being fed back as a hidden spring (removed last-live-discharge sharing)
changed: water.js — advectFlow celerity is dQ/dA: normal-flow velocity at the anchored slopeRef floors the wave speed, so a recession no longer stalls as excess width dominates particle speed
changed: experiments/wrap_test.js — source-zero contracts now assert total/return 0 and the seam/max discharge draining to near zero, not a held circulation
changed: plan-central-line-flow.md, findings-pitfalls.md — corrected the perpetual-circulation note and the algebraic-tail note
validation: small wrap scene: graph total 0.02 -> 0.093 while on; source off: avgQ 0.076 -> 0 by t=1000, wet 0/33
validation: default 64x128 wrapY: source off avgQ 0.031 -> ~0 by t=4000 (max 5e-6), exported=0, lost=0; unwrapped avgQ 0.020 -> 0.0003 by t=2000
validation: wrap/routing/flow_graph/hydraulics/topology/sediment/erosion fixtures pass
decisions: internal circulation must never outlive external inflow — Source Q is the only spring; anything the graph drains at a wrap outlet returns only as next lap's inflow while a live spring feeds the lap
decisions: recession speed is a derivative (dQ/dA through the reference width), not particle velocity in the eroded width; the anchored-slope normal velocity is that derivative's finite limit
pitfalls: sharing a returning discharge by the last live discharge when all sources are off turns a drain into a perpetual spring (closed lap held ~0.07 graph total forever at Source Q=0)
next step suggestion: visual check — accumulate with Source Q on, then set it to 0: Q/speed should fall to zero across the lap instead of holding
