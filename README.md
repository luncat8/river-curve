# River Curve

A self-balancing river simulation: one water curve per reach, shores that expand and collapse with the water amount, meanders that erode the outer bank and stall before closing, and a watershed that keeps its curves when a source stops or a bend cuts off.

## Run

Open `index.html` directly or serve the folder (`python3 -m http.server`). No build, no modules, no network.

## Check

```
node experiments/graph-test.js
node experiments/channel-test.js
node experiments/gui-test.js
```
