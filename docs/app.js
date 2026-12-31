(() => {
  const {
    PAGE, FILTERS, leagueGroup, resolveLeagueParam, el, num, money, points, ratio, tone, count, dateOf, dayKey,
    formatKey, booksIn, pressable, redraw, stat, statCard, message, oddsNode, evNode, sortHeader, tableRow,
    tableCard, dayList, fillFilters, showFilters, passes, loadRows, latest, byId, moneyFormat, wholeMoneyFormat,
    dayFormat, dayYearFormat, timeFormat, whenFormat, stampFormat,
  } = window.BetBetter;

  const SETTLED = new Set(["won", "lost", "push", "void"]);
  const ROWS = 12;

  const state = {
    bets: [],
    book: "",
    league: "",
    market: "",
    from: "",
    to: "",
    betStatus: "settled",
    section: "bets",
    view: "league",
    sort: { key: "total", dir: "desc" },
    allRows: false,
    betLimit: PAGE,
    // The profit line, where it was drawn, the point under the pointer, and the stretch being dragged over.
    chart: { points: [], min: 0, max: 0, box: null, marks: null, hover: null, brush: null },
  };

  const els = byId([
    "updated", "message", "content", "book", "league", "from", "to", "clear", "stats", "none", "sections",
    "plot", "chart", "tip", "chart-none", "chart-hint", "all-dates", "lists", "section", "breakdown", "views",
    "table-root", "bets", "bets-tools", "market", "bets-status", "found", "bets-root",
  ]);

  function stakeOf(bet) {
    const matched = num(bet.matched_stake);
    return matched == null ? 0 : matched;
  }

  function profitOf(bet) {
    const profit = num(bet.profit);
    return profit == null ? 0 : profit;
  }

  function isSettled(bet) {
    return SETTLED.has(String(bet.outcome || "").toLowerCase());
  }

  function labelForBet(bet) {
    const selection = String(bet.selection || "").trim();
    const alert = String(bet.bet || "").trim();
    if (selection && !/^[a-z0-9-]+$/i.test(selection)) return selection;
    return alert || selection || "—";
  }

  function formatMonth(key) {
    return formatKey(key, { month: "long", year: "numeric" });
  }

  function summarize(bets) {
    const summary = { count: bets.length, won: 0, lost: 0, push: 0, voided: 0, pending: 0, staked: 0, profit: 0 };
    let evStake = 0;
    let evWeighted = 0;
    for (const bet of bets) {
      const stake = stakeOf(bet);
      summary.staked += stake;
      summary.profit += profitOf(bet);
      const outcome = String(bet.outcome || "").toLowerCase();
      if (outcome === "won") summary.won += 1;
      else if (outcome === "lost") summary.lost += 1;
      else if (outcome === "push") summary.push += 1;
      else if (outcome === "void") summary.voided += 1;
      else summary.pending += 1;
      const ev = num(bet.ev_pct);
      if (ev != null && stake > 0) {
        evStake += stake;
        evWeighted += ev * stake;
      }
    }
    summary.roi = summary.staked ? summary.profit / summary.staked : null;
    summary.avgEv = evStake ? evWeighted / evStake : null;
    return summary;
  }

  function filteredBets() {
    return state.bets.filter((bet) => passes(bet, state));
  }

  // The search box only narrows the list it sits on. The totals, chart and breakdown stay as they are.
  function searched(bets) {
    const query = state.market.trim().toLowerCase();
    if (!query) return bets;
    return bets.filter((bet) => `${bet.market} ${bet.bet} ${bet.selection} ${bet.matchup}`.toLowerCase().includes(query));
  }

  // Every filter goes through here, so the log always starts again from its newest bets.
  function change(values) {
    Object.assign(state, values, { betLimit: PAGE });
    render();
  }

  function clearFilters() {
    change({ book: "", league: "", from: "", to: "" });
  }

  function renderStats(summary) {
    const decisions = summary.won + summary.lost;
    els.stats.replaceChildren(
      statCard(
        "Money",
        stat("Profit", money(summary.profit, true), `${ratio(summary.roi)} ROI`, tone(summary.profit)),
        stat("Wagered", money(summary.staked), count(summary.count, "bet")),
        stat("Avg EV", points(summary.avgEv), "by stake"),
      ),
      statCard(
        "Bets",
        stat(
          "Record",
          `${summary.won.toLocaleString()}–${summary.lost.toLocaleString()}`,
          `${summary.push.toLocaleString()} push · ${summary.voided.toLocaleString()} void`,
        ),
        stat("Hit Rate", decisions ? ratio(summary.won / decisions) : "—", `of ${decisions.toLocaleString()} decided`),
        stat("Open", summary.pending.toLocaleString(), "no result"),
      ),
    );
  }

  /* Profit chart */

  // Drawn as vectors, so it stays sharp at any zoom or screen scaling.
  function svg(tag, attributes, text) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text != null) node.textContent = text;
    return node;
  }

  const ruler = document.createElement("canvas").getContext("2d");

  function textWidth(text) {
    ruler.font = "12px Inter, system-ui, sans-serif";
    return ruler.measureText(text).width;
  }

  function layoutChart(bets) {
    const rows = bets.filter((bet) => num(bet.profit) != null && bet.placed_at);
    rows.sort((a, b) => (a.placed_at < b.placed_at ? -1 : a.placed_at > b.placed_at ? 1 : 0));
    const chart = { points: [], min: 0, max: 0, box: null, marks: null, hover: null, brush: null };
    let running = 0;
    for (const bet of rows) {
      running += bet.profit;
      chart.points.push({ at: bet.placed_at, day: bet.day, profit: running });
      chart.min = Math.min(chart.min, running);
      chart.max = Math.max(chart.max, running);
    }
    state.chart = chart;
    const some = chart.points.length > 0;
    els.plot.hidden = !some;
    els["chart-none"].hidden = some;
    els["all-dates"].hidden = !(state.from || state.to);
    els["chart-hint"].hidden = !some || !els["all-dates"].hidden;
    if (some) {
      const last = chart.points[chart.points.length - 1];
      els.plot.setAttribute(
        "aria-label",
        `Profit from ${formatKey(chart.points[0].day, LONG_DAY)} to ${formatKey(last.day, LONG_DAY)}, ending at ${money(last.profit, true)}.`,
      );
    }
    drawChart();
  }

  const LONG_DAY = { month: "long", day: "numeric", year: "numeric" };

  function niceStep(range, slots) {
    const power = 10 ** Math.floor(Math.log10(range / slots));
    return [1, 2, 2.5, 5, 10].map((size) => size * power).find((step) => step >= range / slots);
  }

  function drawChart() {
    const { chart } = state;
    const line = chart.points;
    const { clientWidth: width, clientHeight: height } = els.plot;
    if (!line.length || !width) return;

    const step = niceStep(chart.max - chart.min || 1, 4);
    const low = Math.floor(chart.min / step) * step;
    const high = Math.max(Math.ceil(chart.max / step) * step, low + step);
    const ticks = [];
    for (let index = Math.round(low / step); index <= Math.round(high / step); index += 1) ticks.push(index * step);
    const label = (value) => money(value, false, Number.isInteger(step) ? wholeMoneyFormat : moneyFormat);
    const left = Math.ceil(Math.max(...ticks.map((value) => textWidth(label(value))))) + 10;
    const box = { left, right: width - 6, top: 8, bottom: height - 26 };
    const xAt = (index) => box.left + (line.length > 1 ? index / (line.length - 1) : 0.5) * (box.right - box.left);
    const yAt = (value) => box.top + ((high - value) / (high - low)) * (box.bottom - box.top);

    const parts = [];
    for (const value of ticks) {
      const y = Math.round(yAt(value)) + 0.5;
      parts.push(
        svg("line", { class: value === 0 ? "grid zero" : "grid", x1: box.left, x2: box.right, y1: y, y2: y }),
        svg("text", { x: box.left - 10, y: y + 4, "text-anchor": "end" }, label(value)),
      );
    }
    parts.push(...dateLabels(line, xAt, box, width));

    // More than one bet to a pixel only thickens the line, so it bends once a pixel. The pointer still reads every bet.
    const every = Math.max(1, line.length / (box.right - box.left));
    const bends = [];
    for (let at = 0; at < line.length - 1; at += every) bends.push(Math.round(at));
    bends.push(line.length - 1);
    const path = bends.map((index) => `${xAt(index).toFixed(2)},${yAt(line[index].profit).toFixed(2)}`).join(" ");
    const color = line[line.length - 1].profit >= 0 ? "pos" : "neg";
    const marks = {
      brush: svg("rect", { class: "brush", y: box.top, height: box.bottom - box.top }),
      rule: svg("line", { class: "rule", y1: box.top, y2: box.bottom }),
      dot: svg("circle", { class: `dot ${color}`, r: 5 }),
    };
    parts.push(marks.brush, marks.rule, svg("polyline", { class: `trend ${color}`, points: path }), marks.dot);
    els.chart.replaceChildren(...parts);
    Object.assign(chart, { box, marks, xAt, yAt });
    markChart();
  }

  // The parts that follow the pointer, so moving it never redraws the line.
  function markChart() {
    const { points: line, marks, xAt, yAt, hover, brush } = state.chart;
    if (!marks) return;
    marks.brush.toggleAttribute("hidden", !brush);
    marks.rule.toggleAttribute("hidden", hover == null);
    if (brush) {
      const [start, end] = [xAt(Math.min(...brush)), xAt(Math.max(...brush))];
      marks.brush.setAttribute("x", start);
      marks.brush.setAttribute("width", Math.max(2, end - start));
    }
    const marked = hover ?? line.length - 1;
    for (const name of ["x1", "x2"]) marks.rule.setAttribute(name, Math.round(xAt(marked)) + 0.5);
    marks.dot.setAttribute("cx", xAt(marked));
    marks.dot.setAttribute("cy", yAt(line[marked].profit));
    renderTip(xAt, yAt, els.plot.clientWidth);
  }

  // The line has one step per bet, so the dates under it sit closer together when there were fewer bets.
  function dateLabels(line, xAt, box, width) {
    const slots = Math.max(2, Math.min(7, Math.floor((box.right - box.left) / 78)));
    const oneDay = line[0].day === line[line.length - 1].day;
    const labels = [];
    let year = "";
    let shown = "";
    let edge = -Infinity;
    for (let slot = 0; slot < slots; slot += 1) {
      const index = Math.round((slot * (line.length - 1)) / (slots - 1));
      const point = line[index];
      const format = oneDay ? timeFormat : point.day.slice(0, 4) === year ? dayFormat : dayYearFormat;
      const date = dateOf(point.at);
      const text = date ? format.format(date) : point.day;
      const size = textWidth(text);
      const x = Math.max(box.left, Math.min(width - size, xAt(index) - size / 2));
      const name = oneDay ? text : point.day;
      if (name === shown || x < edge + 12) continue;
      labels.push(svg("text", { x, y: box.bottom + 20 }, text));
      year = point.day.slice(0, 4);
      shown = name;
      edge = x + size;
    }
    return labels;
  }

  function renderTip(xAt, yAt, width) {
    const { points: line, hover, brush } = state.chart;
    els.tip.hidden = hover == null && !brush;
    if (els.tip.hidden) return;
    let x;
    let y = 0;
    if (brush) {
      const [start, end] = [Math.min(...brush), Math.max(...brush)];
      const days = [line[start].day, line[end].day].map((day) => formatKey(day, { month: "short", day: "numeric" }));
      els.tip.replaceChildren(el("strong", null, days[0] === days[1] ? days[0] : `${days[0]} – ${days[1]}`));
      x = (xAt(start) + xAt(end)) / 2;
    } else {
      const date = dateOf(line[hover].at);
      els.tip.replaceChildren(
        el("strong", null, money(line[hover].profit, true)),
        el("span", "sub", date ? whenFormat.format(date) : line[hover].day),
      );
      x = xAt(hover);
      y = yAt(line[hover].profit) - els.tip.offsetHeight - 14;
      if (y < 0) y = yAt(line[hover].profit) + 14;
    }
    els.tip.style.left = `${Math.max(0, Math.min(width - els.tip.offsetWidth, x - els.tip.offsetWidth / 2))}px`;
    els.tip.style.top = `${y}px`;
  }

  function chartIndex(event) {
    const { points: line, box } = state.chart;
    const x = event.clientX - els.plot.getBoundingClientRect().left;
    const share = (x - box.left) / (box.right - box.left);
    return Math.round(Math.max(0, Math.min(1, share)) * (line.length - 1));
  }

  function hoverChart(index) {
    if (state.chart.hover === index) return;
    state.chart.hover = index;
    markChart();
  }

  function onChartDown(event) {
    if (event.button || !state.chart.box) return;
    const index = chartIndex(event);
    state.chart.brush = [index, index];
    state.chart.hover = null;
    els.plot.setPointerCapture(event.pointerId);
    markChart();
  }

  function onChartMove(event) {
    if (!state.chart.box) return;
    const index = chartIndex(event);
    const { brush } = state.chart;
    if (!brush) return hoverChart(index);
    if (brush[1] === index) return;
    brush[1] = index;
    markChart();
  }

  function onChartUp(event) {
    const { brush, points: line } = state.chart;
    if (!brush) return;
    state.chart.brush = null;
    // A tap reads one point, since a finger can't hover. A click or a drag picks the days.
    if (event.pointerType === "touch" && brush[0] === brush[1]) return hoverChart(brush[0]);
    change({ from: line[Math.min(...brush)].day, to: line[Math.max(...brush)].day });
  }

  function onChartLeave(event) {
    if (event.type === "pointerleave" && (state.chart.brush || event.pointerType === "touch")) return;
    state.chart.brush = null;
    state.chart.hover = null;
    markChart();
  }

  /* Breakdown by league, market or month */

  const VIEWS = {
    league: { name: "League", tab: "Leagues", hash: "#leagues", key: (bet) => bet.league },
    market: { name: "Market", tab: "Markets", hash: "#markets", key: (bet) => bet.market },
    month: { name: "Month", tab: "Months", hash: "#months", key: (bet) => bet.day.slice(0, 7) },
  };

  // Bets and the breakdown share one place under the chart, so neither is buried below the other.
  function renderSection(bets) {
    const breakdown = state.section === "breakdown";
    const option = (section, label) => pressable("", state.section === section, () => showSection(section), label);
    redraw(els.section, [option("bets", "Bets"), option("breakdown", "Breakdown")]);
    els.breakdown.hidden = els.views.hidden = !breakdown;
    els.bets.hidden = els["bets-tools"].hidden = breakdown;
    if (breakdown) renderBreakdown(bets);
    else renderBets(bets);
  }

  function showSection(section) {
    state.section = section;
    renderSection(filteredBets());
    writeUrl();
  }

  function defaultSort(view) {
    return view === "month" ? { key: "label", dir: "asc" } : { key: "total", dir: "desc" };
  }

  function groupRows(bets, books) {
    const groups = new Map();
    for (const bet of bets) {
      const key = VIEWS[state.view].key(bet) || "—";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(bet);
    }
    const rows = [...groups].map(([label, items]) => {
      const names = items.map((bet) => String(bet.tournament || "").trim());
      const sources = [...new Set(names.filter((name) => name && name.toLowerCase() !== label.toLowerCase()))];
      return { label, sources: sources.sort((a, b) => a.localeCompare(b)), ...summarizeByBook(items, books) };
    });
    const { key, dir } = state.sort;
    const sign = dir === "asc" ? 1 : -1;
    const profit = (row) => (row.byBook[key] || row.total).profit;
    rows.sort((a, b) => {
      if (key === "label") return a.label.localeCompare(b.label, undefined, { numeric: true }) * sign;
      return (profit(a) - profit(b)) * sign || a.label.localeCompare(b.label);
    });
    return rows;
  }

  function summarizeByBook(bets, books) {
    const byBook = Object.fromEntries(books.map((book) => [book, summarize(bets.filter((bet) => bet.book === book))]));
    return { total: summarize(bets), byBook };
  }

  function summaryCell(summary) {
    const cell = el("td");
    if (!summary.count) {
      cell.append(el("span", "flat", "—"));
      return cell;
    }
    cell.title = `${money(summary.staked)} wagered on ${count(summary.count, "bet")}`;
    cell.append(
      el("strong", tone(summary.profit), money(summary.profit, true)),
      el("span", "sub", `${ratio(summary.roi)} · ${summary.count.toLocaleString()}`),
    );
    return cell;
  }

  function renderBreakdown(bets) {
    const view = VIEWS[state.view];
    const option = (key) =>
      pressable("", state.view === key, () => showView(key), VIEWS[key].tab);
    redraw(els.views, Object.keys(VIEWS).map(option));

    const books = booksIn(bets);
    // With one book there is nothing to total.
    const columns = books.length > 1 ? ["total", ...books] : books;
    if (state.sort.key !== "label" && !columns.includes(state.sort.key)) state.sort = { key: columns[0], dir: state.sort.dir };
    const rows = groupRows(bets, books);
    const cells = (row) => columns.map((column) => summaryCell(column === "total" ? row.total : row.byBook[column]));

    const heads = [["label", view.name, ""], ...columns.map((column) => [column, column === "total" ? "Total" : column, "ROI · Bets"])];
    const onSort = (sort) => {
      state.sort = sort;
      renderBreakdown(filteredBets());
    };
    const shown = state.allRows || rows.length <= ROWS + 3 ? rows : rows.slice(0, ROWS);
    const body = shown.map((row) => {
      const label = document.createDocumentFragment();
      label.append(state.view === "month" ? formatMonth(row.label) : row.label);
      if (state.view === "league" && row.sources.length) label.append(el("span", "sub", row.sources.join(", ")));
      return tableRow(label, cells(row));
    });
    const parts = [
      tableCard(
        heads.map(([key, name, sub]) => sortHeader(state.sort, key, name, sub, onSort)),
        body,
        tableRow(`All ${view.tab}`, cells(summarizeByBook(bets, books))),
      ),
    ];
    if (shown.length < rows.length || state.allRows) {
      const onClick = () => {
        state.allRows = !state.allRows;
        renderBreakdown(filteredBets());
      };
      const more = el("div", "more");
      const text = state.allRows ? `Show Top ${ROWS}` : `Show All ${rows.length.toLocaleString()} ${view.tab}`;
      if (rows.length > ROWS + 3) more.append(pressable("button", null, onClick, text));
      parts.push(more);
    }
    redraw(els["table-root"], parts);
  }

  /* Bets, newest first, grouped by day */

  const RESULTS = { won: ["W", "Won"], lost: ["L", "Lost"], push: ["P", "Push"], void: ["V", "Void"] };

  function resultNode(bet) {
    const outcome = String(bet.outcome || "").toLowerCase();
    const [letter, word] = RESULTS[outcome] || ["–", "Open"];
    const mark = el("span", `result ${outcome === "void" ? "push" : outcome}`, letter);
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", word);
    mark.title = word;
    const text = el("div");
    text.append(
      isSettled(bet) ? el("strong", tone(num(bet.profit)), money(num(bet.profit), true)) : el("strong", null, "Open"),
      el("span", "sub", `${money(stakeOf(bet))} bet`),
    );
    const box = el("div", "bet");
    box.append(mark, text);
    return box;
  }

  function betNode(bet) {
    const row = el("li", "pick wager");
    const what = el("div", "what");
    const name = el("strong", null, labelForBet(bet));
    name.append(" ", el("span", "market", bet.market || "—"));
    what.append(name, el("span", null, bet.matchup || "—"));

    const where = el("div", "where");
    const raw = String(bet.tournament || "").trim();
    const league = bet.league || "—";
    const time = el("time");
    const date = dateOf(bet.placed_at);
    if (date) {
      time.dateTime = bet.placed_at;
      time.textContent = timeFormat.format(date);
      time.title = stampFormat.format(date);
    }
    const line = el("span", "sub", raw && raw.toLowerCase() !== league.toLowerCase() ? `${raw}, ${league}` : league);
    if (date) line.append(" · ", time);
    where.append(el("strong", null, bet.book || "—"), line);

    row.append(what, where, resultNode(bet), oddsNode(bet, true), evNode(num(bet.ev_pct)));
    return row;
  }

  function searchBets(query) {
    Object.assign(state, { market: query, betLimit: PAGE });
    renderBets(filteredBets());
    writeUrl();
  }

  function renderBets(every) {
    const bets = searched(every);
    const searching = Boolean(state.market.trim());
    if (els.market.value !== state.market) els.market.value = state.market;
    els.market.closest(".field").classList.toggle("on", searching);
    els.found.hidden = !searching || !bets.length;
    if (!els.found.hidden) {
      const found = summarize(bets);
      els.found.replaceChildren(
        `${count(found.count, "bet")} found · `,
        el("strong", tone(found.profit), money(found.profit, true)),
        ` on ${money(found.staked)} · ${ratio(found.roi)} ROI`,
      );
    }
    const open = state.betStatus === "open";
    const settled = bets.filter(isSettled);
    const listed = open ? bets.filter((bet) => !isSettled(bet)) : settled;
    const option = (status, label, size) =>
      pressable("", state.betStatus === status, () => {
        Object.assign(state, { betStatus: status, betLimit: PAGE });
        renderBets(filteredBets());
      }, label, el("span", "n", size.toLocaleString()));
    redraw(els["bets-status"], [
      option("settled", "Settled", settled.length),
      option("open", "Open", bets.length - settled.length),
    ]);
    if (searching && !bets.length) {
      const clear = pressable("button", null, () => searchBets(""), "Clear Search");
      els["bets-root"].replaceChildren(message("No Bets Found", `Nothing here matches “${state.market.trim()}”.`, clear));
      return;
    }
    if (!listed.length) {
      els["bets-root"].replaceChildren(
        open
          ? message("No Open Bets", "Every bet that matches your filters has a result.")
          : message("No Settled Bets", "Nothing that matches your filters has a result yet."),
      );
      return;
    }
    listed.sort((a, b) => (a.placed_at < b.placed_at ? 1 : a.placed_at > b.placed_at ? -1 : 0));
    const onMore = () => {
      state.betLimit += PAGE;
      renderBets(filteredBets());
    };
    redraw(els["bets-root"], dayList(listed, state.betLimit, betNode, onMore));
  }

  function render() {
    const bets = filteredBets();
    showFilters(els, state);
    renderStats(summarize(bets));
    els.none.hidden = bets.length > 0;
    els.sections.hidden = !bets.length;
    if (bets.length) {
      layoutChart(bets);
      renderSection(bets);
    } else {
      els.none.replaceChildren(
        message("No Bets Match", "Try fewer filters.", pressable("button", null, clearFilters, "Clear Filters")),
      );
    }
    writeUrl();
  }

  // The address ends in the breakdown that is showing, or in nothing while the bets are.
  function sectionFromHash() {
    const view = Object.keys(VIEWS).find((name) => VIEWS[name].hash === location.hash);
    return { section: view ? "breakdown" : "bets", view: view || state.view };
  }

  function showView(view) {
    Object.assign(state, { view, sort: defaultSort(view), allRows: false });
    renderBreakdown(filteredBets());
    writeUrl();
  }

  function readUrl() {
    const params = new URLSearchParams(location.search);
    for (const key of ["book", "market", "from", "to"]) state[key] = params.get(key) || "";
    state.league = resolveLeagueParam(state.bets, params.get("league") || "");
    Object.assign(state, sectionFromHash());
    state.sort = defaultSort(state.view);
  }

  function writeUrl() {
    const params = new URLSearchParams();
    for (const key of ["book", "league", "market", "from", "to"]) {
      if (state[key]) params.set(key, state[key]);
    }
    const query = params.toString();
    const next = `${location.pathname}${query ? `?${query}` : ""}${state.section === "breakdown" ? VIEWS[state.view].hash : ""}`;
    if (`${location.pathname}${location.search}${location.hash}` !== next) history.replaceState(null, "", next);
  }

  function toDashboardBet(row) {
    const bet = {
      placed_at: row.placed_at,
      day: dayKey(row.placed_at),
      book: row.book || "",
      tournament: row.tournament,
      matchup: row.matchup,
      market: row.market,
      bet: row.bet,
      selection: row.selection,
      ev_pct: row.ev_pct,
      odds: row.display_odds == null ? row.discord_odds : row.display_odds,
      discord_odds: row.discord_odds,
      matched_stake: row.matched_stake,
      outcome: row.outcome,
      profit: row.profit,
    };
    bet.league = leagueGroup(bet);
    return bet;
  }

  async function init() {
    try {
      const select = "placed_at,book,tournament,matchup,market,bet,selection,ev_pct,display_odds,discord_odds,matched_stake,outcome,profit";
      state.bets = await loadRows("dashboard_bets", select, toDashboardBet);
    } catch (error) {
      els.message.replaceChildren(...message("Couldn't Load Bets", "Supabase didn't send them. Refresh the page to try again.").childNodes);
      return;
    }
    if (!state.bets.length) {
      els.message.replaceChildren(...message("No Bets Yet", "They show up here once the bot places one.").childNodes);
      return;
    }
    els.updated.textContent = latest(state.bets, "placed_at", "Latest bet");
    const scrollToBets = location.hash === "#bets";
    readUrl();
    fillFilters(els, state.bets);
    els.message.hidden = true;
    els.content.hidden = false;
    render();
    if (scrollToBets) els.lists.scrollIntoView();
  }

  els.market.addEventListener("input", () => searchBets(els.market.value));
  for (const key of FILTERS) els[key].addEventListener("change", () => change({ [key]: els[key].value }));
  els.clear.addEventListener("click", clearFilters);
  els["all-dates"].addEventListener("click", () => change({ from: "", to: "" }));
  window.addEventListener("hashchange", () => {
    const toBets = location.hash === "#bets";
    const { section, view } = sectionFromHash();
    if (view !== state.view) Object.assign(state, { view, sort: defaultSort(view), allRows: false });
    showSection(section);
    if (toBets) els.lists.scrollIntoView();
  });
  els.plot.addEventListener("pointerdown", onChartDown);
  els.plot.addEventListener("pointermove", onChartMove);
  els.plot.addEventListener("pointerup", onChartUp);
  els.plot.addEventListener("pointercancel", onChartLeave);
  els.plot.addEventListener("pointerleave", onChartLeave);
  window.addEventListener("resize", drawChart);
  document.fonts?.ready.then(drawChart);

  init();
})();
