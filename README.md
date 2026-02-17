# Emergency Ambulance Dispatch — Priority & Traffic-Aware Simulation

A lightweight web app demonstrating DSA-driven ambulance dispatch using:
- Graph (adjacency list) with edge weights (distance × traffic)
- Dijkstra shortest path for ETA
- Priority Queue (max-heap) for request scheduling
- Greedy k-candidate selection with priority weighting

## Run

Option 1: Open `index.html` directly in your browser.

Option 2: Serve locally (recommended):
- Python: `python -m http.server 8080`
- Node: `npx http-server -p 8080 --silent`

Then open `http://localhost:8080`.

## How It Works

- City graph: Random nodes placed on SVG canvas; edges connect to nearest neighbors with random `traffic_factor ∈ [1.0, 3.0]`.
- ETA: Sum of `distance × traffic_factor` along the shortest path (Dijkstra).
- Requests: Generated periodically with priority 1–5; stored in a max-heap by priority, then timestamp.
- Dispatcher: For the highest-priority request, find k nearest idle ambulances by ETA; score each by `score = ETA - α × priority`; pick lowest score.
- Lifecycle: Ambulance `DISPATCHED` → reaches patient → `TRANSPORTING` to nearest hospital → `IDLE`.

## Controls

- Nodes (map_size), Edges per node (edge_density), Ambulances, Hospitals
- k candidates, α (priority weight), Dispatch interval
- Initialize, Start, Stop, Reset

## Visualization

- Nodes: Green = hospital, Yellow = normal
- Edges: Grey lines with labels `distance/traffic`
- Ambulances: Blue squares, labeled `A#`
- Panels: Active requests, Ambulance status table, Dispatch log

## Files

- `index.html` — UI layout and controls
- `styles.css` — Minimal styling
- `app.js` — Simulation logic (DSA, dispatcher, rendering)

## Extensions (ideas)

- Dynamic traffic spikes (periodically perturb edge traffic factors)
- Fairness penalty to balance ambulance workload
- Return-to-base policies
- Metrics: average response time, throughput

## License

MIT
