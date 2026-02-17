// Emergency Ambulance Dispatch Simulation (Vanilla JS)

// ----------- Utilities -----------
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function randFloat(min, max) { return Math.random() * (max - min) + min; }
function nowMs() { return Date.now(); }

// ----------- Priority Queue (Max-Heap by comparator) -----------
class PriorityQueue {
    constructor(compareFn) {
        this.data = [];
        this.compare = compareFn; // returns true if a has higher priority than b
    }
    size() { return this.data.length; }
    peek() { return this.data[0]; }
    push(item) {
        this.data.push(item);
        this.heapifyUp(this.data.length - 1);
    }
    pop() {
        if (this.data.length === 0) return undefined;
        const top = this.data[0];
        const end = this.data.pop();
        if (this.data.length > 0) {
            this.data[0] = end;
            this.heapifyDown(0);
        }
        return top;
    }
    heapifyUp(idx) {
        while (idx > 0) {
            const parent = Math.floor((idx - 1) / 2);
            if (this.compare(this.data[idx], this.data[parent])) {
                [this.data[idx], this.data[parent]] = [this.data[parent], this.data[idx]];
                idx = parent;
            } else break;
        }
    }
    heapifyDown(idx) {
        const n = this.data.length;
        while (true) {
            let left = idx * 2 + 1;
            let right = idx * 2 + 2;
            let best = idx;
            if (left < n && this.compare(this.data[left], this.data[best])) best = left;
            if (right < n && this.compare(this.data[right], this.data[best])) best = right;
            if (best !== idx) {
                [this.data[idx], this.data[best]] = [this.data[best], this.data[idx]];
                idx = best;
            } else break;
        }
    }
}

// ----------- Graph with Dijkstra (ETA = distance * traffic_factor) -----------
class Graph {
    constructor() {
        this.nodes = []; // [{id, x, y, isHospital}]
        this.adj = new Map(); // nodeId -> [{to, distance, traffic}]
    }
    addNode(node) {
        this.nodes.push(node);
        this.adj.set(node.id, []);
    }
    addUndirectedEdge(a, b, distance, traffic) {
        this.adj.get(a).push({ to: b, distance, traffic });
        this.adj.get(b).push({ to: a, distance, traffic });
    }
    neighbors(id) { return this.adj.get(id) || []; }
    etaTime(a, b) {
        // Dijkstra using edge weight = distance * traffic
        const dist = new Map();
        const prev = new Map();
        const visited = new Set();
        const pq = new PriorityQueue((x, y) => x.priority < y.priority); // min-heap on priority
        this.nodes.forEach(n => dist.set(n.id, Infinity));
        dist.set(a, 0);
        pq.push({ node: a, priority: 0 });
        while (pq.size()) {
            const { node } = pq.pop();
            if (visited.has(node)) continue;
            visited.add(node);
            if (node === b) break;
            for (const e of this.neighbors(node)) {
                const w = e.distance * e.traffic;
                const alt = dist.get(node) + w;
                if (alt < dist.get(e.to)) {
                    dist.set(e.to, alt);
                    prev.set(e.to, node);
                    pq.push({ node: e.to, priority: alt });
                }
            }
        }
        return { eta: dist.get(b), prev };
    }
    shortestPath(a, b) {
        const { prev } = this.etaTime(a, b);
        const path = [];
        let cur = b;
        while (cur !== undefined) {
            path.push(cur);
            if (cur === a) break;
            cur = prev.get(cur);
        }
        return path.reverse();
    }
}

// ----------- Models -----------  
const AmbulanceStatus = { IDLE: 'IDLE', DISPATCHED: 'DISPATCHED', TRANSPORTING: 'TRANSPORTING' };

class Ambulance {
    constructor(id, currentNode) {
        this.id = id;
        this.current_node = currentNode;
        this.status = AmbulanceStatus.IDLE;
        this.available_in = 0; // seconds
        this.total_trips_completed = 0;
        this.path = []; // sequence of nodes for movement
        this.pathProgress = 0; // index in path
        this.moving = false;
        this.segRemaining = null; // time remaining on current segment
        this.segTotal = 0; // total time for current segment
        this.renderX = 0;
        this.renderY = 0;
        this.targetRequestId = null;
    }
}

class EmergencyRequest {
    constructor(id, nodeId, priority) {
        this.id = id;
        this.location_node = nodeId;
        this.priority = priority; // 1..5
        this.timestamp = nowMs();
        this.assigned_ambulance = null;
        this.served = false;
        this.state = 'PENDING'; // PENDING -> ASSIGNED -> PICKED -> SERVED
    }
}

