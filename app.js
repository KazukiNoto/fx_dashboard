const PAIRS = [
  { label: "USD/JPY", flag: "us", symbol: "FX_IDC:USDJPY" },
  { label: "EUR/JPY", flag: "eu", symbol: "FX_IDC:EURJPY" },
  { label: "GBP/JPY", flag: "gb", symbol: "FX_IDC:GBPJPY" },
  { label: "AUD/JPY", flag: "au", symbol: "FX_IDC:AUDJPY" },
];

const chartEl = document.getElementById("chart");
const navEl = document.getElementById("pairs");
const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

const STORAGE_KEY = "fx-dashboard:pair";

// 表示サイズ。4K テレビのように画素数の多い大画面では、そのままだと文字もチャートの目盛りも
// 小さすぎて離れた位置から読めない。TradingView のチャートは iframe の中にあり、文字の大きさを
// 外から変えられないので、画面全体を小さめに組んでから拡大して、チャートごと大きく見せる
const SCALE_KEY = "fx-dashboard:scale";
const SCALES = [1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const scaleSelect = document.getElementById("scale-select");

// 自動: フルHD(1920×1080)相当の見た目になる倍率。4K なら 200%。
// 普通のパソコンの画面を勝手に拡大しないよう、150% 以上になる大画面だけに効かせる
function autoScale() {
  const fit = Math.min(innerWidth / 1920, innerHeight / 1080);
  return fit >= 1.5 ? Math.min(Math.floor(fit * 4) / 4, 4) : 1;
}

function savedScale() {
  try {
    const saved = Number(localStorage.getItem(SCALE_KEY));
    return SCALES.includes(saved) ? saved : null;
  } catch {
    return null;
  }
}

const percent = (scale) => `${Math.round(scale * 100)}%`;

function applyScale() {
  const auto = autoScale();
  const saved = savedScale();
  // 拡大しすぎてレイアウトが崩れないよう、拡大後の画面が 960×540 相当を下回らない範囲に抑える
  const limit = Math.max(1, Math.min(innerWidth / 960, innerHeight / 540));
  const scale = Math.min(saved ?? auto, limit);
  const root = document.documentElement;
  root.style.setProperty("--ui-scale", scale);
  root.toggleAttribute("data-scaled", scale !== 1);
  scaleSelect.options[0].text = `自動(${percent(auto)})`;
  scaleSelect.value = saved ?? "auto";
}

scaleSelect.add(new Option("", "auto"));
for (const scale of SCALES) scaleSelect.add(new Option(percent(scale), scale));
scaleSelect.addEventListener("change", () => {
  try {
    if (scaleSelect.value === "auto") localStorage.removeItem(SCALE_KEY);
    else localStorage.setItem(SCALE_KEY, scaleSelect.value);
  } catch {}
  applyScale();
});
applyScale();

// レイアウト。1ペア: 選んだ通貨ペアを上下2つの時間足で見る。4ペア: 4つの通貨ペアを同じ時間足で 2×2 に並べる。
// 自動では、4K 級の大画面(表示サイズの自動拡大がかかる画面)だけ 4ペアにする
const LAYOUT_KEY = "fx-dashboard:layout";
const layoutSelect = document.getElementById("layout-select");

function savedLayout() {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    return saved === "single" || saved === "grid" ? saved : "auto";
  } catch {
    return "auto";
  }
}

function currentLayout() {
  const saved = savedLayout();
  if (saved !== "auto") return saved;
  return autoScale() > 1 ? "grid" : "single";
}

function renderLayoutSelect() {
  const auto = autoScale() > 1 ? "4ペア" : "1ペア";
  layoutSelect.options[0].text = `自動(${auto})`;
  layoutSelect.value = savedLayout();
}

layoutSelect.addEventListener("change", () => {
  try {
    if (layoutSelect.value === "auto") localStorage.removeItem(LAYOUT_KEY);
    else localStorage.setItem(LAYOUT_KEY, layoutSelect.value);
  } catch {}
  update();
});
renderLayoutSelect();

function savedLabel() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

