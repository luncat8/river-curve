# findings-pitfalls

- capacity-gated migration stalls: inventory reaches C and stays, bends freeze. migrate unconditionally; capacity decides load vs inner-bank fill for the cut volume (paired cut/fill).
- resampling interpolated load destroys inventory (drift −6% after cutoffs); rescale interpolated load to the old sum after every resample.
- per-step tension smoothing is diffusion applied every step: smooth=0.01 already halves meander growth at migRate=1. keep ≤0.02 and retune migRate with it.
- thetaMax=100° lets bends creep past 150° for thousands of steps; 70° plateaus ~135° at defaults (seed1/5000). tuning knob per plan symptom, not a spec constant.
- downstream-weighted kappa (lag ~1w) is what turns local outward migration from pure diffusion into growing/translating bends.
