(() => {
  const PAGE = 30;
  const FETCH_PAGE = 1000;
  const SUPABASE_URL = "https://pygnirbppsekiwzwtdvj.supabase.co";
  const SUPABASE_KEY = "sb_publishable_uYrKVr0Ex6Ttva21StRkDA_wthWhuzs";
  const HEADERS = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
  const SELECT = "pick_key,run_date,sport,parlay_bet,bovada_odds,fair_odds,ev_pct,stake,outcome,profit,closing_fair_odds,clv_pct,synced_at";
  const SETTLED = new Set(["won", "lost", "push", "void"]);
  // Supabase refuses a stake or result on an older pick, or a bigger stake.
  const EDIT_DAYS = 7;
  const MAX_STAKE = 1000;
  const STALE_MS = 5 * 60 * 1000;
  const state = { picks: [], sport: "", all: false, limit: PAGE, bankroll: readBankroll(), bankrollOpen: false, loaded: 0 };
  // What a bet cell says under it, and an amount that hasn't saved, by pick.
  const notes = new Map();
  let drawing = false;
  let saving = Promise.resolve();
  const els = Object.fromEntries(
    ["updated", "message", "content", "today-root", "bankroll-today", "bankroll-foot", "scope", "sports", "stats", "log-title", "log-root", "sport-root"].map((id) => [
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

  // Kept in this browser only. Anyone can open this page, so the bankroll is never sent or published.
  function readBankroll() {
    try {
      return Number(localStorage.getItem("bovada-bankroll")) || 0;
    } catch {
      return 0;
    }
  }

  function saveBankroll(value) {
    state.bankroll = value;
    try {
      localStorage.setItem("bovada-bankroll", String(value));
    } catch {
      // Storage is blocked: it still works until the page closes.
    }
  }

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

  // Today in New York, as YYYY-MM-DD, moved by a number of days.
  function dayFromToday(offset) {
    const today = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" })}T00:00:00Z`);
    today.setUTCDate(today.getUTCDate() + offset);
    return today.toISOString().slice(0, 10);
  }

  // run_date is a calendar day with no time, so it is read and shown in UTC and never shifts.
  function formatDay(iso) {
    if (iso === dayFromToday(0)) return "Today";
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
      key: row.pick_key,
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

  // A quarter of the Kelly stake, the same as the bot's: the edge over the profit per dollar, times the bankroll.
  function suggestedStake(pick) {
    if (!state.bankroll || !pick.odds || !(pick.ev > 0)) return null;
    const perDollar = pick.odds > 0 ? pick.odds / 100 : -100 / pick.odds;
    return Math.round((state.bankroll * pick.ev) / 4 / perDollar) / 100;
  }

  function average(values) {
    if (!values.length) return null;
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }

  function summarize(picks) {
    const summary = { picks: picks.length, bets: 0, staked: 0, open: 0, won: 0, lost: 0, push: 0, profit: 0, settledStake: 0 };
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
    }
    summary.ev = average(picks.map((pick) => pick.ev).filter((value) => value != null));
    summary.clv = average(picks.map((pick) => pick.clv).filter((value) => value != null));
    summary.settled = summary.won + summary.lost + summary.push;
    summary.roi = summary.settledStake ? (summary.profit / summary.settledStake) * 100 : null;
    return summary;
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
    const option = (label, all) =>
      pressable("", state.all === all, () => {
        state.all = all;
        state.limit = PAGE;
        render();
      }, label);
    redraw(els.scope, [option("Bets Placed", false), option("All Picks", true)]);
  }

  // Set once and then out of the way: it asks beside today's picks, and after that it sits at the bottom.
  function renderBankroll() {
    const [root, other] = state.bankroll ? [els["bankroll-foot"], els["bankroll-today"]] : [els["bankroll-today"], els["bankroll-foot"]];
    other.replaceChildren();
    const toggle = (open) => () => {
      state.bankrollOpen = open;
      renderBankroll();
    };
    if (!state.bankrollOpen) {
      const text = state.bankroll ? `Bankroll ${money(state.bankroll).replace(".00", "")}` : "Set Bankroll for Suggested Bets";
      root.replaceChildren(pressable("link", null, toggle(true), text));
      return;
    }
    const form = el("form", "bankroll");
    const label = el("label", "amount", "$");
    const input = el("input");
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.placeholder = "Bankroll";
    input.setAttribute("aria-label", "Bankroll, kept on this device");
    input.value = state.bankroll || "";
    label.append(input);
    form.append(label, el("button", "button primary", "Save"));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      saveBankroll(Math.max(0, Number(input.value.replace(/[$,\s]/g, "")) || 0));
      state.bankrollOpen = false;
      render();
    });
    root.replaceChildren(form);
    input.select();
  }

  function renderSportPills(picks) {
    const size = (sport) => picks.filter((pick) => pick.sport === sport).length;
    const sports = [...new Set(picks.map((pick) => pick.sport))];
    if (state.sport && !sports.includes(state.sport)) sports.push(state.sport);
    sports.sort((a, b) => size(b) - size(a) || a.localeCompare(b));
    const pill = (sport, label, n) =>
      pressable("pill", state.sport === sport, () => pickSport(sport), label, el("span", "n", n.toLocaleString()));
    redraw(els.sports, [pill("", "All Sports", picks.length), ...sports.map((sport) => pill(sport, sport, size(sport)))]);
  }

  function stat(name, value, valueClass, ...subs) {
    const box = el("div");
    box.append(el("span", "name", name), el("strong", valueClass, value), ...subs.map((sub) => el("span", "sub", sub)));
    return box;
  }

  function statCard(...stats) {
    const card = el("div", "card trio");
    card.append(...stats);
    return card;
  }

  // Only the bets placed, so the averages describe the same bets as the count beside them.
  function renderStats(bets) {
    const summary = summarize(bets);
    const settled = summary.settled > 0;
    const some = (n, word) => (n ? [`${n.toLocaleString()} ${word}`] : []);
    els.stats.replaceChildren(
      statCard(
        stat("Bets", summary.bets.toLocaleString(), "", ...some(summary.open, "open")),
        stat("Avg EV", percent(summary.ev)),
        stat("Avg CLV", percent(summary.clv)),
      ),
      statCard(
        stat(
          "Profit",
          settled ? money(summary.profit, true) : "—",
          settled ? tone(summary.profit) : "flat",
          ...(settled ? [`${percent(summary.roi)} ROI`] : []),
        ),
        stat("Record", settled ? `${summary.won}–${summary.lost}` : "—", "", ...some(summary.push, "push")),
        stat("Staked", money(summary.staked)),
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

  const RESULTS = { won: "Won", lost: "Lost", push: "Push", void: "Void" };

  // Saves only what changed, so a page left open can't undo a grade it hasn't seen. One at a time, so the last
  // reload always has every save.
  function save(pick, change, draft) {
    saving = saving.then(async () => {
      try {
        const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/save_bovada_bet`, {
          method: "POST",
          headers: { ...HEADERS, "Content-Type": "application/json" },
          body: JSON.stringify({ p_pick_key: pick.key, ...change }),
        });
        if (!response.ok) throw new Error(String(response.status));
        state.picks = await loadPicks();
        if (change.p_stake === 0) notes.delete(pick.key);
        else notes.set(pick.key, { text: "Saved" });
      } catch {
        notes.set(pick.key, { text: "Didn't save. Try again.", bad: true, draft });
      }
      render();
    });
  }

  // Works like a sheet cell: type an amount and leave it to save, or clear it to remove the bet.
  function betCell(pick, place) {
    const box = el("div", "bet");
    const label = el("label", "amount", "$");
    const input = el("input");
    const note = el("span", "sub");
    const say = (text, bad) => {
      note.textContent = text;
      note.className = bad ? "sub neg" : "sub";
    };
    const current = notes.get(pick.key);
    const stake = suggestedStake(pick);
    const saved = pick.placed ? pick.stake.toFixed(2) : "";
    input.id = `bet-${place}-${pick.key}`;
    input.inputMode = "decimal";
    input.autocomplete = "off";
    input.setAttribute("aria-label", `Bet on ${pick.boost}`);
    input.value = current?.draft ?? saved;
    say(current?.text ?? (!pick.placed && stake ? `Suggested ${money(stake)}` : ""), current?.bad);
    note.setAttribute("role", "status");

    input.addEventListener("focus", () => input.select());
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") input.value = saved;
      if (event.key === "Enter" || event.key === "Escape") input.blur();
    });
    input.addEventListener("blur", () => {
      if (drawing) return;
      const amount = Math.round(Number(input.value.replace(/[$,\s]/g, "")) * 100) / 100;
      if (!(amount >= 0 && amount <= MAX_STAKE)) {
        notes.set(pick.key, { text: `Enter up to ${money(MAX_STAKE).replace(".00", "")}`, bad: true, draft: input.value });
        say(notes.get(pick.key).text, true);
        return;
      }
      if (amount === (pick.placed ? pick.stake : 0)) {
        if (notes.get(pick.key)?.bad) {
          notes.delete(pick.key);
          say("");
        }
        input.value = saved;
        return;
      }
      say("Saving…");
      save(pick, { p_stake: amount }, input.value);
    });
    label.append(input);
    box.append(label, note);
    return box;
  }

  function resultCell(pick, place) {
    const select = el("select", `result ${pick.outcome}`);
    select.id = `result-${place}-${pick.key}`;
    select.setAttribute("aria-label", `Result of ${pick.boost}`);
    for (const [value, word] of [["", "Open"], ["won", "Won"], ["lost", "Lost"], ["push", "Push"]]) {
      select.append(new Option(word, value, false, pick.outcome === value));
    }
    select.addEventListener("change", () => save(pick, { p_outcome: select.value }));
    return select;
  }

  // A label over each number on a phone; on a computer the column heads name them.
  function column(name, value, className) {
    const box = el("div", `col ${className || ""}`);
    box.append(el("span", "name", name), value);
    return box;
  }

  function pickNode(pick, place) {
    const row = el("li", "pick");
    const editable = pick.day >= dayFromToday(-EDIT_DAYS);
    const what = el("div", "what");
    what.append(
      el("strong", null, pick.boost),
      el("span", null, pick.clv == null ? pick.sport : `${pick.sport} · CLV ${percent(pick.clv)}`),
    );
    row.append(
      what,
      column("Odds", el("strong", null, odds(pick.odds))),
      column("Fair", el("span", null, odds(pick.fair))),
      column("EV", el("span", `ev ${pick.ev >= 15 ? "high" : pick.ev >= 8 ? "mid" : ""}`, percent(pick.ev))),
      column("Bet", editable ? betCell(pick, place) : el("span", null, pick.placed ? money(pick.stake) : "—"), "wide"),
    );
    if (place === "today") return row;
    const word = pick.placed ? RESULTS[pick.outcome] || "Open" : "—";
    row.append(
      column("Result", editable && pick.placed ? resultCell(pick, place) : el("span", `word ${pick.settled ? pick.outcome : ""}`, word)),
      column("Profit", pick.settled ? el("strong", tone(pick.profit), money(pick.profit, true)) : el("span", null, "—")),
    );
    return row;
  }

  function columnHeads(names) {
    const row = el("li", "pick heads");
    row.setAttribute("aria-hidden", "true");
    row.append(...names.map((name) => el("span", null, name)));
    return row;
  }

  function renderToday(picks) {
    if (!picks.length) {
      els["today-root"].replaceChildren(el("p", "card none", "No picks yet today."));
      return;
    }
    const list = el("ul", "card rows");
    list.append(columnHeads(["Parlay", "Odds", "Fair", "EV", "Bet"]), ...picks.map((pick) => pickNode(pick, "today")));
    els["today-root"].replaceChildren(list);
  }

  function renderLog(picks) {
    els["log-title"].textContent = state.all ? "All Picks" : "Bets";
    if (!picks.length) {
      const none = state.sport ? `No ${state.sport} bets yet.` : "No bets yet.";
      els["log-root"].replaceChildren(el("p", "card none", none));
      return;
    }
    const days = new Map();
    for (const pick of picks) days.set(pick.day, [...(days.get(pick.day) || []), pick]);
    const list = el("ul", "card rows full");
    list.append(columnHeads(["Parlay", "Odds", "Fair", "EV", "Bet", "Result", "Profit"]));
    let shown = 0;
    for (const [day, items] of days) {
      // Whole days only, so a day is never cut in half.
      if (shown >= state.limit) break;
      shown += items.length;
      list.append(el("li", "day", formatDay(day)), ...items.map((pick) => pickNode(pick, "log")));
    }
    const parts = [list];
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
    state.all = params.get("all") === "1";
  }

  function writeUrl() {
    const params = new URLSearchParams();
    if (state.sport) params.set("sport", state.sport);
    if (state.all) params.set("all", "1");
    const query = params.toString();
    const next = `${location.pathname}${query ? `?${query}` : ""}`;
    if (`${location.pathname}${location.search}` !== next) history.replaceState(null, "", next);
  }

  // A save redraws the rows, and the cell being typed in by then keeps its text and place.
  function keepCell(draw) {
    const active = document.activeElement;
    const { id, value, selectionStart, selectionEnd } = active?.id ? active : {};
    drawing = true;
    draw();
    drawing = false;
    const cell = id && active !== document.activeElement && document.getElementById(id);
    if (!cell) return;
    cell.focus({ preventScroll: true });
    if (cell.tagName !== "INPUT") return;
    cell.value = value;
    cell.setSelectionRange(selectionStart, selectionEnd);
  }

  function render() {
    const today = dayFromToday(0);
    const scope = state.picks.filter((pick) => state.all || pick.placed);
    const bySport = (pick) => !state.sport || pick.sport === state.sport;
    keepCell(() => {
      renderToday(state.picks.filter((pick) => pick.day === today));
      renderLog(scope.filter(bySport));
    });
    if (!state.bankrollOpen) renderBankroll();
    renderScope();
    renderSportPills(scope);
    renderStats(state.picks.filter((pick) => pick.placed && bySport(pick)));
    renderSports(state.picks);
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
          headers: { ...HEADERS, Range: `${offset}-${offset + FETCH_PAGE - 1}` },
        },
      );
      if (!response.ok) throw new Error(String(response.status));
      const page = await response.json();
      if (!Array.isArray(page)) throw new Error("unexpected response");
      for (const row of page) rows.push(toPick(row));
      if (page.length < FETCH_PAGE) {
        state.loaded = Date.now();
        return rows;
      }
      offset += FETCH_PAGE;
    }
  }

  function say(title, text) {
    els.message.replaceChildren(el("h2", null, title), el("p", null, text));
  }

  function renderUpdated() {
    els.updated.textContent = formatStamp(state.picks.reduce((max, pick) => (pick.synced > max ? pick.synced : max), ""));
  }

  // Coming back to a page left open shows the bot's newer picks and grades.
  async function refresh() {
    const typing = () => document.activeElement?.matches("input, select");
    if (document.hidden || typing() || Date.now() - state.loaded < STALE_MS) return;
    try {
      const picks = await loadPicks();
      if (typing()) return;
      state.picks = picks;
      renderUpdated();
      render();
    } catch {
      // Keep what's on screen; the next visit tries again.
    }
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
    renderUpdated();
    els.message.hidden = true;
    els.content.hidden = false;
    readUrl();
    render();
    document.addEventListener("visibilitychange", refresh);
  }

  init();
})();