// 優先順位: URLハッシュ > 前回の選択 > 既定(USD/JPY)
function currentPair() {
  const hash = decodeURIComponent(location.hash.slice(1));
  return (
    PAIRS.find((p) => p.label === hash) ??
    PAIRS.find((p) => p.label === savedLabel()) ??
    PAIRS[0]
  );
}

// MACD のパラメーター(短期・長期・シグナル)。TradingView の入力名は in_1=短期 / in_2=長期 / in_3=シグナル
const MACD = { fast: 8, slow: 21, signal: 5 };

const INTERVALS = [
  { value: "1", label: "1分足" },
  { value: "2", label: "2分足" },
  { value: "5", label: "5分足" },
  { value: "15", label: "15分足" },
  { value: "30", label: "30分足" },
  { value: "60", label: "1時間足" },
  { value: "240", label: "4時間足" },
  { value: "D", label: "日足" },
];

// 上下ペインの時間足(初期値: 上 1分足 / 下 30分足)。localStorage に保存してリロード後も保持する
const INTERVALS_KEY = "fx-dashboard:intervals";

function loadIntervals() {
  const fallback = ["1", "30"];
  try {
    const saved = JSON.parse(localStorage.getItem(INTERVALS_KEY));
    const valid =
      Array.isArray(saved) &&
      saved.length === 2 &&
      saved.every((v) => INTERVALS.some((i) => i.value === v));
    return valid ? saved : fallback;
  } catch {
    return fallback;
  }
}

const LOAD_TIMEOUT_MS = 15000; // この時間内にチャートが出なければ読み込み失敗とみなす

const paneIntervals = loadIntervals();

// 4ペア表示の時間足(4枚共通。初期値: 2分足)
const GRID_INTERVAL_KEY = "fx-dashboard:grid-interval";

function loadGridInterval() {
  try {
    const saved = localStorage.getItem(GRID_INTERVAL_KEY);
    return INTERVALS.some((i) => i.value === saved) ? saved : "2";
  } catch {
    return "2";
  }
}

let gridInterval = loadGridInterval();

// 読み込み失敗(スクリプトが取れない・一定時間たってもチャートが出ない)のときは、
// 空白のままにせず理由と再読み込みボタンを出す
function watchLoad(container, script, retry) {
  const showError = () => {
    if (container.querySelector(".pane-error")) return;
    const box = document.createElement("div");
    box.className = "pane-error";
    box.setAttribute("role", "alert");
    const text = document.createElement("p");
    text.textContent = navigator.onLine
      ? "チャートを読み込めませんでした"
      : "オフラインのためチャートを表示できません";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "再読み込み";
    button.addEventListener("click", retry);
    box.append(text, button);
    container.append(box);
  };
  script.addEventListener("error", showError);
  setTimeout(() => {
    if (container.isConnected && !container.querySelector("iframe")) showError();
  }, LOAD_TIMEOUT_MS);
}

// slot: 1ペア表示では上下の位置(0 / 1)、4ペア表示では "grid"
function createPane(pair, slot) {
  const grid = slot === "grid";
  const interval = grid ? gridInterval : paneIntervals[slot];
  const container = document.createElement("div");
  container.className = "tradingview-widget-container";
  const widget = document.createElement("div");
  widget.className = "tradingview-widget-container__widget";
  container.append(widget);

  const script = document.createElement("script");
  script.src =
    "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
  script.async = true;
  script.textContent = JSON.stringify({
    autosize: true,
    symbol: pair.symbol,
    interval,
    timezone: "Asia/Tokyo",
    theme: darkQuery.matches ? "dark" : "light",
    style: "8", // 平均足(1: ローソク足)
    locale: "ja",
    allow_symbol_change: false,
    hide_side_toolbar: true,
    hide_top_toolbar: true,
    hide_legend: true,
    hide_volume: true,
    studies: [
      {
        id: "STD;MACD",
        inputs: { in_1: MACD.fast, in_2: MACD.slow, in_3: MACD.signal },
      },
    ],
    support_host: "https://www.tradingview.com",
  });
  container.append(script);

  watchLoad(container, script, () =>
    container.replaceWith(createPane(pair, slot))
  );

  const head = document.createElement("div");
  head.className = "pane-head";
  if (grid) {
    // 4ペア表示では、どの通貨ペアのチャートか分かるよう名前を重ねる
    const label = document.createElement("span");
    label.className = "pane-label";
    const flag = document.createElement("img");
    flag.src = `flags/${pair.flag}.svg`;
    flag.alt = "";
    flag.className = "flag";
    label.append(flag, pair.label);
    head.append(label);
  }

  const select = document.createElement("select");
  select.className = "interval-select";
  select.setAttribute("aria-label", "時間足");
  for (const { value, label } of INTERVALS) {
    select.add(new Option(label, value, false, value === interval));
  }
  select.addEventListener("change", () => {
    if (grid) {
      // 4枚共通なので、全部を作り直す
      gridInterval = select.value;
      try {
        localStorage.setItem(GRID_INTERVAL_KEY, gridInterval);
      } catch {}
      renderGrid();
      return;
    }
    paneIntervals[slot] = select.value;
    try {
      localStorage.setItem(INTERVALS_KEY, JSON.stringify(paneIntervals));
    } catch {}
    container.replaceWith(createPane(pair, slot));
  });
  head.append(select);
  container.append(head);
  return container;
}