// ----------- Dispatcher -----------
class Dispatcher {
    constructor(graph, params) {
        this.graph = graph;
        this.params = params; // { k, alpha }
        this.requestQueue = new PriorityQueue((a, b) => {
            if (a.priority !== b.priority) return a.priority > b.priority; // max priority first
            return a.timestamp < b.timestamp; // earlier first
        });
    }
    enqueueRequest(req) { this.requestQueue.push(req); }
    hasPending() { return this.requestQueue.size() > 0; }
    dispatch(ambulances) {
        if (!this.hasPending()) return null;
        const req = this.requestQueue.pop();
        // Get idle ambulances
        const idle = ambulances.filter(a => a.status === AmbulanceStatus.IDLE);
        if (idle.length === 0) {
            // No idle now; reinsert request with same timestamp so it remains at top
            this.requestQueue.push(req);
            return null;
        }
        // Find k nearest (by ETA)
        const etaList = idle.map(a => ({ a, eta: this.graph.etaTime(a.current_node, req.location_node).eta }));
        etaList.sort((x, y) => x.eta - y.eta);
        const candidates = etaList.slice(0, Math.min(this.params.k, etaList.length));
        // Score = ETA - alpha * priority (lower is better)
        let best = null;
        let bestScore = Infinity;
        for (const c of candidates) {
            const score = c.eta - this.params.alpha * req.priority;
            if (score < bestScore) { bestScore = score; best = c; }
        }
        if (!best) {
            this.requestQueue.push(req);
            return null;
        }
        // Assign
        req.assigned_ambulance = best.a.id;
        req.state = 'ASSIGNED';
        best.a.targetRequestId = req.id;
        const path = this.graph.shortestPath(best.a.current_node, req.location_node);
        best.a.path = path;
        best.a.pathProgress = 0;
        best.a.status = AmbulanceStatus.DISPATCHED;
        best.a.moving = true;
        best.a.segRemaining = null;
        best.a.segTotal = 0;
        // Set availability estimate (round trip ETA: to patient + to nearest hospital)
        const toPatient = best.eta;
        const nearestHospital = Array.from(sim.hospitals).map(h => ({ id: h, eta: this.graph.etaTime(req.location_node, h).eta }))
            .sort((x, y) => x.eta - y.eta)[0];
        const toHospital = nearestHospital ? nearestHospital.eta : 0;
        best.a.available_in = toPatient + toHospital;
        log(`Assigned Request R${req.id} (P${req.priority}) to Ambulance A${best.a.id}. ETA=${best.eta.toFixed(1)} time units`);
        return req;
    }
}

// ----------- Simulation Engine -----------
const sim = {
    graph: null,
    ambulances: [],
    hospitals: new Set(),
    dispatcher: null,
    params: { k: 3, alpha: 5, dispatchIntervalSec: 6, mapSize: 14, edgeDensity: 3, ambulanceCount: 6, hospitalCount: 3, speed: 1 },
    reqCounter: 1,
    running: false,
    timers: { requestGen: null, tick: null },
    requests: [],
};

// ----------- Initialization -----------
function initGraph() {
    const g = new Graph();
    const width = 950, height = 650, margin = 25;
    // Place nodes randomly
    for (let i = 0; i < sim.params.mapSize; i++) {
        const node = { id: i, x: randInt(margin, width - margin), y: randInt(margin, height - margin), isHospital: false };
        g.addNode(node);
    }
    // Choose hospitals
    sim.hospitals = new Set();
    while (sim.hospitals.size < Math.min(sim.params.hospitalCount, sim.params.mapSize)) {
        sim.hospitals.add(randInt(0, sim.params.mapSize - 1));
    }
    for (const id of sim.hospitals) {
        const n = g.nodes.find(n => n.id === id);
        if (n) n.isHospital = true;
    }
    // Connect edges: for each node, connect to nearest N neighbors by Euclidean distance; assign traffic 1-3
    const desired = sim.params.edgeDensity;
    for (const n of g.nodes) {
        const distances = g.nodes.filter(m => m.id !== n.id).map(m => ({ id: m.id, d: Math.hypot(n.x - m.x, n.y - m.y) }));
        distances.sort((a, b) => a.d - b.d);
        for (let i = 0; i < Math.min(desired, distances.length); i++) {
            const m = distances[i];
            const traffic = Number(randFloat(1.0, 3.0).toFixed(2));
            g.addUndirectedEdge(n.id, m.id, Number(m.d.toFixed(1)), traffic);
        }
    }
    sim.graph = g;
}

