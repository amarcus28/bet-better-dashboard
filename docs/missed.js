(() => {
  const {
    PAGE, FILTERS, leagueGroup, resolveLeagueParam, el, num, money, points, ratio, count, payoutPerUnit, dateOf,
    dayKey, formatKey, booksIn, pressable, redraw, stat, statCard, message, oddsNode, evNode, sortHeader,
    tableRow, tableCard, dayList, fillFilters, showFilters, passes, loadRows, latest, byId, wholeMoneyFormat,
    timeFormat, whenFormat, stampFormat,
  } = window.BetBetter;

  // Why a bet wasn't placed: the code the bot saves, its name here, and what it means.
  const MISSED = [
    ["event_not_found", "Event Not Found", "The game isn't on that book, or the bot couldn't match it."],
    ["market_not_found", "Market Not Found", "The game is there, but this market or line isn't."],
    ["selection_not_found", "Selection Not Found", "The market is there, but this side or player isn't."],
    ["unsupported_market", "Unsupported Market", "The bot can't bet this kind of market yet."],
    ["odds_not_better", "Odds Not Better", "The book's price was no better than Discord's."],
    ["no_liquidity", "No Liquidity", "No price, or not enough money behind a good one."],
    ["order_rejected", "Order Rejected", "The bot sent the order and the book refused it."],
    ["order_not_filled", "Order Not Filled", "The book took the order, but nobody matched it."],
    ["order_unknown", "Order Unknown", "The bot sent the order and couldn't tell if it filled."],
    ["trading_blocked", "Trading Blocked", "The book is refusing every bet, over a location check or a lock."],
    ["balance_empty", "Balance Empty", "Not enough money left at the book, so the bot or the book stopped it."],
    ["stake_too_small", "Stake Too Small", "The bet was too small to buy one contract."],
    ["client_error", "Client Error", "The bot's link to the book failed before it could order."],
    ["history_unavailable", "History Unavailable", "The bot couldn't read its open bets, so it placed nothing."],
  ];
  const ON_PURPOSE = [
    ["not_offered", "Not Offered", "The bot's settings say this book doesn't have that league or market."],
    ["other_book_open", "Other Book Open", "Another book already has this exact bet."],
    ["exposure_cap", "Exposure Cap", "The limit across books left nothing to bet."],
    ["repeat_bet", "Repeat Bet", "Already placed, and the new alert didn't add to it."],
  ];
  const REASONS = new Map([...MISSED, ...ON_PURPOSE].map(([code, name, meaning], order) => [code, { name, meaning, order }]));
  const PURPOSEFUL = new Set(ON_PURPOSE.map(([code]) => code));
  const WORSE = "odds_not_better";
  // Refused orders that were really an empty account. ProphetX rarely says so: with too little left, the bot sent
  // orders under its minimum. A newer bot saves these as balance_empty itself.
  const TOO_SMALL = "order quantity is below the minimum";
  const NO_MONEY = { Novig: ["INSUFFICIENT_BALANCE"], ProphetX: [TOO_SMALL, "exceeds account balance"] };
  const DELAYS = [
    ["Before the Alert", -Infinity, 0],
    ["Under 30s", 0, 30],
    ["30s to 2m", 30, 120],
    ["2 to 5m", 120, 300],
    ["5 to 15m", 300, 900],
    ["15 to 60m", 900, 3600],
    ["Over 1h", 3600, Infinity],
  ];
  const BIGGEST = 8;
  const SECTIONS = { reasons: "Reasons", bets: "Bets", odds: "Odds Not Better" };

  const state = {
    rows: [],
    onPurpose: false,
    book: "",
    league: "",
    from: "",
    to: "",
    section: "reasons",
    sort: { key: "total", dir: "desc" },
    // These two only narrow the list of bets.
    reason: "",
    market: "",
    limit: PAGE,
  };

  const els = byId([
    "updated", "message", "content", "scope", "book", "league", "from", "to", "clear", "stats", "none", "lists",
    "section", "reasons", "bets", "bets-tools", "market", "reason", "found", "bets-root", "odds",
  ]);

  function reasonOf(code) {
    const known = REASONS.get(code);
    if (known) return known;
    const name = code.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
    return { name: name || "Unknown", meaning: "The bot saved a reason this page doesn't know.", order: 999 };
  }

  /* Prices and delays */

  // How much likelier the book's price makes the bet than the alert's does. Above zero, the book was worse.
  function priceGap(row) {
    const [alert, book] = [row.discord_odds, row.odds].map(payoutPerUnit);
    return alert == null || book == null ? null : (1 / (1 + book) - 1 / (1 + alert)) * 100;
  }

  function formatGap(gap) {
    if (gap == null) return "—";
    if (Math.abs(gap) < 0.05) return "Same";
    return `${Math.abs(gap).toFixed(1)} pts ${gap > 0 ? "worse" : "better"}`;
  }

  function gapTone(gap) {
    if (gap == null || Math.abs(gap) < 0.05) return "flat";
    return gap > 0 ? "neg" : "pos";
  }

  function formatDelay(seconds) {
    if (seconds == null) return "—";
    const total = Math.round(Math.abs(seconds));
    const [hours, minutes, rest] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60];
    const parts = hours ? [`${hours}h`, minutes && `${minutes}m`] : [minutes && `${minutes}m`, (rest || !minutes) && `${rest}s`];
    return `${seconds < 0 && total ? "−" : ""}${parts.filter(Boolean).join(" ")}`;
  }

  // Half the money sits on each side of it, so one big bet counts for more than one small one.
  function middle(rows, valueOf) {
    const known = rows.filter((row) => valueOf(row) != null).sort((a, b) => valueOf(a) - valueOf(b));
    const staked = known.filter((row) => row.stake > 0);
    const list = staked.length ? staked : known;
    const weight = (row) => (staked.length ? row.stake : 1);
    const half = list.reduce((sum, row) => sum + weight(row), 0) / 2;
    let covered = 0;
    for (const row of list) {
      covered += weight(row);
      if (covered >= half) return valueOf(row);
    }
    return null;
  }

  // The bot saves what went wrong word for word. This tidies up codes and error messages, and leaves the rest alone.
  function explain(row) {
    if (row.reason === WORSE && row.gap != null) {
      return Math.abs(row.gap) < 0.05 ? "Same price as Discord" : `${formatGap(row.gap)} than Discord`;
    }
    if (row.reason === "balance_empty" && row.detail.includes(TOO_SMALL)) return "Too little left for its smallest order";
    // "order_refused:422 INSUFFICIENT_BALANCE Insufficient balance" is just "Insufficient balance".
    let text = row.detail.replace(/^order_refused:/, "").replace(/^\d{3} +(?=\S)/, "").replace(/^[A-Z]+(_[A-Z]+)+ +(?=\S)/, "");
    try {
      const body = JSON.parse(text);
      text = body.message || body.error?.message || text;
    } catch {
      // Plain words, not an error message in code.
    }
    if (/^[a-z]+(_[a-z]+)+$/i.test(text)) text = text.replace(/_/g, " ").toLowerCase();
    text = text.replace(/^[a-z]+(_[a-z]+)+:(?=\S)/, (code) => `${code.slice(0, -1).replace(/_/g, " ")}: `);
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function toMiss(raw) {
    const text = (key) => String(raw[key] || "").trim();
    const [alerted, recorded] = [dateOf(raw.alerted_at), dateOf(raw.recorded_at)];
    const row = {
      id: Number(raw.id) || 0,
      alerted_at: raw.alerted_at,
      recorded_at: raw.recorded_at || "",
      day: dayKey(raw.recorded_at),
      delay: alerted && recorded ? (recorded - alerted) / 1000 : null,
      book: text("book") || "Unknown",
      reason: text("reason").toLowerCase(),
      detail: text("detail"),
      tournament: text("tournament"),
      matchup: text("matchup"),
      played: text("match_date"),
      market: text("market"),
      bet: text("bet"),
      odds: raw.book_odds,
      discord_odds: raw.discord_odds,
      stake: num(raw.recommended_stake) || 0,
      ev: num(raw.ev_pct),
    };
    const noMoney = (NO_MONEY[row.book] || []).some((words) => row.detail.includes(words));
    if (row.reason === "order_rejected" && noMoney) row.reason = "balance_empty";
    row.league = leagueGroup(row);
    row.gap = priceGap(row);
    row.why = explain(row);
    return row;
  }

  function summarize(rows) {
    const summary = { count: rows.length, stake: 0 };
    let staked = 0;
    let weighted = 0;
    for (const row of rows) {
      summary.stake += row.stake;
      if (row.ev == null || !row.stake) continue;
      staked += row.stake;
      weighted += row.ev * row.stake;
    }
    summary.ev = staked ? weighted / staked : null;
    return summary;
  }

  function groupBy(rows, key) {
    const groups = new Map();
    for (const row of rows) {
      if (!groups.has(row[key])) groups.set(row[key], []);
      groups.get(row[key]).push(row);
    }
    return groups;
  }

  /* Filters */

  function inScope(row) {
    return PURPOSEFUL.has(row.reason) === state.onPurpose;
  }

  function filteredRows() {
    return state.rows.filter((row) => inScope(row) && passes(row, state));
  }

  function change(values) {
    Object.assign(state, values, { limit: PAGE });
    render();
  }

  function clearFilters() {
    change({ book: "", league: "", from: "", to: "" });
  }

  function renderScope() {
    const option = (onPurpose, label) =>
      pressable("", state.onPurpose === onPurpose, () => {
        const section = state.section === "odds" ? "reasons" : state.section;
        change({ onPurpose, section, reason: "" });
      }, label);
    redraw(els.scope, [option(false, "Missed"), option(true, "Skipped on Purpose")]);
  }

  /* Totals, in whole dollars */

  function dollars(value) {
    return money(value, false, wholeMoneyFormat);
  }

  function renderStats(rows) {
    const all = summarize(rows);
    const first = formatKey(rows.reduce((min, row) => (row.day < min ? row.day : min), rows[0].day), { month: "short", day: "numeric" });
    const cards = [
      statCard(
        state.onPurpose ? "Skipped on Purpose" : "Missed",
        stat("Bets", all.count.toLocaleString(), `since ${first}`),
        stat("Stake", dollars(all.stake), "recommended"),
        stat("Avg EV", points(all.ev), "by stake"),
      ),
    ];
    if (state.onPurpose) {
      const top = [...groupBy(rows, "reason")].map(([code, items]) => ({ code, ...summarize(items) }));
      top.sort((a, b) => b.stake - a.stake || a.code.localeCompare(b.code));
      cards.push(statCard("Top Reasons", ...top.slice(0, 3).map((item) => stat(reasonOf(item.code).name, dollars(item.stake), count(item.count, "bet")))));
    } else {
      const worse = rows.filter((row) => row.reason === WORSE);
      const { stake } = summarize(worse);
      cards.push(
        statCard(
          SECTIONS.odds,
          stat("Bets", worse.length.toLocaleString(), `of ${rows.length.toLocaleString()} missed`),
          stat("Stake", dollars(stake), all.stake ? `${ratio(stake / all.stake)} of missed` : ""),
          stat("Delay", formatDelay(middle(worse, (row) => row.delay)), "median"),
        ),
      );
    }
    els.stats.replaceChildren(...cards);
  }

  /* Reasons */

  function stakeCell(rows) {
    const cell = el("td");
    if (!rows.length) {
      cell.append(el("span", "flat", "—"));
      return cell;
    }
    cell.append(el("strong", null, money(summarize(rows).stake)), el("span", "sub", count(rows.length, "bet")));
    return cell;
  }

  // With one book there is nothing to total.
  function columnsFor(rows) {
    const books = booksIn(rows);
    return books.length > 1 ? ["total", ...books] : books;
  }

  function stakeCells(rows, columns) {
    return columns.map((column) => stakeCell(column === "total" ? rows : rows.filter((row) => row.book === column)));
  }

  function renderReasons(rows) {
    const columns = columnsFor(rows);
    if (state.sort.key !== "label" && !columns.includes(state.sort.key)) state.sort = { key: columns[0], dir: state.sort.dir };
    const { key, dir } = state.sort;
    const sign = dir === "asc" ? 1 : -1;
    const stakeIn = (items) => summarize(key === "total" ? items : items.filter((row) => row.book === key)).stake;
    const groups = [...groupBy(rows, "reason")].map(([code, items]) => ({
      code,
      items,
      ...reasonOf(code),
      sorted: key === "label" ? 0 : stakeIn(items),
      total: summarize(items).stake,
    }));
    groups.sort((a, b) => {
      if (key === "label") return a.name.localeCompare(b.name) * sign;
      return (a.sorted - b.sorted) * sign || b.total - a.total || a.order - b.order;
    });
    const onSort = (sort) => {
      state.sort = sort;
      renderReasons(filteredRows());
    };
    const body = groups.map(({ code, name, meaning, items }) => {
      const label = document.createDocumentFragment();
      const button = pressable("row-link", null, () => showReason(code), name);
      label.append(button, el("span", "sub meaning", meaning));
      const tr = tableRow(label, stakeCells(items, columns));
      tr.className = "opens";
      tr.addEventListener("click", (event) => event.target === button || showReason(code));
      return tr;
    });
    const head = columns.map((column) => sortHeader(state.sort, column, column === "total" ? "Total" : column, "Stake", onSort));
    const heads = [sortHeader(state.sort, "label", "Reason", "", onSort), ...head];
    redraw(els.reasons, [tableCard(heads, body, tableRow("All Reasons", stakeCells(rows, columns)))]);
  }

  function showReason(code) {
    Object.assign(state, { reason: code, market: "", limit: PAGE });
    showSection("bets");
    if (els.lists.getBoundingClientRect().top < 0) els.lists.scrollIntoView();
  }

  /* Odds not better */

  function plainHeads(names) {
    return names.map(([name, sub]) => {
      const th = el("th", null, name);
      th.append(el("span", "sub", sub));
      return th;
    });
  }

  function part(title, ...nodes) {
    const box = el("section", "part");
    box.append(el("h3", null, title), ...nodes);
    return box;
  }

  function renderOdds(rows) {
    const worse = rows.filter((row) => row.reason === WORSE);
    const columns = columnsFor(worse);
    const cell = (value, className) => {
      const td = el("td");
      td.append(el("strong", className, value));
      return td;
    };
    const line = (label, items) => {
      const gap = middle(items, (row) => row.gap);
      const priced = items.filter((row) => row.odds != null).length;
      return tableRow(label, [
        ...stakeCells(items, ["total"]),
        cell(formatDelay(middle(items, (row) => row.delay))),
        cell(formatGap(gap), gapTone(gap)),
        cell(`${priced.toLocaleString()} of ${items.length.toLocaleString()}`),
      ]);
    };
    const byBook = tableCard(
      plainHeads([["Book", ""], ["Stake", "Bets"], ["Median Delay", "By Stake"], ["Median Price", "Against Discord"], ["Had a Price", "Bets"]]),
      booksIn(worse).map((book) => line(book, worse.filter((row) => row.book === book))),
      columns.length > 1 ? line("All Books", worse) : null,
    );

    const steps = DELAYS.map(([label, from, to]) => [label, worse.filter((row) => row.delay != null && row.delay >= from && row.delay < to)]);
    steps.push(["No Alert Time", worse.filter((row) => row.delay == null)]);
    const byDelay = tableCard(
      plainHeads([["Delay", ""], ...columns.map((column) => [column === "total" ? "Total" : column, "Stake"])]),
      steps.filter(([, items]) => items.length).map(([label, items]) => tableRow(label, stakeCells(items, columns))),
    );

    const biggest = worse.slice().sort((a, b) => b.stake - a.stake || (b.delay || 0) - (a.delay || 0));
    const list = el("ul", "card");
    list.append(...biggest.slice(0, BIGGEST).map((row) => missNode(row, true)));
    const parts = [part("By Book", byBook), part("By Delay", byDelay), part("Biggest Bets", list)];
    if (biggest.length > BIGGEST) {
      const more = el("div", "more");
      more.append(pressable("button", null, () => showReason(WORSE), `Show All ${biggest.length.toLocaleString()} Bets`));
      parts.push(more);
    }
    redraw(els.odds, parts);
  }

  /* Bets, newest first, grouped by day */

  function missNode(row, dated) {
    const node = el("li", "pick missed");
    const what = el("div", "what");
    const name = el("strong", null, row.bet || "—");
    name.append(" ", el("span", "market", row.market || "—"));
    const [month, day, year] = row.played.split("/");
    const played = year ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : "";
    const later = played && played !== row.day ? ` · Plays ${formatKey(played, { month: "short", day: "numeric" })}` : "";
    what.append(name, el("span", null, `${row.matchup || "—"}${later}`));

    const where = el("div", "where");
    const { league, tournament } = row;
    const line = el("span", "sub", tournament && tournament.toLowerCase() !== league.toLowerCase() ? `${tournament}, ${league}` : league);
    const date = dateOf(row.recorded_at);
    if (date) {
      const time = el("time", null, (dated ? whenFormat : timeFormat).format(date));
      time.dateTime = row.recorded_at;
      time.title = stampFormat.format(date);
      line.append(" · ", time);
    }
    where.append(el("strong", null, row.book), line);

    const why = el("div", "why");
    const { name: reason, meaning } = reasonOf(row.reason);
    const detail = el("span", null, row.why);
    detail.title = row.detail;
    why.title = meaning;
    why.append(el("strong", null, reason), detail);

    const stake = el("div", "stake");
    const delay = el("span", "sub", row.delay == null ? "no alert time" : `${formatDelay(row.delay)} delay`);
    const alerted = dateOf(row.alerted_at);
    if (alerted) delay.title = `Alert at ${stampFormat.format(alerted)}`;
    stake.append(el("strong", null, row.stake ? money(row.stake) : "—"), delay);

    const odds = oddsNode(row);
    if (row.gap != null) odds.title = Math.abs(row.gap) < 0.05 ? "Same price as Discord" : `${formatGap(row.gap)} than Discord`;
    node.append(what, where, why, stake, odds, evNode(row.ev));
    return node;
  }

  function listChange(values) {
    Object.assign(state, values, { limit: PAGE });
    renderBets(filteredRows());
    writeUrl();
  }

  function renderBets(rows) {
    const query = state.market.trim().toLowerCase();
    const codes = [...groupBy(rows, "reason").keys()].sort((a, b) => reasonOf(a).name.localeCompare(reasonOf(b).name));
    if (state.reason && !codes.includes(state.reason)) state.reason = "";
    els.reason.replaceChildren(new Option("All Reasons", ""), ...codes.map((code) => new Option(reasonOf(code).name, code)));
    els.reason.value = state.reason;
    if (els.market.value !== state.market) els.market.value = state.market;
    els.reason.closest(".field").classList.toggle("on", Boolean(state.reason));
    els.market.closest(".field").classList.toggle("on", Boolean(query));

    const listed = rows.filter((row) => {
      if (state.reason && row.reason !== state.reason) return false;
      return !query || `${row.tournament} ${row.matchup} ${row.market} ${row.bet} ${row.detail} ${row.why}`.toLowerCase().includes(query);
    });
    els.found.hidden = !(query || state.reason) || !listed.length;
    if (!els.found.hidden) {
      const { stake, ev } = summarize(listed);
      const meaning = state.reason ? `${reasonOf(state.reason).meaning} ` : "";
      els.found.replaceChildren(meaning, el("strong", null, count(listed.length, "bet")), ` · ${money(stake)} recommended · ${points(ev)} avg EV`);
    }
    if (!listed.length) {
      const clear = pressable("button", null, () => listChange({ market: "", reason: "" }), "Clear Search");
      els["bets-root"].replaceChildren(message("No Bets Found", `Nothing here matches “${state.market.trim()}”.`, clear));
      return;
    }
    listed.sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : a.recorded_at > b.recorded_at ? -1 : b.id - a.id));
    const onMore = () => {
      state.limit += PAGE;
      renderBets(filteredRows());
    };
    redraw(els["bets-root"], dayList(listed, state.limit, (row) => missNode(row), onMore));
  }

  /* The page */

  // Reasons, the bets and the odds share one place, so none is buried below the others.
  function renderSection(rows) {
    const some = rows.some((row) => row.reason === WORSE);
    if (state.section === "odds" && !some) state.section = "reasons";
    const names = Object.keys(SECTIONS).filter((name) => name !== "odds" || some);
    redraw(els.section, names.map((name) => pressable("", state.section === name, () => showSection(name), SECTIONS[name])));
    for (const name of Object.keys(SECTIONS)) els[name].hidden = state.section !== name;
    els["bets-tools"].hidden = state.section !== "bets";
    ({ reasons: renderReasons, bets: renderBets, odds: renderOdds })[state.section](rows);
  }

  function showSection(section) {
    state.section = section;
    renderSection(filteredRows());
    writeUrl();
  }

  function render() {
    const rows = filteredRows();
    renderScope();
    showFilters(els, state);
    els.none.hidden = rows.length > 0;
    els.stats.hidden = els.lists.hidden = !rows.length;
    if (rows.length) {
      renderStats(rows);
      renderSection(rows);
    } else {
      els.none.replaceChildren(message("No Bets Match", "Try fewer filters.", pressable("button", null, clearFilters, "Clear Filters")));
    }
    writeUrl();
  }

  function sectionFromHash() {
    return Object.keys(SECTIONS).find((name) => location.hash === `#${name}`);
  }

  function readUrl() {
    const params = new URLSearchParams(location.search);
    for (const key of ["book", "market", "from", "to", "reason"]) state[key] = params.get(key) || "";
    state.league = resolveLeagueParam(state.rows, params.get("league") || "");
    state.onPurpose = params.get("skips") === "intentional";
    state.section = sectionFromHash() || (state.reason || state.market ? "bets" : "reasons");
  }

  function writeUrl() {
    const params = new URLSearchParams();
    for (const key of FILTERS) if (state[key]) params.set(key, state[key]);
    if (state.onPurpose) params.set("skips", "intentional");
    if (state.section === "bets") for (const key of ["reason", "market"]) if (state[key]) params.set(key, state[key]);
    const query = params.toString();
    const next = `${location.pathname}${query ? `?${query}` : ""}${state.section === "reasons" ? "" : `#${state.section}`}`;
    if (`${location.pathname}${location.search}${location.hash}` !== next) history.replaceState(null, "", next);
  }

  async function init() {
    try {
      const select = "id,alerted_at,recorded_at,book,reason,detail,tournament,matchup,match_date,market,bet,discord_odds,book_odds,recommended_stake,ev_pct";
      state.rows = await loadRows("dashboard_missed_bets", select, toMiss);
    } catch (error) {
      els.message.replaceChildren(...message("Couldn't Load Missed Bets", "Supabase didn't send them. Refresh the page to try again.").childNodes);
      return;
    }
    if (!state.rows.length) {
      els.message.replaceChildren(...message("No Missed Bets Yet", "They show up here within about five minutes of the bot missing one.").childNodes);
      return;
    }
    els.updated.textContent = latest(state.rows, "recorded_at", "Latest miss");
    readUrl();
    fillFilters(els, state.rows);
    els.message.hidden = true;
    els.content.hidden = false;
    els.scope.hidden = false;
    render();
  }

  for (const key of FILTERS) els[key].addEventListener("change", () => change({ [key]: els[key].value }));
  els.clear.addEventListener("click", clearFilters);
  els.market.addEventListener("input", () => listChange({ market: els.market.value }));
  els.reason.addEventListener("change", () => listChange({ reason: els.reason.value }));
  window.addEventListener("hashchange", () => showSection(sectionFromHash() || "reasons"));

  init();
})();