// 指定ペアを上下2ペインで表示
function renderChart(pair) {
  chartEl.replaceChildren(createPane(pair, 0), createPane(pair, 1));
}

// 4つの通貨ペアを 2×2 に並べて表示
function renderGrid() {
  chartEl.replaceChildren(...PAIRS.map((pair) => createPane(pair, "grid")));
}

// 通貨ペアの下に並べる小さなチャート(S&P500・日経平均・日米金利)。ペアを切り替えても表示したままにする。
// 国債利回りは、TradingView の埋め込みでは TVC:US10Y・TVC:JP10Y などの日中のデータが使えない
// (「TradingView上でのみ利用可能」と出る)。埋め込みで出せるのは FRED の公表値だけなので、
// 米10年は日次(前営業日まで)、日本は月次の長期金利(OECD)を載せる。FRED は日足以上の時間足しか使えない
const MARKETS = [
  { label: "S&P500", symbol: "FOREXCOM:SPXUSD", interval: "15" },
  { label: "日経平均", symbol: "OANDA:JP225USD", interval: "15" },
  { label: "米10年債利回り", symbol: "FRED:DGS10", interval: "D", note: "日次" },
  { label: "日本 長期金利(10年)", symbol: "FRED:IRLTLT01JPM156N", interval: "M", note: "月次" },
];

const marketsEl = document.getElementById("markets");

function renderMarkets() {
  marketsEl.replaceChildren(
    ...MARKETS.map(({ label, symbol, interval, note }) => {
      const container = document.createElement("div");
      container.className = "tradingview-widget-container market";
      container.setAttribute("aria-label", note ? `${label}(${note})` : label);
      container.title = note ? `${label}(${note}の公表値)` : label;
      const widget = document.createElement("div");
      widget.className = "tradingview-widget-container__widget";
      container.append(widget);
      if (note) {
        // リアルタイムではないことが分かるよう、右上に「日次」「月次」を重ねる
        const badge = document.createElement("span");
        badge.className = "market-note";
        badge.textContent = note;
        container.append(badge);
      }

      const script = document.createElement("script");
      // ミニチャート(数字が大きい)ではなく、グラフが主役の小さなチャートにする
      script.src =
        "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
      script.async = true;
      script.textContent = JSON.stringify({
        autosize: true,
        symbol,
        interval,
        timezone: "Asia/Tokyo",
        theme: darkQuery.matches ? "dark" : "light",
        style: "3", // エリアチャート
        locale: "ja",
        allow_symbol_change: false,
        hide_side_toolbar: true,
        hide_top_toolbar: true,
        hide_volume: true,
        support_host: "https://www.tradingview.com",
      });
      container.append(script);
      watchLoad(container, script, renderMarkets);
      return container;
    })
  );
}