function initAmbulances() {
    sim.ambulances = [];
    const used = new Set();
    for (let i = 0; i < sim.params.ambulanceCount; i++) {
        let nodeId;
        // Try place first at hospitals if available, then anywhere unique
        if (i < sim.hospitals.size) {
            nodeId = Array.from(sim.hospitals)[i];
        } else {
            do { nodeId = randInt(0, sim.params.mapSize - 1); } while (used.has(nodeId));
        }
        used.add(nodeId);
        sim.ambulances.push(new Ambulance(i + 1, nodeId));
    }
}

function initDispatcher() {
    sim.dispatcher = new Dispatcher(sim.graph, { k: sim.params.k, alpha: sim.params.alpha });
}

// ----------- Visualization (SVG) -----------
const svg = {
    root: null,
    groups: { edges: null, edgeLabels: null, nodes: null, requests: null, ambulances: null },
};

function mountSvg() {
    svg.root = document.getElementById('city-svg');
    svg.root.innerHTML = '';
    svg.groups.edges = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    svg.groups.edgeLabels = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    svg.groups.nodes = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    svg.groups.requests = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    svg.groups.ambulances = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    svg.root.appendChild(svg.groups.edges);
    svg.root.appendChild(svg.groups.edgeLabels);
    svg.root.appendChild(svg.groups.nodes);
    svg.root.appendChild(svg.groups.requests);
    svg.root.appendChild(svg.groups.ambulances);
}

function renderGraph() {
    svg.groups.edges.innerHTML = '';
    svg.groups.edgeLabels.innerHTML = '';
    // Draw edges with labels
    for (const [from, list] of sim.graph.adj.entries()) {
        for (const e of list) {
            if (from < e.to) { // avoid duplicates
                const a = sim.graph.nodes[from];
                const b = sim.graph.nodes[e.to];
                const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
                line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
                const cls = e.traffic > 2.5 ? 'edge very-high-traffic' : (e.traffic > 2.0 ? 'edge high-traffic' : 'edge');
                line.setAttribute('class', cls);
                svg.groups.edges.appendChild(line);
                const midx = (a.x + b.x) / 2; const midy = (a.y + b.y) / 2;
                const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                label.setAttribute('x', midx); label.setAttribute('y', midy);
                label.setAttribute('class', 'edge-label');
                label.textContent = `${e.distance}/${e.traffic}`;
                svg.groups.edgeLabels.appendChild(label);
            }
        }
    }
    // Draw nodes
    svg.groups.nodes.innerHTML = '';
    for (const n of sim.graph.nodes) {
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', n.x); circle.setAttribute('cy', n.y); circle.setAttribute('r', n.isHospital ? 10 : 7);
        circle.setAttribute('class', `node ${n.isHospital ? 'hospital' : 'normal'}`);
        svg.groups.nodes.appendChild(circle);
        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('x', n.x + 10); label.setAttribute('y', n.y - 10);
        label.setAttribute('class', 'node-label');
        label.textContent = `N${n.id}${n.isHospital ? ' (H)' : ''}`;
        svg.groups.nodes.appendChild(label);
    }
}

function renderAmbulances() {
    svg.groups.ambulances.innerHTML = '';
    for (const a of sim.ambulances) {
        const pos = { x: a.renderX ?? sim.graph.nodes[a.current_node].x, y: a.renderY ?? sim.graph.nodes[a.current_node].y };
        const amb = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        const size = 10;
        amb.setAttribute('x', pos.x - size / 2);
        amb.setAttribute('y', pos.y - size / 2);
        amb.setAttribute('width', size);
        amb.setAttribute('height', size);
        amb.setAttribute('rx', 2);
        amb.setAttribute('class', 'ambulance');
        svg.groups.ambulances.appendChild(amb);
        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('x', pos.x + 6); label.setAttribute('y', pos.y + 12);
        label.setAttribute('class', 'amb-label');
        label.textContent = `A${a.id}`;
        svg.groups.ambulances.appendChild(label);
    }
}

function renderRequests() {
    svg.groups.requests.innerHTML = '';
    for (const r of sim.requests) {
        if (r.state === 'SERVED') continue;
        const n = sim.graph.nodes[r.location_node];
        const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        circle.setAttribute('cx', n.x);
        circle.setAttribute('cy', n.y);
        circle.setAttribute('r', 9);
        const cls = r.state === 'PENDING' ? 'request-pending' : (r.state === 'ASSIGNED' ? 'request-assigned' : 'request-picked');
        circle.setAttribute('class', `request ${cls}`);
        group.appendChild(circle);
        const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
        label.setAttribute('x', n.x + 12);
        label.setAttribute('y', n.y + 4);
        label.setAttribute('class', 'req-label');
        label.textContent = `R${r.id} P${r.priority}`;
        group.appendChild(label);
        svg.groups.requests.appendChild(group);
    }
}

