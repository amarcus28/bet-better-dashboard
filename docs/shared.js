// What Results and Missed Bets have in common: how bets are read, named, grouped by league and shown.
window.BetBetter = (() => {
  const BOOK_ORDER = ["ProphetX", "Kalshi", "Novig", "Polymarket"];
  const PAGE = 60;
  const SUPABASE_URL = "https://pygnirbppsekiwzwtdvj.supabase.co";
  const SUPABASE_KEY = "sb_publishable_uYrKVr0Ex6Ttva21StRkDA_wthWhuzs";
  const FETCH_PAGE = 1000;
  // American prices: +100 and -100 are the same even-money point, and the
  // scale runs outward from there. Nothing valid sits between -99 and 99.
  const ODDS_GAP = 0.05;
  const ODDS_GAP_LABEL = `${(ODDS_GAP * 100).toFixed(ODDS_GAP * 100 % 1 ? 1 : 0)}%`;

  // League grouping. US leagues stay as themselves. International rows are
  // usually a country or a cup name, and the same competition is not labeled
  // the same way on every book. A specific market or club token wins; otherwise
  // a country label falls back to the sport it has meant in this feed.
  const STANDALONE_CODES = {
    nba: "NBA",
    ncaab: "NCAAB",
    wnba: "WNBA",
    nfl: "NFL",
    ncaaf: "NCAAF",
    mlb: "MLB",
    nhl: "NHL",
    ufc: "UFC",
    kbo: "KBO",
    cbb: "NCAAB",
    cfb: "NCAAF",
  };
  const STANDALONE_ALIASES = {
    "national basketball association": "NBA",
    "ncaa basketball": "NCAAB",
    "ncaa mens basketball": "NCAAB",
    "college basketball": "NCAAB",
    "national football league": "NFL",
    "ncaa football": "NCAAF",
    "college football": "NCAAF",
    "major league baseball": "MLB",
    "kbo league": "KBO",
  };
  const SPORT_GROUP = {
    basketball: "International Basketball",
    soccer: "International Soccer",
    baseball: "International Baseball",
    tennis: "Tennis",
  };
  const SOCCER_MARKETS = [
    "asian handicap",
    "both teams to score",
    "btts",
    "correct score",
    "draw no bet",
    "double chance",
    "total goals",
    "total corners",
    "anytime scorer",
    "anytime goalscorer",
    "goal scorer",
    "clean sheet",
    "3 way",
  ];
  const BASEBALL_MARKETS = ["run line", "total runs", "player hits", "player strikeouts", "player home runs"];
  const TENNIS_MARKETS = ["total games", "game spread", "total sets", "set spread"];
  const BASKETBALL_MARKETS = [
    "point spread",
    "total points",
    "player points",
    "player rebounds",
    "player assists",
    "player threes",
    "player steals",
    "player blocks",
    "three pointers",
    "player pra",
  ];
  // Longer phrases first so "basketball champions league" is not read as soccer.
  const COMPETITION_PHRASES = [
    ["basketball champions league", "basketball"],
    ["champions league", "soccer"],
    ["europa league", "soccer"],
    ["conference league", "soccer"],
    ["premier league", "soccer"],
    ["la liga", "soccer"],
    ["bundesliga", "soccer"],
    ["ligue 1", "soccer"],
    ["liga mx", "soccer"],
    ["primeira liga", "soccer"],
    ["eredivisie", "soccer"],
    ["saudi pro league", "soccer"],
    ["scottish premiership", "soccer"],
    ["copa libertadores", "soccer"],
    ["copa america", "soccer"],
    ["world cup", "soccer"],
    ["fa cup", "soccer"],
    ["super lig", "soccer"],
    ["euro league", "basketball"],
    ["euro cup", "basketball"],
    ["b league", "basketball"],
    ["lega basket", "basketball"],
  ];
  const COMPETITION_TOKENS = {
    euroleague: "basketball",
    eurocup: "basketball",
    concacaf: "soccer",
    conmebol: "soccer",
    uefa: "soccer",
    fifa: "soccer",
    efl: "soccer",
    epl: "soccer",
    mls: "soccer",
    lnbp: "basketball",
    nbb: "basketball",
    acb: "basketball",
    kbl: "basketball",
    cba: "basketball",
    nbl: "basketball",
    bsl: "basketball",
    fiba: "basketball",
    atp: "tennis",
    wta: "tennis",
    itf: "tennis",
  };
  const BASKETBALL_PHRASES = ["basquete", "basketbol", "basketball", "basket", "lnbp", "baskonia", "unifacisa"];
  const BASKETBALL_TOKENS = ["bc", "bk", "bsb"];
  const SOCCER_TOKENS = ["fc", "cf", "afc", "cd", "calcio"];
  // Bare country labels in this feed. Spain is omitted on purpose: the same
  // label is used for ACB basketball and Spanish soccer. A market or club
  // token on the bet still overrides the default, which is how Brazil soccer
  // stays out of the basketball group.
  const COUNTRY_DEFAULT = [
    ["saudi arabia", "soccer"],
    ["australia", "basketball"],
    ["brazil", "basketball"],
    ["china", "basketball"],
    ["england", "soccer"],
    ["germany", "basketball"],
    ["greece", "basketball"],
    ["japan", "basketball"],
    ["korea", "basketball"],
    ["lithuania", "basketball"],
    ["mexico", "basketball"],
    ["saudi", "soccer"],
    ["scotland", "soccer"],
    ["turkey", "basketball"],
  ];

  function norm(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function hasToken(text, token) {
    return new RegExp(`(?:^|[^a-z0-9])${token}(?:$|[^a-z0-9])`).test(text);
  }

  function standaloneLeague(tournament) {
    const name = norm(tournament);
    if (!name) return null;
    if (STANDALONE_CODES[name]) return STANDALONE_CODES[name];
    if (STANDALONE_ALIASES[name]) return STANDALONE_ALIASES[name];
    for (const [code, label] of Object.entries(STANDALONE_CODES)) {
      if (name.startsWith(`${code} `)) return label;
    }
    return null;
  }

  function phraseSport(text) {
    for (const [phrase, sport] of COMPETITION_PHRASES) {
      if (text.includes(phrase)) return sport;
    }
    return null;
  }

  function competitionSport(text) {
    if (!text) return null;
    const fromPhrase = phraseSport(text);
    if (fromPhrase) return fromPhrase;
    for (const [token, sport] of Object.entries(COMPETITION_TOKENS)) {
      if (hasToken(text, token)) return sport;
    }
    return null;
  }

  function tokenSport(matchup) {
    if (BASKETBALL_PHRASES.some((phrase) => matchup.includes(phrase))) return "basketball";
    if (BASKETBALL_TOKENS.some((token) => hasToken(matchup, token))) return "basketball";
    if (SOCCER_TOKENS.some((token) => hasToken(matchup, token))) return "soccer";
    return null;
  }

  function countryDefault(tournament) {
    for (const [name, sport] of COUNTRY_DEFAULT) {
      if (hasToken(tournament, name)) return sport;
    }
    return null;
  }

  function marketSport(market) {
    if (SOCCER_MARKETS.some((phrase) => market.includes(phrase))) return "soccer";
    if (TENNIS_MARKETS.some((phrase) => market.includes(phrase))) return "tennis";
    if (BASEBALL_MARKETS.some((phrase) => market.includes(phrase))) return "baseball";
    if (BASKETBALL_MARKETS.some((phrase) => market.includes(phrase))) return "basketball";
    return null;
  }

  function detectSport(bet) {
    const tournament = norm(bet.tournament);
    const matchup = norm(bet.matchup);
    const market = norm(bet.market);
    return (
      marketSport(market) ||
      competitionSport(tournament) ||
      tokenSport(matchup) ||
      phraseSport(matchup) ||
      countryDefault(tournament)
    );
  }

  function leagueGroup(bet) {
    const standalone = standaloneLeague(bet.tournament);
    if (standalone) return standalone;
    const sport = detectSport(bet);
    if (sport && SPORT_GROUP[sport]) return SPORT_GROUP[sport];
    const raw = String(bet.tournament || "").trim();
    return raw || "—";
  }

  function resolveLeagueParam(bets, requested) {
    if (!requested) return "";
    if (bets.some((bet) => bet.league === requested)) return requested;
    const groups = new Set(
      bets.filter((bet) => (bet.tournament || "") === requested).map((bet) => bet.league),
    );
    if (groups.size === 1) return [...groups][0];
    return "";
  }

  /* Text and numbers */

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function num(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  }

  const moneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const wholeMoneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

  function money(value, signed, format = moneyFormat) {
    if (value == null || Number.isNaN(value)) return "—";
    const text = format.format(Math.abs(value));
    if (!/[1-9]/.test(text)) return text;
    if (value < 0) return `−${text}`;
    return signed ? `+${text}` : text;
  }

  function points(value) {
    if (value == null || Number.isNaN(value)) return "—";
    const text = Math.abs(value).toFixed(1);
    return `${value < 0 && Number(text) ? "−" : ""}${text}%`;
  }

  function ratio(value) {
    return value == null ? "—" : points(value * 100);
  }

  function tone(value) {
    if (value == null || Math.abs(value) < 0.005) return "flat";
    return value > 0 ? "pos" : "neg";
  }

  function count(value, name) {
    return `${value.toLocaleString()} ${name}${value === 1 ? "" : "s"}`;
  }

  function formatOdds(value) {
    if (value == null || value === "") return "—";
    const text = String(value).trim();
    if (!text) return "—";
    const numeric = Number(text);
    if (Number.isFinite(numeric) && numeric > 0 && !text.startsWith("+")) return `+${text}`;
    return text.replace(/^-/, "−");
  }

  function payoutPerUnit(value) {
    const odds = Number(String(value ?? "").trim());
    if (!Number.isFinite(odds) || (odds > -100 && odds < 100)) return null;
    if (odds >= 100) return odds / 100;
    return 100 / Math.abs(odds);
  }

  function oddsDiffer(display, discord) {
    const betPayout = payoutPerUnit(display);
    const discordPayout = payoutPerUnit(discord);
    if (betPayout == null || discordPayout == null || betPayout === 0) return false;
    return Math.abs(betPayout - discordPayout) / betPayout > ODDS_GAP;
  }

  // Days and times are Eastern everywhere on the page: the filters, the chart, the months and the log.
  const eastern = (options) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", ...options });
  const dayKeyFormat = eastern({ year: "numeric", month: "2-digit", day: "2-digit" });
  const dayFormat = eastern({ month: "short", day: "numeric" });
  const dayYearFormat = eastern({ month: "short", day: "numeric", year: "numeric" });
  const timeFormat = eastern({ hour: "numeric", minute: "2-digit" });
  const whenFormat = eastern({ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const stampFormat = eastern({ dateStyle: "medium", timeStyle: "long" });

  function dateOf(iso) {
    const text = String(iso || "");
    const date = /T\d{2}:\d{2}/.test(text) ? new Date(text) : null;
    return date && !Number.isNaN(date.getTime()) ? date : null;
  }

  function dayKey(iso) {
    const date = dateOf(iso);
    if (!date) return String(iso || "").slice(0, 10);
    const parts = Object.fromEntries(dayKeyFormat.formatToParts(date).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  // A day or month key has no time in it, so it is read and shown in UTC and never shifts.
  function formatKey(key, options) {
    const date = new Date(`${key.length === 7 ? `${key}-01` : key}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return key || "No Date";
    return date.toLocaleDateString("en-US", { timeZone: "UTC", ...options });
  }

  function formatDay(key) {
    const year = key.slice(0, 4) === String(new Date().getFullYear()) ? undefined : "numeric";
    return formatKey(key, { weekday: "long", month: "short", day: "numeric", year });
  }

  function booksIn(bets) {
    const present = new Set(bets.map((bet) => bet.book).filter(Boolean));
    const ordered = BOOK_ORDER.filter((book) => present.has(book));
    const extras = [...present].filter((book) => !BOOK_ORDER.includes(book)).sort();
    return ordered.concat(extras);
  }

  /* Pieces of the page */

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

  function stat(name, value, sub, valueClass) {
    const box = el("div");
    box.append(el("span", "name", name), el("strong", valueClass, value), el("span", "sub", sub));
    return box;
  }

  function statCard(label, ...stats) {
    const card = el("div", "card");
    const trio = el("div", "trio");
    trio.append(...stats);
    card.append(el("h2", "label", label), trio);
    return card;
  }

  function message(title, text, button) {
    const card = el("div", "card message");
    card.append(el("h2", null, title), el("p", null, text));
    if (button) card.append(button);
    return card;
  }

  // The price at the book, with the alert's under it. Results marks the two when they pay far apart.
  function oddsNode(bet, mark) {
    const box = el("div", "odds");
    const price = formatOdds(bet.odds);
    box.append(el("strong", price === "—" ? "flat" : "", price));
    const discord = formatOdds(bet.discord_odds);
    if (discord === "—") return box;
    const sub = el("span", "sub");
    if (mark && oddsDiffer(bet.odds, bet.discord_odds)) {
      const text = `Pays more than ${ODDS_GAP_LABEL} apart from the odds in the alert`;
      const icon = el("span", "warn");
      icon.setAttribute("role", "img");
      icon.setAttribute("aria-label", text);
      icon.title = text;
      icon.innerHTML =
        "<svg viewBox='0 0 16 16' width='12' height='12' aria-hidden='true'><path fill='currentColor' d='M8 1.4 15.2 14.6H.8L8 1.4z'/><path fill='#fff' d='M7.25 6.1h1.5v4.2h-1.5zm0 5.1h1.5v1.5h-1.5z'/></svg>";
      sub.append(icon);
    }
    sub.append(`Discord ${discord}`);
    box.append(sub);
    return box;
  }

  // The deeper the gold, the bigger the edge.
  function evNode(value) {
    const node = el("div", `ev ${value >= 15 ? "high" : value >= 8 ? "mid" : ""}`);
    node.title = "EV";
    node.append(el("span", "sr", "EV "), points(value));
    return node;
  }

  function sortHeader(sort, key, name, sub, onSort) {
    const th = el("th");
    const on = sort.key === key;
    if (on) th.setAttribute("aria-sort", sort.dir === "asc" ? "ascending" : "descending");
    const arrow = el("span", "arrow", on ? (sort.dir === "asc" ? "↑" : "↓") : "");
    arrow.setAttribute("aria-hidden", "true");
    const first = key === "label" ? "asc" : "desc";
    const next = { key, dir: on ? (sort.dir === "asc" ? "desc" : "asc") : first };
    th.append(pressable("", null, () => onSort(next), name, arrow), el("span", "sub", sub));
    return th;
  }

  function tableRow(label, cells) {
    const tr = el("tr");
    const th = el("th");
    th.scope = "row";
    th.append(label);
    tr.append(th, ...cells);
    return tr;
  }

  function tableCard(heads, rows, total) {
    const table = el("table", "matrix");
    const head = el("thead");
    head.append(el("tr"));
    head.firstChild.append(...heads);
    const body = el("tbody");
    body.append(...rows);
    table.append(head, body);
    if (total) {
      const foot = el("tfoot");
      foot.append(total);
      table.append(foot);
    }
    const card = el("div", "card scroll");
    card.append(table);
    return card;
  }

  // Rows already in order, under a heading for each day. The heading counts the whole day, even where the list is cut.
  function dayList(rows, limit, nodeOf, onMore) {
    const days = new Map();
    for (const row of rows) days.set(row.day, (days.get(row.day) || 0) + 1);
    const parts = [];
    let day = null;
    let list;
    for (const row of rows.slice(0, limit)) {
      if (row.day !== day) {
        day = row.day;
        const section = el("section", "day");
        const head = el("div", "day-head");
        head.append(el("h3", null, formatDay(day)), el("span", null, count(days.get(day), "bet")));
        list = el("ul", "card");
        section.append(head, list);
        parts.push(section);
      }
      list.append(nodeOf(row));
    }
    if (limit < rows.length) {
      const more = el("div", "more");
      more.append(pressable("button", null, onMore, `Show More (${limit.toLocaleString()} of ${rows.length.toLocaleString()})`));
      parts.push(more);
    }
    return parts;
  }

  /* The filters over both pages: book, league and dates */

  const FILTERS = ["book", "league", "from", "to"];

  function fillFilters(els, rows) {
    const leagues = [...new Set(rows.map((row) => row.league).filter((league) => league && league !== "—"))];
    leagues.sort((a, b) => a.localeCompare(b));
    els.book.replaceChildren(new Option("All Books", ""), ...booksIn(rows).map((book) => new Option(book, book)));
    els.league.replaceChildren(new Option("All Leagues", ""), ...leagues.map((league) => new Option(league, league)));
    const days = rows.map((row) => row.day).filter(Boolean).sort();
    for (const input of [els.from, els.to]) {
      input.min = days[0] || "";
      input.max = days[days.length - 1] || "";
    }
  }

  function showFilters(els, state) {
    for (const key of FILTERS) {
      if (els[key].value !== state[key]) els[key].value = state[key];
      els[key].closest(".field").classList.toggle("on", Boolean(state[key]));
    }
    els.clear.hidden = !FILTERS.some((key) => state[key]);
  }

  function passes(row, state) {
    if (state.book && row.book !== state.book) return false;
    if (state.league && row.league !== state.league) return false;
    if (state.from && row.day && row.day < state.from) return false;
    if (state.to && row.day && row.day > state.to) return false;
    return true;
  }

  async function loadRows(view, select, toRow) {
    const rows = [];
    for (let offset = 0; ; offset += FETCH_PAGE) {
      const response = await fetch(`${SUPABASE_URL}/rest/v1/${view}?select=${select}&order=id.asc`, {
        cache: "no-store",
        headers: {
          apikey: SUPABASE_KEY,
          Authorization: `Bearer ${SUPABASE_KEY}`,
          Range: `${offset}-${offset + FETCH_PAGE - 1}`,
        },
      });
      if (!response.ok) throw new Error(String(response.status));
      const page = await response.json();
      for (const row of page) rows.push(toRow(row));
      if (page.length < FETCH_PAGE) return rows;
    }
  }

  // "Latest bet Dec 31, 9:47 AM ET", in the top bar.
  function latest(rows, key, label) {
    const date = dateOf(rows.reduce((max, row) => (row[key] > max ? row[key] : max), ""));
    return date ? `${label} ${whenFormat.format(date)} ET` : "";
  }

  function byId(ids) {
    return Object.fromEntries(ids.map((id) => [id, document.querySelector(`#${id}`)]));
  }

  return {
    PAGE, FILTERS, leagueGroup, resolveLeagueParam, el, num, money, points, ratio, tone, count, payoutPerUnit,
    dateOf, dayKey, formatKey, booksIn, pressable, redraw, stat, statCard, message, oddsNode, evNode,
    sortHeader, tableRow, tableCard, dayList, fillFilters, showFilters, passes, loadRows, latest, byId,
    moneyFormat, wholeMoneyFormat, dayFormat, dayYearFormat, timeFormat, whenFormat, stampFormat,
  };
})();