function renderNav(active) {
  navEl.replaceChildren(
    ...PAIRS.map((pair) => {
      const button = document.createElement("button");
      button.type = "button";
      const flag = document.createElement("img");
      flag.src = `flags/${pair.flag}.svg`;
      flag.alt = "";
      flag.className = "flag";
      button.append(flag, pair.label);
      button.title = `${pair.label}(キー ${PAIRS.indexOf(pair) + 1})`;
      button.setAttribute("aria-pressed", String(pair === active));
      button.addEventListener("click", () => {
        location.hash = encodeURIComponent(pair.label);
      });
      return button;
    })
  );
}

// マウスホイールの縦回転でも、ペアのボタン列を横スクロールできるようにする
navEl.addEventListener(
  "wheel",
  (e) => {
    if (e.deltaX !== 0 || navEl.scrollWidth <= navEl.clientWidth) return;
    e.preventDefault();
    navEl.scrollLeft += e.deltaY;
  },
  { passive: false }
);

let shownLayout = null;

function update() {
  const layout = currentLayout();
  const layoutChanged = layout !== shownLayout;
  shownLayout = layout;
  document.documentElement.dataset.layout = layout;
  renderLayoutSelect();
  if (layout === "grid") {
    document.title = "FX Dashboard";
    // 通貨ペアの切り替え(ハッシュの変更)では、4枚とも出したままなので作り直さない
    if (layoutChanged) renderGrid();
    return;
  }
  const pair = currentPair();
  document.title = `${pair.label} | FX Dashboard`;
  try {
    localStorage.setItem(STORAGE_KEY, pair.label);
  } catch {}
  renderNav(pair);
  navEl
    .querySelector('[aria-pressed="true"]')
    ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  renderChart(pair);
}

// 数字キー 1〜4 で通貨ペアを切り替え
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target instanceof HTMLSelectElement) return; // セレクトの文字入力での選択を邪魔しない
  const pair = PAIRS[Number(e.key) - 1];
  if (pair) location.hash = encodeURIComponent(pair.label);
});

window.addEventListener("hashchange", update);
darkQuery.addEventListener("change", () => {
  shownLayout = null; // 4ペア表示もテーマに合わせて作り直す
  update();
});
// 画面の大きさが変わったら、表示サイズと(自動の)レイアウトを決め直す
window.addEventListener("resize", () => {
  applyScale();
  if (currentLayout() !== shownLayout) update();
  else renderLayoutSelect();
});
darkQuery.addEventListener("change", renderMarkets);
update();
renderMarkets();

// 相場時間の時計(日本時間の現在時刻と、東京・ロンドン・NY セッションの開閉)
// 各市場の現地時刻の平日 start〜end 時を「開いている」とみなす近似。現地時刻で判定するので夏時間にも追従する
const SESSIONS = [
  { label: "東京", flag: "jp", tz: "Asia/Tokyo", start: 9, end: 18 },
  { label: "ロンドン", flag: "gb", tz: "Europe/London", start: 8, end: 17 },
  { label: "NY", flag: "us", tz: "America/New_York", start: 8, end: 17 },
];

const sessionsEl = document.getElementById("sessions");
const phaseEl = document.getElementById("session-phase");
// 各国の現地時刻(夏時間にも追従)。東京は日本時間と同じ
const localFormats = Object.fromEntries(
  SESSIONS.map((s) => [
    s.label,
    new Intl.DateTimeFormat("ja-JP", {
      timeZone: s.tz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
  ])
);
// 各セッションを「国旗 + 現地時刻」のチップで常に表示し、オープン中はハイライトする
const sessionBadges = SESSIONS.map((session) => {
  const badge = document.createElement("span");
  badge.className = "session";
  badge.title = `${session.label} ${session.start}:00〜${session.end}:00(現地時間・平日)`;
  const flag = document.createElement("img");
  flag.src = `flags/${session.flag}.svg`;
  flag.alt = "";
  flag.className = "flag";
  const time = document.createElement("time");
  badge.append(flag, time);
  sessionsEl.append(badge);
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: session.tz,
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  });
  return { session, badge, time, format };
});

function isSessionOpen({ session, format }, now) {
  const parts = Object.fromEntries(
    format.formatToParts(now).map((p) => [p.type, p.value])
  );
  const weekday = parts.weekday !== "Sat" && parts.weekday !== "Sun";
  const hour = Number(parts.hour);
  return weekday && hour >= session.start && hour < session.end;
}

