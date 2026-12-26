async function showScorecards() {
  const container = document.getElementById("cards");
  container.replaceChildren();
  const cache = await caches.open("krikbuzz-offline-v1");
  const keys = (await cache.keys()).filter((key) => new URL(key.url).pathname.startsWith("/offline-data/"));
  if (!keys.length) { container.textContent = "No scorecard has been saved yet. Open the match centre while online first."; return; }
  const element = (tag, text) => { const node = document.createElement(tag); node.textContent = String(text); return node; };
  for (const key of keys) {
    const data = await (await cache.match(key)).json();
    const card = document.createElement("article");
    card.append(element("h2", `${data.homeTeam} vs ${data.awayTeam}`),
      element("p", `${data.score.runs}/${data.score.wickets} · ${data.score.overs} overs · Innings ${data.score.innings}`),
      element("small", `Saved ${new Date(data.savedAt).toLocaleString()}`));
    for (const [label, rows, fields] of [["Batting", data.card?.batting, ["name", "runs", "balls", "fours", "sixes"]],
      ["Bowling", data.card?.bowling, ["name", "legalBalls", "runs", "wickets"]]]) {
      if (!Array.isArray(rows) || !rows.length) continue;
      card.append(element("h3", label));
      const table = document.createElement("table"), head = document.createElement("tr");
      for (const field of fields) head.append(element("th", field === "legalBalls" ? "Legal balls" : field));
      table.append(head);
      for (const row of rows) { const tr = document.createElement("tr"); for (const field of fields) tr.append(element("td", row[field] ?? "—")); table.append(tr); }
      card.append(table);
    }
    container.append(card);
  }
}
showScorecards().catch(() => { document.getElementById("cards").textContent = "Could not read saved scorecards."; });
