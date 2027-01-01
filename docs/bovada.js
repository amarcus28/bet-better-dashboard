(() => {
  const PAGE = 60;
  const FETCH_PAGE = 1000;
  const SUPABASE_URL = "https://pygnirbppsekiwzwtdvj.supabase.co";
  const SUPABASE_KEY = "sb_publishable_uYrKVr0Ex6Ttva21StRkDA_wthWhuzs";
  const SELECT = "run_date,sport,parlay_bet,bovada_odds,fair_odds,ev_pct,stake,outcome,profit,closing_fair_odds,clv_pct,synced_at";
  const SETTLED = new Set(["won", "lost", "push", "void"]);
  const state = { picks: [], sport: "", placed: false, limit: PAGE };

  const els = Object.fromEntries(
    ["updated", "scope", "message", "content", "sports", "stats", "log-count", "log-root", "sport-root"].map((id) => [
      id,
      document.getElementById(id),
    ]),
  );

  const moneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const stampFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  function money(value, signed) {
    if (value == null) return "—";
    return `${signed && value >= 0.005 ? "+" : ""}${moneyFormat.format(value).replace("-", "−")}`;
  }

  function percent(value) {
    return value == null ? "—" : `${value.toFixed(1).replace("-", "−")}%`;
  }

  function odds(value) {
    if (value == null) return "—";
    return `${value > 0 ? "+" : "−"}${Math.abs(value)}`;
  }

  function tone(value) {
    if (value == null || Math.abs(value) < 0.005) return "flat";
    return value > 0 ? "pos" : "neg";
  }

  function count(value, noun) {
    return `${value.toLocaleString()} ${noun}${value === 1 ? "" : "s"}`;
  }

  // run_date is a calendar day with no time, so it is read and shown in UTC and never shifts.
  function formatDay(iso) {
    const date = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return "No Date";
    const year = date.getUTCFullYear() === new Date().getFullYear() ? undefined : "numeric";
    return date.toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric", year });
  }

  function formatStamp(iso) {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? "" : `Updated ${stampFormat.format(date)} ET`;
  }

  function toPick(row) {
    const fair = num(row.fair_odds);
    const closing = num(row.closing_fair_odds);
    const stake = num(row.stake);
    const outcome = String(row.outcome || "").toLowerCase();
    return {
      day: row.run_date || "",
      sport: row.sport || "—",
      boost: row.parlay_bet || "—",
      odds: num(row.bovada_odds),
      fair,
      ev: num(row.ev_pct),
      // An unchanged fair price means there was no later look, and CLV would only repeat the EV.
      clv: fair != null && closing != null && fair !== closing ? num(row.clv_pct) : null,
      stake,
      placed: stake != null && stake > 0,
      settled: stake != null && stake > 0 && SETTLED.has(outcome),
      outcome,
      profit: num(row.profit),
      synced: row.synced_at || "",
    };
  }

  function average(values) {
    if (!values.length) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function summarize(picks) {
    const summary = { picks: picks.length, bets: 0, staked: 0, open: 0, won: 0, lost: 0, push: 0, profit: 0, expected: 0, settledStake: 0 };
    for (const pick of picks) {
      if (!pick.placed) continue;
      summary.bets += 1;
      summary.staked += pick.stake;
      if (!pick.settled) {
        summary.open += 1;
        continue;
      }
      if (pick.outcome === "won") summary.won += 1;
      else if (pick.outcome === "lost") summary.lost += 1;
      else summary.push += 1;
      summary.settledStake += pick.stake;
      summary.profit += pick.profit || 0;
      summary.expected += pick.stake * ((pick.ev || 0) / 100);
    }
    const clvs = picks.map((pick) => pick.clv).filter((value) => value != null);
    summary.ev = average(picks.map((pick) => pick.ev).filter((value) => value != null));
    summary.clv = average(clvs);
    summary.clvCount = clvs.length;
    summary.clvPositive = clvs.filter((value) => value > 0).length;
    summary.settled = summary.won + summary.lost + summary.push;
    summary.roi = summary.settledStake ? (summary.profit / summary.settledStake) * 100 : null;
    return summary;
  }

  function inScope() {
    return state.picks.filter((pick) => !state.placed || pick.placed);
  }

  function pickSport(sport) {
    state.sport = state.sport === sport ? "" : sport;
    state.limit = PAGE;
    render();
  }

  function pressable(className, pressed, onClick, ...content) {
    const button = el("button", className);
    button.type = "button";
    if (pressed != null) button.setAttribute("aria-pressed", String(pressed));
    button.append(...content);
    button.addEventListener("click", onClick);
    return button;
  }

  // Redrawing replaces the buttons, so the one just used gets the keyboard focus back.
  function redraw(root, nodes) {
    const index = [...root.querySelectorAll("button")].indexOf(document.activeElement);
    root.replaceChildren(...nodes);
    if (index >= 0) root.querySelectorAll("button")[index]?.focus({ preventScroll: true });
  }

  function renderScope() {
    const option = (label, placed) =>
      pressable("", state.placed === placed, () => {
        state.placed = placed;
        state.limit = PAGE;
        render();
      }, label);
    redraw(els.scope, [option("All Picks", false), option("Bets Placed", true)]);
  }

  function renderSportPills(picks) {
    const sports = [...new Set(state.picks.map((pick) => pick.sport))];
    const size = (sport) => picks.filter((pick) => pick.sport === sport).length;
    const total = (sport) => state.picks.filter((pick) => pick.sport === sport).length;
    sports.sort((a, b) => total(b) - total(a) || a.localeCompare(b));
    const pill = (sport, label, n) =>
      pressable("pill", state.sport === sport, () => pickSport(sport), label, el("span", "n", n.toLocaleString()));
    redraw(els.sports, [pill("", "All Sports", picks.length), ...sports.map((sport) => pill(sport, sport, size(sport)))]);
  }

  function stat(name, value, valueClass, ...subs) {
    const box = el("div");
    box.append(el("span", "name", name), el("strong", valueClass, value), ...subs.map((sub) => el("span", "sub", sub)));
    return box;
  }

  function statCard(label, ...stats) {
    const card = el("div", "card");
    const trio = el("div", "trio");
    trio.append(...stats);
    card.append(el("h2", "label", label), trio);
    return card;
  }

  function renderStats(summary) {
    const settled = summary.settled > 0;
    els.stats.replaceChildren(
      statCard(
        "Picks",
        stat("Total", summary.picks.toLocaleString(), "", `${count(summary.bets, "bet")} placed`),
        stat("Avg EV", percent(summary.ev), "", "when logged"),
        stat(
          "Avg CLV",
          percent(summary.clv),
          "",
          ...(summary.clvCount
            ? [`${percent((summary.clvPositive / summary.clvCount) * 100)} positive`, `of ${count(summary.clvCount, "pick")}`]
            : ["no later price yet"]),
        ),
      ),
      statCard(
        "Bets Placed",
        stat(
          "Profit",
          settled ? money(summary.profit, true) : "—",
          settled ? tone(summary.profit) : "flat",
          ...(settled ? [`${percent(summary.roi)} ROI`, `${money(summary.expected, true)} expected`] : ["nothing settled"]),
        ),
        stat("Record", settled ? `${summary.won}–${summary.lost}` : "—", "", summary.push ? `${summary.push} push` : "won–lost"),
        stat("Staked", money(summary.staked), "", `${summary.open.toLocaleString()} open`),
      ),
    );
  }

  function cell(tag, value, sub, className) {
    const node = el(tag, className);
    node.append(value);
    if (sub) node.append(el("span", "sub", sub));
    return node;
  }

  // Every sport stays listed when one is picked, so it can be compared with the rest.
  function renderSports(picks) {
    const groups = new Map();
    for (const pick of picks) groups.set(pick.sport, [...(groups.get(pick.sport) || []), pick]);
    const rows = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    const table = el("table");
    const head = el("tr");
    // Two numbers to a column, the second one small and named under the first.
    for (const [name, sub] of [["Sport", "Staked"], ["Picks", "Bets"], ["EV", "CLV"], ["Record"], ["Profit", "ROI"]]) {
      head.append(cell("th", name, sub));
    }
    const thead = el("thead");
    thead.append(head);
    const body = el("tbody");
    for (const [sport, items] of rows) {
      const summary = summarize(items);
      const settled = summary.settled > 0;
      const tr = el("tr", state.sport === sport ? "on" : "");
      tr.append(
        cell("td", pressable("", state.sport === sport, () => pickSport(sport), sport), money(summary.staked)),
        cell("td", summary.picks.toLocaleString(), summary.bets.toLocaleString()),
        cell("td", percent(summary.ev), percent(summary.clv)),
        cell("td", settled ? `${summary.won}–${summary.lost}` : "—"),
        cell("td", settled ? money(summary.profit, true) : "—", percent(summary.roi), settled ? tone(summary.profit) : "flat"),
      );
      body.append(tr);
    }
    table.append(thead, body);
    redraw(els["sport-root"], [table]);
  }

  const RESULTS = { won: ["W", "Won"], lost: ["L", "Lost"], push: ["P", "Push"], void: ["V", "Void"] };

  function betNode(pick) {
    const box = el("div", "bet");
    const [letter, word] = (pick.settled && RESULTS[pick.outcome]) || ["", "Open"];
    const mark = el("span", `result ${pick.settled ? (pick.outcome === "void" ? "push" : pick.outcome) : ""}`, letter || "–");
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", word);
    mark.title = word;
    const text = el("div");
    text.append(
      pick.settled ? el("strong", tone(pick.profit), money(pick.profit, true)) : el("strong", null, "Open"),
      el("span", "sub", `${money(pick.stake)} bet`),
    );
    box.append(mark, text);
    return box;
  }

  function pickNode(pick) {
    const row = el("li", "pick");
    const ev = el("div", `ev ${pick.ev >= 15 ? "high" : pick.ev >= 8 ? "mid" : ""}`);
    ev.title = "EV";
    ev.append(el("span", "sr", "EV "), percent(pick.ev));
    const what = el("div", "what");
    what.append(
      el("strong", null, pick.boost),
      el("span", null, pick.clv == null ? pick.sport : `${pick.sport} · CLV ${percent(pick.clv)}`),
    );
    const price = el("div", "odds");
    price.append(el("strong", null, odds(pick.odds)), el("span", "sub", `Fair ${odds(pick.fair)}`));
    row.append(what);
    if (pick.placed) row.append(betNode(pick));
    row.append(price, ev);
    return row;
  }

  function message(title, text, button) {
    const card = el("div", "card message");
    card.append(el("h2", null, title), el("p", null, text));
    if (button) card.append(button);
    return card;
  }

  function renderLog(picks) {
    els["log-count"].textContent = picks.length.toLocaleString();
    if (!picks.length) {
      const clear = pressable("button", null, () => {
        Object.assign(state, { sport: "", placed: false, limit: PAGE });
        render();
      }, "Clear Filters");
      els["log-root"].replaceChildren(message("No Picks Match", "Try another sport, or all picks.", clear));
      return;
    }
    const days = new Map();
    for (const pick of picks) days.set(pick.day, [...(days.get(pick.day) || []), pick]);
    const parts = [];
    let shown = 0;
    for (const [day, items] of days) {
      // Whole days only, so a day's count always matches its list.
      if (shown >= state.limit) break;
      shown += items.length;
      const section = el("section", "day");
      const head = el("div", "day-head");
      head.append(el("h3", null, formatDay(day)), el("span", null, count(items.length, "pick")));
      const list = el("ul", "card");
      list.append(...items.map(pickNode));
      section.append(head, list);
      parts.push(section);
    }
    if (shown < picks.length) {
      const more = el("div", "more");
      more.append(pressable("button", null, () => {
        state.limit = shown + PAGE;
        render();
      }, `Show More (${shown.toLocaleString()} of ${picks.length.toLocaleString()})`));
      parts.push(more);
    }
    els["log-root"].replaceChildren(...parts);
  }

  function readUrl() {
    const params = new URLSearchParams(location.search);
    const sport = params.get("sport") || "";
    state.sport = state.picks.some((pick) => pick.sport === sport) ? sport : "";
    state.placed = params.get("placed") === "1";
  }

  function writeUrl() {
    const params = new URLSearchParams();
    if (state.sport) params.set("sport", state.sport);
    if (state.placed) params.set("placed", "1");
    const query = params.toString();
    const next = `${location.pathname}${query ? `?${query}` : ""}`;
    if (`${location.pathname}${location.search}` !== next) history.replaceState(null, "", next);
  }

  function render() {
    const scope = inScope();
    const picks = scope.filter((pick) => !state.sport || pick.sport === state.sport);
    renderScope();
    renderSportPills(scope);
    renderStats(summarize(picks));
    renderSports(scope);
    renderLog(picks);
    writeUrl();
  }

  async function loadPicks() {
    const rows = [];
    let offset = 0;
    while (true) {
      const response = await fetch(
        `${SUPABASE_URL}/rest/v1/dashboard_bovada_picks?select=${SELECT}&order=run_date.desc,ev_pct.desc.nullslast,pick_key.asc`,
        {
          cache: "no-store",
          headers: {
            apikey: SUPABASE_KEY,
            Authorization: `Bearer ${SUPABASE_KEY}`,
            Range: `${offset}-${offset + FETCH_PAGE - 1}`,
          },
        },
      );
      if (!response.ok) throw new Error(String(response.status));
      const page = await response.json();
      if (!Array.isArray(page)) throw new Error("unexpected response");
      for (const row of page) rows.push(toPick(row));
      if (page.length < FETCH_PAGE) return rows;
      offset += FETCH_PAGE;
    }
  }

  function say(title, text) {
    els.message.replaceChildren(el("h2", null, title), el("p", null, text));
  }

  async function init() {
    try {
      state.picks = await loadPicks();
    } catch (error) {
      say("Couldn't Load Picks", "Supabase didn't send them. Refresh the page to try again.");
      return;
    }
    if (!state.picks.length) {
      say("No Picks Yet", "They show up here after the bot's next run.");
      return;
    }
    els.updated.textContent = formatStamp(state.picks.reduce((max, pick) => (pick.synced > max ? pick.synced : max), ""));
    els.message.hidden = true;
    els.content.hidden = false;
    els.scope.hidden = false;
    readUrl();
    render();
  }

  init();
})();