// 次にどれかのセッションが開く時刻(15分刻みで探す。開場は毎時0分なので正確)
function nextOpening(now) {
  const STEP = 15 * 60 * 1000;
  const first = Math.ceil(now.getTime() / STEP) * STEP;
  for (let i = 0; i < 7 * 24 * 4; i++) {
    const at = new Date(first + i * STEP);
    const opened = sessionBadges
      .filter((item) => isSessionOpen(item, at))
      .map((item) => item.session.label);
    if (opened.length > 0) return { at, names: opened };
  }
  return null;
}

function formatRemaining(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(minutes / 60);
  const m = String(minutes % 60).padStart(2, "0");
  return `${h}:${m}`;
}

let phaseMinute = null;

// 閉場中の文言
function closedLabel(now) {
  const next = nextOpening(now);
  if (!next) return "クローズ";
  const ms = next.at - now;
  if (ms >= 24 * 60 * 60 * 1000) return "週末(クローズ)";
  return `閑散時間帯(${next.names[0]}オープンまで ${formatRemaining(ms)})`;
}

// 閉場中だけ、次の開場までの文言を出す(オープン中はチップのハイライトで分かる)
function renderPhase(now, openNames) {
  phaseEl.textContent = openNames.length === 0 ? closedLabel(now) : "";
}

function tickClock() {
  const now = new Date();
  const openNames = [];
  for (const item of sessionBadges) {
    const open = isSessionOpen(item, now);
    const text = localFormats[item.session.label].format(now);
    item.time.textContent = text;
    item.time.dateTime = now.toISOString();
    item.badge.dataset.open = String(open);
    item.badge.setAttribute(
      "aria-label",
      `${item.session.label} 現地 ${text} ${open ? "オープン中" : "クローズ"}`
    );
    if (open) openNames.push(item.session.label);
  }
  // 文言は分が変わったときだけ作り直す(次の開場の探索を毎秒しないため)
  const minute = Math.floor(now.getTime() / 60000);
  if (minute !== phaseMinute) {
    phaseMinute = minute;
    renderPhase(now, openNames);
  }
}

tickClock();
setInterval(tickClock, 1000);

// 画面スリープの防止(Screen Wake Lock API)。非対応のブラウザではボタンを出さない
const WAKE_KEY = "fx-dashboard:wake";
const wakeToggle = document.getElementById("wake-toggle");
const wakeState = document.getElementById("wake-state");
let wakeLock = null;

function wakeWanted() {
  try {
    return localStorage.getItem(WAKE_KEY) === "1";
  } catch {
    return false;
  }
}

function setWakeWanted(on) {
  try {
    localStorage.setItem(WAKE_KEY, on ? "1" : "0");
  } catch {}
}

function renderWake() {
  const on = wakeWanted();
  wakeToggle.setAttribute("aria-pressed", String(on));
  wakeState.textContent = on ? "オン" : "オフ";
}

async function acquireWake() {
  if (!wakeWanted() || wakeLock || document.visibilityState !== "visible") return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
    });
  } catch {
    // 省電力モードなどで取得できない場合は、オンのままにせずオフに戻す
    wakeLock = null;
    setWakeWanted(false);
    renderWake();
  }
}

if ("wakeLock" in navigator) {
  wakeToggle.hidden = false;
  wakeToggle.addEventListener("click", () => {
    const on = !wakeWanted();
    setWakeWanted(on);
    renderWake();
    if (on) acquireWake();
    else wakeLock?.release();
  });
  // タブを隠すとロックは自動で解除されるので、戻ってきたときに取り直す
  document.addEventListener("visibilitychange", acquireWake);
  renderWake();
  acquireWake();
}

// 右上のメニュー(バーガーボタン): 開閉と、アプリ更新(Service Worker とキャッシュを消して読み込み直す)
const menuToggle = document.getElementById("menu-toggle");
const menuEl = document.getElementById("menu");
const menuWrap = document.getElementById("menu-wrap");
const refreshButton = document.getElementById("refresh-app");

