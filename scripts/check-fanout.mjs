// Node 22+. Run only against a service you are authorized to test.
const base = process.env.API_URL?.replace(/\/$/, "");
if (!base || !/^https?:\/\//.test(base)) {
  console.error("Set API_URL to the API origin.");
  process.exit(1);
}
const count = 50;
const rounds = 5;
const clients = [];
const errors = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${label}`);
    await sleep(50);
  }
}

async function latestSequence() {
  let cursor = 0;
  for (;;) {
    const previous = cursor;
    const response = await fetch(`${base}/api/matches/demo/balls?since=${cursor}&limit=1000`);
    if (!response.ok) throw new Error(`History request failed: ${response.status}`);
    const page = await response.json();
    cursor = page.balls.at(-1)?.seq ?? cursor;
    if (page.nextSince === null) return cursor;
    if (page.nextSince !== cursor || cursor <= previous) throw new Error("Invalid history cursor");
  }
}

function connect(index, since) {
  const url = new URL(`${base}/ws`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("matchId", "demo");
  url.searchParams.set("since", String(since));
  const socket = new WebSocket(url);
  const client = { socket, last: since, received: new Map(), expectedClose: false };
  clients[index] = client;
  socket.addEventListener("message", (event) => {
    try {
      const message = JSON.parse(event.data);
      if (message.type !== "ball") return;
      if (!Number.isSafeInteger(message.seq) || message.seq !== client.last + 1) {
        errors.push(`Client ${index}: expected ${client.last + 1}, received ${message.seq}`);
      }
      client.last = message.seq;
      client.received.set(message.seq, { at: Date.now(), createdAt: message.ball?.createdAt });
    } catch {
      errors.push(`Client ${index}: invalid message`);
    }
  });
  socket.addEventListener("error", () => errors.push(`Client ${index}: socket error`));
  socket.addEventListener("close", () => {
    if (!client.expectedClose) errors.push(`Client ${index}: unexpected close`);
  });
  return client;
}

try {
  const initial = await latestSequence();
  for (let i = 0; i < count; i++) connect(i, initial);
  await until(() => clients.every((c) => c.socket.readyState === WebSocket.OPEN), "connections");
  const openedAt = Date.now();
  // Discard replay and the first post-open delivery as warm-up.
  await until(() => clients.every((c) => c.last > initial &&
    [...c.received.values()].some((r) => r.at > openedAt)), "warm-up");
  const first = Math.max(...clients.map((c) => c.last)) + 1;
  await until(() => clients.every((c) => c.last >= first + rounds - 1), "measured deliveries");
  const samples = [];
  const spreads = [];
  for (let seq = first; seq < first + rounds; seq++) {
    const arrivals = clients.map((c) => c.received.get(seq));
    if (arrivals.some((r) => !r)) throw new Error(`Missing sequence ${seq}`);
    const times = arrivals.map((r) => r.at);
    spreads.push(Math.max(...times) - Math.min(...times));
    for (const r of arrivals) {
      const elapsed = r.at - Date.parse(r.createdAt);
      if (Number.isFinite(elapsed)) samples.push(elapsed);
    }
  }
  const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] ?? null;
  const offline = clients.slice(0, 5).map((c) => {
    c.expectedClose = true;
    c.socket.close();
    return c.last;
  });
  await until(() => clients[5].last > Math.max(...offline), "offline delivery");
  offline.forEach((seq, i) => connect(i, seq));
  await until(() => clients.slice(0, 5).every((c) => c.last > offline[clients.indexOf(c)]), "reconnect replay");
  const result = {
    clients: count, measuredSequences: [first, first + rounds - 1], deliveries: count * rounds,
    createdAtToReceiptMs: { p50: percentile(samples, 0.5), p95: percentile(samples, 0.95), max: percentile(samples, 1) },
    arrivalSpreadMs: { p95: percentile(spreads, 0.95), max: percentile(spreads, 1) },
    latencyNote: "createdAt is a database timestamp, not publish time; clocks must be synchronized.",
    reconnectClients: 5, errors,
  };
  console.log(JSON.stringify(result, null, 2));
  if (errors.length || samples.length !== count * rounds || samples.some((n) => n < 0 || n > 1000)) process.exitCode = 1;
} catch (error) {
  console.error(error.message, errors);
  process.exitCode = 1;
} finally {
  for (const c of clients) {
    c.expectedClose = true;
    c.socket.close();
  }
}