// ----------- UI Panels -----------
function refreshAmbulanceTable() {
    const tbody = document.querySelector('#ambulances-table tbody');
    tbody.innerHTML = '';
    for (const a of sim.ambulances) {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>A${a.id}</td><td>${a.status}</td><td>N${a.current_node}</td><td>${a.available_in.toFixed(0)}s</td><td>${a.total_trips_completed}</td>`;
        tbody.appendChild(tr);
    }
}

function refreshRequestsList() {
    const ul = document.getElementById('requests-list');
    ul.innerHTML = '';
    // Show pending in dispatcher + in-flight requests (assigned but not served)
    const pending = sim.dispatcher.requestQueue.data.slice().sort((a, b) => {
        if (a.priority !== b.priority) return b.priority - a.priority; return a.timestamp - b.timestamp;
    });
    for (const r of pending) {
        const li = document.createElement('li');
        li.textContent = `R${r.id} [${r.state}] P${r.priority} at N${r.location_node}`;
        ul.appendChild(li);
    }
    // Also show assigned/picked not in PQ
    for (const r of sim.requests) {
        if (r.state === 'ASSIGNED' || r.state === 'PICKED') {
            const li = document.createElement('li');
            li.textContent = `R${r.id} [${r.state}] at N${r.location_node} -> A${r.assigned_ambulance}`;
            ul.appendChild(li);
        }
    }
}

function log(msg) {
    const el = document.getElementById('logs');
    const ts = new Date().toLocaleTimeString();
    el.textContent = `[${ts}] ${msg}\n` + el.textContent;
}

// ----------- Simulation Dynamics -----------
function generateRequest() {
    const nodeId = randInt(0, sim.params.mapSize - 1);
    const priority = randInt(1, 5);
    const req = new EmergencyRequest(sim.reqCounter++, nodeId, priority);
    sim.dispatcher.enqueueRequest(req);
    sim.requests.push(req);
    log(`New Request R${req.id} at N${nodeId} with priority ${priority}`);
}

function moveAmbulances(dtSec) {
    // Simple model: each edge traversal takes time = distance * traffic; we move along path by consuming dtSec
    for (const a of sim.ambulances) {
        const nodePos = sim.graph.nodes[a.current_node];
        if (!a.moving || a.path.length < 2) { a.renderX = nodePos.x; a.renderY = nodePos.y; continue; }
        let remaining = dtSec;
        while (remaining > 0 && a.pathProgress < a.path.length - 1) {
            const from = a.path[a.pathProgress];
            const to = a.path[a.pathProgress + 1];
            const edge = sim.graph.neighbors(from).find(e => e.to === to);
            if (!edge) { a.moving = false; a.renderX = nodePos.x; a.renderY = nodePos.y; break; }
            if (a.segRemaining == null) {
                a.segTotal = edge.distance * edge.traffic;
                a.segRemaining = a.segTotal;
            }
            const consume = Math.min(a.segRemaining, remaining);
            a.segRemaining -= consume;
            remaining -= consume;
            if (a.segRemaining <= 0.0001) {
                // Arrived to next node
                a.current_node = to;
                a.pathProgress += 1;
                a.segRemaining = null;
                a.segTotal = 0;
                if (a.pathProgress >= a.path.length - 1) {
                    a.moving = false;
                    const destPos = sim.graph.nodes[a.current_node];
                    a.renderX = destPos.x; a.renderY = destPos.y;
                    break;
                }
            } else {
                // Within current segment: interpolate position
                const fromPos = sim.graph.nodes[from];
                const toPos = sim.graph.nodes[to];
                const t = 1 - (a.segRemaining / a.segTotal);
                a.renderX = fromPos.x + (toPos.x - fromPos.x) * t;
                a.renderY = fromPos.y + (toPos.y - fromPos.y) * t;
                break;
            }
        }
        if (!a.moving) {
            const pos = sim.graph.nodes[a.current_node];
            a.renderX = pos.x; a.renderY = pos.y;
        }
    }
}

function ambulanceLifecycleTick(dtSec) {
    // When DISPATCHED reaches request node -> switch to TRANSPORTING to nearest hospital; after reach, IDLE
    for (const a of sim.ambulances) {
        if (a.status === AmbulanceStatus.DISPATCHED && !a.moving) {
            // Arrived at patient; now transport to nearest hospital
            if (a.targetRequestId != null) {
                const r = sim.requests.find(x => x.id === a.targetRequestId);
                if (r) { r.state = 'PICKED'; }
            }
            const nearestHospital = Array.from(sim.hospitals).map(h => ({ id: h, eta: sim.graph.etaTime(a.current_node, h).eta }))
                .sort((x, y) => x.eta - y.eta)[0];
            a.path = sim.graph.shortestPath(a.current_node, nearestHospital.id);
            a.pathProgress = 0;
            a.moving = true;
            a.status = AmbulanceStatus.TRANSPORTING;
            a.segRemaining = null;
            a.segTotal = 0;
            log(`Ambulance A${a.id} picked up patient, transporting to Hospital N${nearestHospital.id}`);
        } else if (a.status === AmbulanceStatus.TRANSPORTING && !a.moving) {
            a.status = AmbulanceStatus.IDLE;
            a.total_trips_completed += 1;
            a.available_in = 0;
            if (a.targetRequestId != null) {
                const r = sim.requests.find(x => x.id === a.targetRequestId);
                if (r) { r.state = 'SERVED'; r.served = true; }
                a.targetRequestId = null;
            }
            log(`Ambulance A${a.id} completed transport at N${a.current_node}`);
        }
        if (a.available_in > 0) {
            a.available_in = Math.max(0, a.available_in - dtSec);
        }
    }
}

function dispatcherTick() {
    const assigned = sim.dispatcher.dispatch(sim.ambulances);
    if (assigned) {
        // Could mark request as served when ambulance becomes IDLE; tracked implicitly
    }
}

// ----------- Control Loop -----------
let lastFrame = null;
function frame(ts) {
    if (!sim.running) return;
    if (lastFrame == null) lastFrame = ts;
    const dtSec = Math.min(0.25, (ts - lastFrame) / 1000); // clamp to avoid big jumps
    const scaled = dtSec * (sim.params.speed || 1);
    lastFrame = ts;
    moveAmbulances(scaled);
    ambulanceLifecycleTick(scaled);
    dispatcherTick();
    renderAmbulances();
    renderRequests();
    refreshAmbulanceTable();
    refreshRequestsList();
    requestAnimationFrame(frame);
}

function startSimulation() {
    if (sim.running) return;
    sim.running = true;
    lastFrame = null;
    const intervalMs = sim.params.dispatchIntervalSec * 1000;
    sim.timers.requestGen = setInterval(() => {
        if (!sim.running) return;
        generateRequest();
    }, intervalMs);
    requestAnimationFrame(frame);
}

function stopSimulation() {
    sim.running = false;
    if (sim.timers.requestGen) clearInterval(sim.timers.requestGen);
}

function resetSimulation() {
    stopSimulation();
    sim.reqCounter = 1;
    document.getElementById('logs').textContent = '';
    initializeAll();
}

// ----------- Wiring Controls -----------
function readParamsFromInputs() {
    sim.params.mapSize = Number(document.getElementById('input-map-size').value);
    sim.params.edgeDensity = Number(document.getElementById('input-edge-density').value);
    sim.params.ambulanceCount = Number(document.getElementById('input-ambulances').value);
    sim.params.hospitalCount = Number(document.getElementById('input-hospitals').value);
    sim.params.k = Number(document.getElementById('input-k').value);
    sim.params.alpha = Number(document.getElementById('input-alpha').value);
    sim.params.dispatchIntervalSec = Number(document.getElementById('input-dispatch-interval').value);
    const speedEl = document.getElementById('input-speed');
    if (speedEl) sim.params.speed = Number(speedEl.value);
}

function initializeAll() {
    readParamsFromInputs();
    initGraph();
    initAmbulances();
    initDispatcher();
    mountSvg();
    renderGraph();
    renderAmbulances();
    refreshAmbulanceTable();
    refreshRequestsList();
}

window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('btn-init').addEventListener('click', () => { initializeAll(); log('Initialized.'); });
    document.getElementById('btn-start').addEventListener('click', () => { startSimulation(); log('Started simulation.'); });
    document.getElementById('btn-stop').addEventListener('click', () => { stopSimulation(); log('Stopped simulation.'); });
    document.getElementById('btn-reset').addEventListener('click', () => { resetSimulation(); log('Reset simulation.'); });
    initializeAll();
});