function setMenuOpen(open) {
  menuEl.hidden = !open;
  menuToggle.setAttribute("aria-expanded", String(open));
}

menuToggle.addEventListener("click", () => setMenuOpen(menuEl.hidden));
document.addEventListener("click", (e) => {
  if (!menuWrap.contains(e.target)) setMenuOpen(false);
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !menuEl.hidden) {
    setMenuOpen(false);
    menuToggle.focus();
  }
});

refreshButton.addEventListener("click", async () => {
  refreshButton.disabled = true;
  refreshButton.querySelector(".menu-label").textContent = "更新中…";
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(regs.map((r) => r.unregister()));
    const keys = (await window.caches?.keys()) ?? [];
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {}
  location.reload();
});

// Discord 埋め込み(WidgetBot)。サーバー ID とチャンネル ID は画面上で入力し、この端末にだけ保存する。
// 事前にサーバーへ WidgetBot の Bot を招待しておく必要がある(https://widgetbot.io)
const DISCORD_KEY = "fx-dashboard:discord";
const discordEl = document.getElementById("discord");
const discordToggle = document.getElementById("discord-toggle");
const discordState = document.getElementById("discord-state");

function discordConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(DISCORD_KEY));
    return c && /^\d+$/.test(c.server) && /^\d+$/.test(c.channel) ? c : null;
  } catch {
    return null;
  }
}

function renderDiscord() {
  discordEl.replaceChildren();
  const config = discordConfig();
  if (config) {
    const frame = document.createElement("iframe");
    frame.src = `https://e.widgetbot.io/channels/${config.server}/${config.channel}`;
    frame.title = "Discord";
    frame.allow = "clipboard-write";
    const reset = document.createElement("button");
    reset.type = "button";
    reset.id = "discord-reset";
    reset.textContent = "接続先を変更";
    reset.addEventListener("click", () => {
      try { localStorage.removeItem(DISCORD_KEY); } catch {}
      renderDiscord();
    });
    discordEl.append(frame, reset);
    return;
  }
  const form = document.createElement("form");
  form.innerHTML =
    '<p>Discord のサーバー ID とチャンネル ID を入力してください(開発者モードで右クリック →「ID をコピー」)。</p>' +
    '<input name="server" inputmode="numeric" placeholder="サーバー ID" required pattern="\\d+">' +
    '<input name="channel" inputmode="numeric" placeholder="チャンネル ID" required pattern="\\d+">' +
    '<button type="submit">表示</button>';
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = new FormData(form);
    try {
      localStorage.setItem(
        DISCORD_KEY,
        JSON.stringify({ server: data.get("server").trim(), channel: data.get("channel").trim() })
      );
    } catch {}
    renderDiscord();
  });
  discordEl.append(form);
}

function setDiscord(on) {
  discordEl.hidden = !on;
  discordToggle.setAttribute("aria-pressed", String(on));
  discordState.textContent = on ? "オン" : "オフ";
  if (on) renderDiscord();
  else discordEl.replaceChildren();
  document.documentElement.toggleAttribute("data-discord", on);
  try { localStorage.setItem(DISCORD_KEY + ":on", on ? "1" : "0"); } catch {}
}

discordToggle.addEventListener("click", () => setDiscord(discordEl.hidden));
try {
  if (localStorage.getItem(DISCORD_KEY + ":on") === "1") setDiscord(true);
} catch {}

// 右側の「経済指標・テクニカル判定」パネル(TradingView 公式の埋め込みウィジェット)。
// 上: 表示中の通貨ペアの買い・売り判定メーター(4ペア表示では USD/JPY)。下: 米国・日本の経済指標カレンダー。
// 開いている間だけ読み込む。保存した設定がなければ、広い画面では開き、狭い画面(スマホ)では閉じておく
const INSIGHTS_KEY = "fx-dashboard:insights";
const insightsEl = document.getElementById("insights");
const insightsToggle = document.getElementById("insights-toggle");
const insightsState = document.getElementById("insights-state");
const technicalsEl = document.getElementById("technicals");
const calendarEl = document.getElementById("calendar");
const narrowQuery = window.matchMedia("(max-width: 700px)"); // パネルが画面に重なる幅(style.css と合わせる)
let shownTechnicals = null; // 表示中の判定メーターの「シンボル/テーマ」。同じなら作り直さない

