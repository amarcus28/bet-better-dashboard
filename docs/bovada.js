(() => {
  const PAGE = 60;
  const FETCH_PAGE = 1000;
  const SUPABASE_URL = "https://pygnirbppsekiwzwtdvj.supabase.co";
  const SUPABASE_KEY = "sb_publishable_uYrKVr0Ex6Ttva21StRkDA_wthWhuzs";
  const SELECT = "run_date,sport,parlay_bet,bovada_odds,fair_odds,ev_pct,stake,outcome,profit,closing_fair_odds,clv_pct,synced_at";
  const SETTLED = new Set(["won", "lost", "push", "void"]);
  const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  const state = { picks: [], sport: "", placed: false, limit: PAGE };

  const els = {
    snapshot: document.querySelector("#snapshot"),
    banner: document.querySelector("#banner"),
    filters: document.querySelector("#filters"),
    sports: document.querySelector("#sports"),
    placed: document.querySelector("#placed"),
    kpis: document.querySelector("#kpis"),
    sportPanel: document.querySelector("#sport-panel"),
    sportRoot: document.querySelector("#sport-root"),
    log: document.querySelector("#log"),
    logMeta: document.querySelector("#log-meta"),
    logRoot: document.querySelector("#log-root"),
  };

  const moneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const stampFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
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

  function money(value) {
    return value == null ? "—" : moneyFormat.format(value);
  }

  function percent(value) {
    return value == null ? "—" : `${value.toFixed(1)}%`;
  }

  function odds(value) {
    if (value == null) return "—";
    return value > 0 ? `+${value}` : String(value);
  }

  function tone(value) {
    if (value == null || Math.abs(value) < 0.005) return "flat";
    return value > 0 ? "pos" : "neg";
  }

  function count(value, noun) {
    return `${value.toLocaleString()} ${noun}${value === 1 ? "" : "s"}`;
  }

  // run_date is a calendar day with no time, so it is never shifted to a time zone.
  function formatDay(iso) {
    const match = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return "—";
    return `${Number(match[3])} ${MONTHS_SHORT[Number(match[2]) - 1]} ${match[1]}`;
  }

  function formatStamp(iso) {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const parts = stampFormat.formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value || "";
    return `${get("day")} ${get("month")} ${get("hour")}:${get("minute")} ${get("timeZoneName")}`;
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

  function filteredPicks() {
    return state.picks.filter((pick) => (!state.sport || pick.sport === state.sport) && (!state.placed || pick.placed));
  }

  function kpi(label, value, sub, valueClass) {
    const card = el("article", "kpi");
    card.append(el("span", null, label));
    card.append(el("strong", valueClass || "", value));
    if (sub) card.append(el("em", null, sub));
    return card;
  }

  function renderKpis(summary) {
    const settled = summary.settled > 0;
    els.kpis.replaceChildren(
      kpi("Picks", summary.picks.toLocaleString(), `${count(summary.bets, "bet")} placed`),
      kpi("Avg EV", percent(summary.ev), "when logged"),
      kpi(
        "Avg CLV",
        percent(summary.clv),
        summary.clvCount
          ? `${percent((summary.clvPositive / summary.clvCount) * 100)} positive · ${count(summary.clvCount, "pick")}`
          : "no later price yet",
      ),
      kpi("Staked", money(summary.staked), `${summary.open.toLocaleString()} open`),
      kpi("Record", `${summary.won}–${summary.lost}`, `${summary.push} push`),
      kpi(
        "Profit",
        settled ? money(summary.profit) : "—",
        settled ? `${percent(summary.roi)} ROI · ${money(summary.expected)} expected` : "nothing settled",
        settled ? tone(summary.profit) : "flat",
      ),
    );
  }

  function renderSportPills() {
    const sports = [...new Set(state.picks.map((pick) => pick.sport))].sort((a, b) => a.localeCompare(b));
    const pills = ["", ...sports].map((sport) => {
      const button = el("button", null, sport || "All sports");
      button.type = "button";
      button.setAttribute("aria-pressed", state.sport === sport ? "true" : "false");
      button.addEventListener("click", () => {
        state.sport = state.sport === sport ? "" : sport;
        state.limit = PAGE;
        render();
      });
      return button;
    });
    els.sports.replaceChildren(...pills);
  }

  function tableOf(className, columns) {
    const table = el("table", className);
    const head = el("thead");
    const tr = el("tr");
    for (const [name, isNumber] of columns) tr.append(el("th", isNumber ? "num" : "", name));
    head.append(tr);
    const body = el("tbody");
    table.append(head, body);
    const wrap = el("div", "table-wrap");
    wrap.append(table);
    return { wrap, body };
  }

  function renderSports(picks) {
    const groups = new Map();
    for (const pick of picks) {
      if (!groups.has(pick.sport)) groups.set(pick.sport, []);
      groups.get(pick.sport).push(pick);
    }
    const rows = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
    if (!rows.length) {
      els.sportRoot.replaceChildren(el("p", "muted", "No picks match these filters."));
      return;
    }
    const { wrap, body } = tableOf("", [
      ["Sport"], ["Picks", true], ["Avg EV", true], ["Avg CLV", true], ["Bets", true],
      ["Staked", true], ["Record", true], ["Profit", true], ["ROI", true],
    ]);
    for (const [sport, items] of rows) {
      const summary = summarize(items);
      const settled = summary.settled > 0;
      const tr = el("tr");
      tr.append(el("td", null, sport));
      tr.append(el("td", "num", summary.picks.toLocaleString()));
      tr.append(el("td", "num", percent(summary.ev)));
      tr.append(el("td", "num", percent(summary.clv)));
      tr.append(el("td", "num", summary.bets.toLocaleString()));
      tr.append(el("td", "num", summary.bets ? money(summary.staked) : "—"));
      tr.append(el("td", "num", settled ? `${summary.won}–${summary.lost}` : "—"));
      tr.append(el("td", `num ${settled ? tone(summary.profit) : "flat"}`, settled ? money(summary.profit) : "—"));
      tr.append(el("td", "num", percent(summary.roi)));
      body.append(tr);
    }
    els.sportRoot.replaceChildren(wrap);
  }

  function renderLog(picks) {
    els.logMeta.textContent = count(picks.length, "pick");
    if (!picks.length) {
      els.logRoot.replaceChildren(el("p", "muted", "No picks match these filters."));
      return;
    }
    const shown = picks.slice(0, state.limit);
    const { wrap, body } = tableOf("bets", [
      ["Date"], ["Sport"], ["Boost"], ["Odds", true], ["Fair", true], ["EV", true], ["CLV", true],
      ["Stake", true], ["Result"], ["Profit", true],
    ]);
    for (const pick of shown) {
      const profit = pick.settled ? pick.profit : null;
      const tr = el("tr");
      tr.append(el("td", "day", formatDay(pick.day)));
      tr.append(el("td", null, pick.sport));
      tr.append(el("td", "boost", pick.boost));
      tr.append(el("td", "num", odds(pick.odds)));
      tr.append(el("td", "num", odds(pick.fair)));
      tr.append(el("td", "num", percent(pick.ev)));
      tr.append(el("td", "num", percent(pick.clv)));
      tr.append(el("td", "num", pick.placed ? money(pick.stake) : "—"));
      const result = el("td");
      if (pick.placed) result.append(el("span", `tag ${tone(profit)}`, pick.outcome || "open"));
      else result.textContent = "—";
      tr.append(result);
      tr.append(el("td", `num ${tone(profit)}`, money(profit)));
      body.append(tr);
    }
    const parts = [wrap];
    if (shown.length < picks.length) {
      const more = el("button", "more", `Show more (${shown.length.toLocaleString()} of ${picks.length.toLocaleString()})`);
      more.type = "button";
      more.addEventListener("click", () => {
        state.limit += PAGE;
        render();
      });
      parts.push(more);
    }
    els.logRoot.replaceChildren(...parts);
  }

  function readUrl() {
    const params = new URLSearchParams(location.search);
    const sport = params.get("sport") || "";
    state.sport = state.picks.some((pick) => pick.sport === sport) ? sport : "";
    state.placed = params.get("placed") === "1";
    els.placed.checked = state.placed;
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
    const picks = filteredPicks();
    renderSportPills();
    renderKpis(summarize(picks));
    renderSports(picks);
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

  els.placed.addEventListener("change", () => {
    state.placed = els.placed.checked;
    state.limit = PAGE;
    render();
  });

  async function init() {
    try {
      state.picks = await loadPicks();
    } catch (error) {
      els.banner.hidden = false;
      els.banner.textContent = "Could not load Bovada picks from Supabase.";
      els.snapshot.textContent = "Picks unavailable";
      return;
    }
    if (!state.picks.length) {
      els.snapshot.textContent = "No picks yet";
      return;
    }
    const synced = formatStamp(state.picks.reduce((max, pick) => (pick.synced > max ? pick.synced : max), ""));
    els.snapshot.textContent = [
      count(state.picks.length, "pick"),
      `latest ${formatDay(state.picks[0].day)}`,
      synced && `updated ${synced}`,
    ].filter(Boolean).join(" · ");
    for (const section of [els.filters, els.kpis, els.sportPanel, els.log]) section.hidden = false;
    readUrl();
    render();
  }

  init();
})();
