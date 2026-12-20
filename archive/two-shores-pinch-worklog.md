Two Shores — blocked through-channel
- shores.js: prohibit same-reach opposite-bank proximity welds; reject newly pinched bank/spacing candidates, and reroute a blocked isolated source reach along live terrain after bank retries fail.
- bed.js / river.js: reuse downhill tracing without digging and path sampling without a synthetic meander for recovery.
- Recovery preserves suspended sediment and leaves terrain and ledger untouched; it does not tear down junctions in multi-reach networks.
- Validation: shore geometry, erosion, flow, face cache, initial bed and 8,640-step pinch regression passed; final 640 steps eroded 2.6797 units and outlet discharge stayed positive at the final sample.
- Next: add a junction-aware local recovery rule for blocked multi-reach channels.
