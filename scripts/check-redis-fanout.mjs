// Run against two API replicas sharing PostgreSQL and REDIS_URL.
// API_URL_A=http://127.0.0.1:4101 API_URL_B=http://127.0.0.1:4102 node scripts/check-redis-fanout.mjs
const bases = [process.env.API_URL_A, process.env.API_URL_B];
if (bases.some((url) => !url)) throw new Error("Set API_URL_A and API_URL_B.");
const snapshot = await fetch(`${bases[0]}/api/matches/demo/snapshot`).then((r) => r.json());
const start = snapshot.lastSeq;
if (!Number.isSafeInteger(start)) throw new Error("Invalid snapshot");
const sockets = [];
const arrivals = new Map();
const latencies = [];
const errors = [];
const timeout = setTimeout(() => { errors.push("Timed out"); finish(1); }, 30000);
let complete = 0;
let finished = false;
function finish(code) {
  if (finished) return;
  finished = true;
  clearTimeout(timeout);
  for (const socket of sockets) socket.close();
  const spread = [...arrivals.values()].map((times) => Math.max(...times) - Math.min(...times));
  console.log(JSON.stringify({ clients: 50, replicas: 2, start, complete, arrivalSpreadMs: spread,
    maxCreatedAtToReceiptMs: Math.max(0, ...latencies), reconnectClients: 5, errors }, null, 2));
  process.exitCode = code;
}
async function checkReplay() {
  await Promise.all(Array.from({ length: 5 }, (_, i) => new Promise((resolve, reject) => {
    const url = new URL("/ws", bases[i % 2]);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("matchId", "demo");
    url.searchParams.set("since", String(start + 1));
    const socket = new WebSocket(url);
    sockets.push(socket);
    let expected = start + 2;
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data));
      if (message.type !== "ball") return;
      if (message.seq !== expected++) { reject(new Error(`Replay gap on client ${i}`)); return; }
      if (expected === start + 4) { socket.close(); resolve(); }
    };
    socket.onerror = () => reject(new Error(`Replay socket ${i} failed`));
  })));
}
for (let i = 0; i < 50; i++) {
  const url = new URL("/ws", bases[i % 2]);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", "demo");
  url.searchParams.set("since", String(start));
  const socket = new WebSocket(url);
  sockets.push(socket);
  let cursor = start;
  let count = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(String(data));
    if (message.type !== "ball" || count >= 3) return;
    if (message.seq !== cursor + 1) { errors.push(`Client ${i}: gap at ${message.seq}`); finish(1); return; }
    cursor = message.seq;
    const times = arrivals.get(cursor) ?? [];
    times.push(Date.now());
    latencies.push(Date.now() - Date.parse(message.ball.createdAt));
    arrivals.set(cursor, times);
    if (++count === 3 && ++complete === 50) {
      const bad = [...arrivals.values()].some((v) => v.length !== 50 || Math.max(...v) - Math.min(...v) >= 1000);
      if (bad) errors.push("Missing delivery or arrival spread >= 1 second");
      if (bad) finish(1);
      else void checkReplay().then(() => finish(0), (error) => {
        errors.push(error.message); finish(1);
      });
    }
  };
  socket.onerror = () => { if (!finished) { errors.push(`Client ${i}: socket error`); finish(1); } };
  socket.onclose = () => { if (!finished) { errors.push(`Client ${i}: socket closed early`); finish(1); } };
}
