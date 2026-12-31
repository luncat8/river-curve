# User notes on the flow model (reference for the global task)

Kept verbatim as a reference for the design, not as a plan. `plan-flow-ends.md` is the plan.

> "i dislike idea of 'station order'. water should flow in natureal direction that comes from height
> gradient. i think if big amount of water in segment ant no way to output down - this is case to
> continue curve from this segment . this may be local minimum - in this case it may need to dig (if
> checkbox dig enabled) or calculate lake overflow if lakes implemented."

> "need to think better about architecture. i dont think head and tail should be special cases. water
> should flow by flow law and segment and nodes just serve ability to continue flow"

Consequences recorded so far:

- the station list is storage order, not flow order; nothing may be stored that depends on it being
  a canonical direction;
- an end is a place where a channel stops, not a role: discharge, pool or nothing are derived from
  the solved flow and the ground beyond it;
- the spring is a station, not index zero;
- continuing a curve is one operation both ends share (dig through a local minimum when the pit rule
  allows it, hold and later spill a lake otherwise);
- the graph is only there to let water pass between segments.