function insightsWanted() {
  try {
    const saved = localStorage.getItem(INSIGHTS_KEY);
    if (saved === "1" || saved === "0") return saved === "1";
  } catch {}
  return !narrowQuery.matches;
}

// TradingView の埋め込みウィジェットを1つ作る(読み込み失敗時は再読み込みボタンを出す)
function createWidget(src, config, retry) {
  const container = document.createElement("div");
  container.className = "tradingview-widget-container";
  const widget = document.createElement("div");
  widget.className = "tradingview-widget-container__widget";
  container.append(widget);
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  script.textContent = JSON.stringify(config);
  container.append(script);
  watchLoad(container, script, retry);
  return container;
}

function renderTechnicals(force = false) {
  if (insightsEl.hidden) return;
  const pair = shownLayout === "grid" ? PAIRS[0] : currentPair();
  const theme = darkQuery.matches ? "dark" : "light";
  const key = `${pair.symbol}/${theme}`;
  if (!force && key === shownTechnicals) return; // 時間足の切り替えなどでは読み込み直さない
  shownTechnicals = key;
  technicalsEl.replaceChildren(
    createWidget(
      "https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js",
      {
        interval: "15m",
        width: "100%",
        height: "100%",
        isTransparent: true,
        symbol: pair.symbol,
        showIntervalTabs: true, // 1分〜1か月の時間足を切り替えられる
        displayMode: "single",
        locale: "ja",
        colorTheme: theme,
      },
      () => renderTechnicals(true)
    )
  );
}

function renderCalendar() {
  if (insightsEl.hidden) return;
  calendarEl.replaceChildren(
    createWidget(
      "https://s3.tradingview.com/external-embedding/embed-widget-events.js",
      {
        colorTheme: darkQuery.matches ? "dark" : "light",
        isTransparent: true,
        width: "100%",
        height: "100%",
        locale: "ja",
        importanceFilter: "0,1", // 重要度 中・高(低は穀物の輸出統計なども混ざり多すぎるため外す)
        countryFilter: "us,jp",
      },
      renderCalendar
    )
  );
}

function setInsights(on, save = true) {
  insightsEl.hidden = !on;
  insightsToggle.setAttribute("aria-pressed", String(on));
  insightsState.textContent = on ? "オン" : "オフ";
  document.documentElement.toggleAttribute("data-insights", on);
  if (save) {
    try { localStorage.setItem(INSIGHTS_KEY, on ? "1" : "0"); } catch {}
  }
  shownTechnicals = null;
  if (on) {
    // 狭い画面では Discord と同じ場所に重なるので、片方だけを出す
    if (narrowQuery.matches && !discordEl.hidden) setDiscord(false);
    renderTechnicals();
    renderCalendar();
  } else {
    technicalsEl.replaceChildren();
    calendarEl.replaceChildren();
  }
}

insightsToggle.addEventListener("click", () => setInsights(insightsEl.hidden));
// 通貨ペアやレイアウトが変わったら、判定メーターのペアを合わせる(update() の後に走るよう、ここで登録する)
window.addEventListener("hashchange", () => renderTechnicals());
window.addEventListener("resize", () => renderTechnicals());
layoutSelect.addEventListener("change", () => renderTechnicals());
discordToggle.addEventListener("click", () => {
  if (narrowQuery.matches && !discordEl.hidden && !insightsEl.hidden) setInsights(false);
});
darkQuery.addEventListener("change", () => {
  renderTechnicals();
  renderCalendar();
});
setInsights(insightsWanted(), false);

// 狭い画面でパネルをヘッダーの真下に重ねるため、ヘッダーの高さ(段数で変わる)を CSS に渡す
const headerEl = document.querySelector("header");
new ResizeObserver(() => {
  document.documentElement.style.setProperty("--header-h", `${headerEl.offsetHeight}px`);
}).observe(headerEl);

// PWA: Service Worker を登録(インストール可能にする)
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
