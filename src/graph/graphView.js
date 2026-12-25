// The graph view, ported from the design prototype, which describes its picture as the CPersona dashboard's
// network as it is (the same force layout, points, agent hubs, three kinds of line, labels, pointing, choosing,
// dragging and the wheel) with a layer of instrument marks over it. The code is the prototype's, with these
// changes: the made-up network is gone (mountGraph takes the store's); the prototype's design switches are fixed
// at the values the design settled on (the agent mark a4 with the plain-text roster, the readout M1s, the position
// cross a); the stylesheet is src/graph/graph.css; the layout is kept per store, and once made only
// the point the user drags moves (src/graph/layout.ts); the 1,000 cap takes the
// defaults until the settings screen sets it; the agent card's profile link calls back into the app; the agents'
// marks come from the app's one store of marks (src/agentIconStore.ts), which the profile screen changes; the
// listeners and observers it adds outside its pane are removed when the graph goes; and the search lights the
// hits the app ranks (the prototype's stand-in scorer is gone); and the network is drawn before the texts and the
// recall counts of its memories are read (`tell`); the memory card's two buttons do what they say; and the view's
// moves are one thing (src/graph/move.ts).
import { FIG_NAMES, FIGS, choiceIcon, iconVersion } from "../agentIcons";
import { getIcon, iconImage, paintIcon } from "../agentIconStore";
import { COLD, keepLayout, readLayout, startOf } from "./layout";
import { centred, mover } from "./move";
import { WORDS } from "../memoryPage/words";


  const TXT = {
    graph: "グラフビュー",
    networkLead: "点は記憶(エージェントごとに配置)、線は内容が類似する記憶のつながりです。",
    nGraph: (shown, total, pick) => shown < total
      ? pick === "recall"
        ? `${total.toLocaleString()}件中${shown.toLocaleString()}件を表示(よく想起される記憶を優先)`
        : `${total.toLocaleString()}件中${shown.toLocaleString()}件を表示(新しい記憶から)`
      : `${total.toLocaleString()}件の記憶`,
    nBudget: (total, given, n, prio) => given < total
      ? `${total.toLocaleString()}件中、最新${given.toLocaleString()}件から${prio ? "よく想起される" : ""}${n.toLocaleString()}件まで表示(拡大で追加表示)`
      : `${total.toLocaleString()}件中、${prio ? "よく想起される記憶" : "新しい記憶"}から${n.toLocaleString()}件まで表示(拡大で残りも表示)`,

    layer: {
      declared: "宣言された関係",
      similar: "内容の類似(自動)",
      structure: "エージェントごとのグループ"
    },
    linesN: n => `${n}本`,
    colourByAgent: "エージェントで色分け",
    display: "表示",
    layerNote: "「内容の類似」の線は保存された埋め込みから計算されており、エージェントが宣言した関係ではありません。",
    graphHint: "背景をドラッグで移動 · ホイールで拡大縮小 · 点をクリックで内容を表示 · 選択した点をドラッグで移動",
    similarN: n => `類似する記憶: ${n}件`,
    recalled: n => `想起${n}回`,
    openMemory: "詳細を開く",
    reading: "記憶の本文を読み込み中…",
    unread: "記憶の本文を読み込めませんでした。",
    centerHere: "この記憶を中心にする"
  };

  const LAYER_ORDER = ["declared", "similar", "structure"];
  const PALETTE = {
    light: ["#3f6fd8", "#d9733f", "#2f9e7a", "#b8509c", "#8a6bd1", "#c49a2c", "#3a9fb5", "#d0545a", "#6b8f3a", "#7d7f86"],
    dark: ["#6f9af2", "#f0915e", "#4cc39b", "#d978bd", "#a990ee", "#e2bb52", "#5cc2d8", "#ef7a7f", "#93b85d", "#a3a6ad"]
  };
  const SNAP_DUR = 0.17;
  const RM = matchMedia("(prefers-reduced-motion: reduce)");

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  }
  function hash01(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return (h >>> 0) / 4294967296;
  }
  function mix01(str) {
    let h = Math.floor(hash01(str) * 4294967296);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function day(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    if (isNaN(d.getTime())) return String(ts).slice(0, 10);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  function expSnap(elapsed, reduced) {
    if (reduced || elapsed >= SNAP_DUR) return 1;
    if (elapsed <= 0) return 0;
    const u = elapsed / SNAP_DUR;
    return (1 - Math.exp(-6 * u)) / (1 - Math.exp(-6));
  }
  function parseRgb(str, fb) {
    if (!str) return fb;
    const m = str.match(/\d+/g);
    return m && m.length >= 3 ? [+m[0], +m[1], +m[2]] : fb;
  }
  function rgba(c, a) {
    return `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  }
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }
  function clipContent(text) {
    const s = text || "";
    return s.length > 280 ? s.slice(0, 280) + "…" : s;
  }
  function pad2(n) {
    return String(Math.max(0, Math.floor(n))).padStart(2, "0");
  }
  function digitCellsHtml(val, width, cls) {
    const str = String(Math.min(Math.pow(10, width) - 1, Math.max(0, Math.floor(val)))).padStart(width, "0");
    let lead = true, out = "";
    for (let i = 0; i < width; i++) {
      const ch = str[i];
      const isDim = lead && ch === "0" && i < width - 1;
      if (!isDim) lead = false;
      out += `<span class="${cls}${isDim ? " dim" : ""}">${ch}</span>`;
    }
    return out;
  }
  function isRecalled(n) {
    return !!(n && n.kind === "memory" && n.recallCount > 0);
  }
  /** Not said of a memory whose recall count is not read yet (`recallCount` is null). */
  function neverRecalled(n) {
    return !!(n && n.kind === "memory" && n.recallCount === 0);
  }
  function stateRgb(n, pal) {
    return isRecalled(n) ? pal.vio : pal.mint;
  }
  function niceStep(k, minScreenPx) {
    const raw = minScreenPx / Math.max(0.01, k);
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / pow;
    const mult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
    return mult * pow;
  }
  function fmtSigned(v) {
    const r = Math.round(v);
    return r > 0 ? `+${r}` : String(r);
  }

  /* geometry: crossings and overlaps (to keep clear of the chosen point, the bold lines and the agent tiles) */
  function segRectOverlapLen(x1, y1, x2, y2, r) {
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    const clip = (p, q) => {
      if (p === 0) return q >= 0;
      const t = q / p;
      if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
      else { if (t < t0) return false; if (t < t1) t1 = t; }
      return true;
    };
    if (clip(-dx, x1 - r.x) && clip(dx, r.x + r.w - x1) && clip(-dy, y1 - r.y) && clip(dy, r.y + r.h - y1)) {
      return Math.max(0, t1 - t0) * Math.hypot(dx, dy);
    }
    return 0;
  }
  function rectsOverlap(a, b, pad = 0) {
    return !(a.x + a.w + pad <= b.x || b.x + b.w + pad <= a.x || a.y + a.h + pad <= b.y || b.y + b.h + pad <= a.y);
  }
  function ptInRect(px, py, r, pad = 0) {
    return px >= r.x - pad && px <= r.x + r.w + pad && py >= r.y - pad && py <= r.y + r.h + pad;
  }
  function hotSegmentsOf(s, node) {
    const segs = [];
    if (!node) return segs;
    const { k, x: vx, y: vy } = s.view;
    for (const l of s.links) {
      if (!s.show[l.kind]) continue;
      if (l.a === node || l.b === node) {
        segs.push([l.a.x * k + vx, l.a.y * k + vy, l.b.x * k + vx, l.b.y * k + vy]);
      }
    }
    return segs;
  }
  /* a memory's mark: the corner brackets with the icon's round corners, centred and snapped as the brackets below */
  function drawRoundCorners(ctx, cx, cy, half, color, lw = 1) {
    const fine = (window.devicePixelRatio || 1) >= 2, step = fine ? 0.5 : 1, off = fine ? 0 : 0.5;
    const snap = q => Math.round((q - off) / step) * step + off;
    const h = Math.max(step, Math.round(half / step) * step), gx = snap(cx), gy = snap(cy), r = Math.round(h * 0.7 * 2) / 2;
    const x0 = gx - h, y0 = gy - h, x1 = gx + h, y1 = gy + h, arm = Math.max(3, h * 0.45), rr = Math.min(r, arm - 0.5);
    ctx.strokeStyle = color; ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + arm); ctx.arcTo(x0, y0, x0 + arm, y0, rr); ctx.lineTo(x0 + arm, y0);
    ctx.moveTo(x1 - arm, y0); ctx.arcTo(x1, y0, x1, y0 + arm, rr); ctx.lineTo(x1, y0 + arm);
    ctx.moveTo(x0, y1 - arm); ctx.arcTo(x0, y1, x0 + arm, y1, rr); ctx.lineTo(x0 + arm, y1);
    ctx.moveTo(x1 - arm, y1); ctx.arcTo(x1, y1, x1, y1 - arm, rr); ctx.lineTo(x1, y1 - arm);
    ctx.stroke();
  }
  function drawCornerBrackets(ctx, cx, cy, half, arm, color, lw = 1) {
    /* centred on the point: the centre goes to the nearest grid point where a 1 px line is sharp, the sides an equal
       whole step either side (rounding each side on its own leaned the box towards the bottom right) */
    const fine = (window.devicePixelRatio || 1) >= 2, step = fine ? 0.5 : 1, off = fine ? 0 : 0.5;
    const snap = v => Math.round((v - off) / step) * step + off;
    const h = Math.max(step, Math.round(half / step) * step);
    const gx = snap(cx), gy = snap(cy);
    const x0 = gx - h, x1 = gx + h, y0 = gy - h, y1 = gy + h;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x0, y0 + arm); ctx.lineTo(x0, y0); ctx.lineTo(x0 + arm, y0);
    ctx.moveTo(x1 - arm, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + arm);
    ctx.moveTo(x0, y1 - arm); ctx.lineTo(x0, y1); ctx.lineTo(x0 + arm, y1);
    ctx.moveTo(x1 - arm, y1); ctx.lineTo(x1, y1); ctx.lineTo(x1, y1 - arm);
    ctx.stroke();
  }

  const SLIDER_ICON_SVG = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h7M15 6h1M4 14h1M9 14h7"/><circle cx="13" cy="6" r="2"/><circle cx="7" cy="14" r="2"/></svg>`;
  const SHARP_GEAR_SVG = `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="square"><path d="M3 6h8M15 6h2M3 14h2M9 14h8"/><rect x="11" y="4" width="4" height="4"/><rect x="5" y="12" width="4" height="4"/></svg>`;
  const CHEV_SVG = `<svg class="nd-v05-ch" width="6" height="9" viewBox="0 0 6 9" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="square" aria-hidden="true"><polyline points="1,1 5,4.5 1,8"/></svg>`;

  function v05ButtonsHtml() {
    return `<button type="button" class="nd-v05"><span class="nd-v05-l"><span class="nd-v05-n">01</span><span>${TXT.openMemory}</span></span>${CHEV_SVG}</button>
      <button type="button" class="nd-v05"><span class="nd-v05-l"><span class="nd-v05-n">02</span><span>${TXT.centerHere}</span></span>${CHEV_SVG}</button>`;
  }

  let settingsUid = 0;
  function buildSettingsDrawerHtml(network, extraClass = "") {
    const gid = `lg-sim-nd-${++settingsUid}`;
    const countOf = k => (network.links || []).filter(l => l.kind === k).length;
    const startsHidden = k => k === "structure" && (network.budget || (network.nodes || []).filter(n => n.kind === "memory").length) > 1000;
    const rowHtml = k => {
      const swatch = k === "similar"
        ? `<defs><linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="28" y2="0"><stop offset="0" class="s-a"/><stop offset="1" class="s-b"/></linearGradient></defs><line x1="0" y1="5" x2="28" y2="5" class="l-similar" stroke="url(#${gid})"/>`
        : `<line x1="0" y1="5" x2="28" y2="5" class="l-${k}"/>`;
      return `<label class="nd-srow">
        <input class="nd-chk" type="checkbox" data-layer="${k}"${!startsHidden(k) ? " checked" : ""}>
        <svg width="28" height="10" aria-hidden="true">${swatch}</svg>
        <span>${TXT.layer[k]}</span>
        <span class="n">${esc(TXT.linesN(countOf(k)))}</span>
      </label>${k === "similar" ? `<p class="nd-note">${TXT.layerNote}</p>` : ""}`;
    };
    return `<div class="nd-set ${extraClass}">
      <div class="nd-set-head"><strong>${TXT.display}</strong></div>
      <p class="nd-lead">${TXT.networkLead}<span class="shown">${esc(network.budget ? TXT.nBudget(network.total, network.given, network.budget, network.prio) : TXT.nGraph(network.shown, network.total))}</span></p>
      <div class="nd-set-rows">
        ${LAYER_ORDER.map(rowHtml).join("")}
        <label class="nd-srow sep">
          <input class="nd-chk" type="checkbox" data-by-agent>
          <svg width="28" height="10" aria-hidden="true"><circle cx="14" cy="5" r="3.5" fill="none" stroke="var(--muted)" stroke-width="1"/></svg>
          <span>${TXT.colourByAgent}</span>
          <span></span>
        </label>
      </div>
    </div>`;
  }
  function buildKeyRowsHtml(network) {
    const countOf = k => (network.links || []).filter(l => l.kind === k).length;
    return LAYER_ORDER.filter(k => countOf(k)).map(k =>
      `<div class="nd-krow"><svg width="22" height="8" aria-hidden="true"><line x1="0" y1="4" x2="22" y2="4" class="k-${k}"/></svg><span>${TXT.layer[k]}</span></div>`
    ).join("");
  }

  const NetCore = {
    create(pane, network, hooks) {
      let memory = null;
      const FRICTION = 0.86, HUB_FRICTION = 0.4, BH_FROM = 1000;
      const SPRING = { structure: [46, 0.03], declared: [34, 0.08] };
      const cv = hooks.canvas;
      const ctx = cv.getContext("2d");

      const nodes = (network.nodes || []).map(n => ({ ...n, vx: 0, vy: 0, x: 0, y: 0 }));
      const byId = new Map(nodes.map(n => [n.id, n]));
      const adj = new Map(nodes.map(n => [n.id, new Set()]));
      const links = (network.links || [])
        .filter(l => byId.has(l.s) && byId.has(l.t))
        .map(l => ({ ...l, a: byId.get(l.s), b: byId.get(l.t) }));
      for (const l of links) {
        adj.get(l.s).add(l.t);
        adj.get(l.t).add(l.s);
      }

      const hub = n => n.kind === "agent";
      const agents = [...new Set(nodes.map(n => n.agent).filter(Boolean))].sort();
      const agentOrder = [];
      const agentMap = new Map();
      for (const n of nodes) {
        if (hub(n)) {
          const entry = {
            agent: n.agent,
            label: n.label || n.agent,
            node: n,
            count: 0,
            index: agentOrder.length,
            code: pad2(agentOrder.length + 1)
          };
          agentOrder.push(entry);
          agentMap.set(n.agent, entry);
        }
      }
      for (const n of nodes) {
        n.deg = 0;
        n.maxSim = 0;
        n.simEdges = [];
        n.name = n.label || n.agent || "";
        n.degAll = adj.get(n.id).size || 1;
        n.r = hub(n) ? 5.5 : 2.4 + Math.min(2, Math.sqrt(adj.get(n.id).size) * 0.45);
        if (n.kind === "memory") {
          n.memData = null;
          n.recallCount = null;   /* not read yet; see core.tell */
          const aEntry = agentMap.get(n.agent);
          if (aEntry) aEntry.count++;
          n.agentIndex = aEntry ? aEntry.index : 0;
          n.agentCode = aEntry ? aEntry.code : "01";
        } else {
          n.recallCount = 0;
          const aEntry = agentMap.get(n.agent);
          n.agentIndex = aEntry ? aEntry.index : 0;
          n.agentCode = aEntry ? aEntry.code : "01";
        }
      }
      const counts = { declared: 0, similar: 0, structure: 0 };
      for (const l of links) {
        if (counts[l.kind] != null) counts[l.kind]++;
        if (l.kind === "similar") {
          l.a.deg++;
          l.a.simEdges.push(l);
          if (l.w > l.a.maxSim) l.a.maxSim = l.w;
          if (l.b !== l.a) {
            l.b.deg++;
            l.b.simEdges.push(l);
            if (l.w > l.b.maxSim) l.b.maxSim = l.w;
          }
        }
      }
      const memTotal = nodes.filter(n => n.kind === "memory").length;
      if (network.agentTotals) for (const e of agentOrder) if (network.agentTotals[e.agent] != null) e.count = network.agentTotals[e.agent];

      const rnd = (n, salt) => hash01(`${n.id}:${salt}`);
      for (const n of nodes) {
        const i = Math.max(0, agents.indexOf(n.agent));
        const ang = (i / Math.max(1, agents.length)) * Math.PI * 2;
        const r = hub(n) ? 220 : 220 + (rnd(n, "r") - 0.5) * 160;
        n.x = Math.cos(ang) * r + (rnd(n, "x") - 0.5) * 60;
        n.y = Math.sin(ang) * r + (rnd(n, "y") - 0.5) * 60;
      }
      /* where each point was left (as the dashboard): a point seen before starts there; a new one beside the seen points
         it is tied to. One entry per store (hooks.layoutKey) */
      const LAYOUT_KEY = hooks.layoutKey || "cpp.layout";
      const saved = readLayout(LAYOUT_KEY), savedPos = saved.pos;
      for (const n of nodes) {
        n.vx = n.vy = 0;
        if (savedPos[n.id]) { [n.x, n.y] = savedPos[n.id]; n.kept = true; } else n.kept = false;
      }
      for (const n of nodes) {
        if (n.kept) continue;
        const seen = [...(adj.get(n.id) || [])].map(id => byId.get(id)).filter(m => m && m.kept);
        if (!seen.length) continue;
        n.x = seen.reduce((a, m) => a + m.x, 0) / seen.length + (rnd(n, "x") - 0.5) * 40;
        n.y = seen.reduce((a, m) => a + m.y, 0) / seen.length + (rnd(n, "y") - 0.5) * 40;
      }
      const keptCount = nodes.filter(n => n.kept).length;
      const saveLayout = () => {
        /* while new points find their places only the others have theirs: the new ones start over the next time */
        if (core.pin) keepLayout(LAYOUT_KEY, nodes.filter(n => n.kept || n.placed), 0);
        else keepLayout(LAYOUT_KEY, nodes, core.heat);
        if (!core.heat) for (const n of nodes) n.kept = true;
      };

      const drawCap = network.budget || memTotal;   /* the most memories a frame can draw */
      const startsHidden = k => k === "structure" && drawCap > 1000;
      const core = {
        pane, cv, ctx, nodes, links, byId, adj, agents, agentOrder, agentMap,
        counts, memTotal, shown: network.shown ?? memTotal, total: network.total ?? memTotal,
        memory, hub, drawCap, budget: network.budget || 0, prio: network.prio !== false,
        alive: true,
        view: { x: 0, y: 0, k: 1 },
        show: { declared: true, similar: true, structure: !startsHidden("structure") },
        byAgent: false,
        heat: 1,
        autoFit: true,
        panV: null,
        hover: null,
        sel: null,
        drag: null,
        panning: null,
        W: 730,
        H: 642,
        DPR: 1,
        selTime: -10,
        hoverTime: -10,
        dragTime: -10,
        pal: null,
        dark: false
      };

      function readVars() {
        const cs = getComputedStyle(pane);
        const ground = parseRgb(cs.getPropertyValue("--ground-rgb"), [245, 246, 248]);
        const netGround = parseRgb(cs.getPropertyValue("--net-ground-rgb"), ground);
        const card = parseRgb(cs.getPropertyValue("--card-rgb"), [255, 255, 255]);
        const line = parseRgb(cs.getPropertyValue("--line-rgb"), [223, 226, 230]);
        const text = parseRgb(cs.getPropertyValue("--text-rgb"), [26, 29, 33]);
        const muted = parseRgb(cs.getPropertyValue("--muted-rgb"), [89, 97, 107]);
        const mint = parseRgb(cs.getPropertyValue("--mint-rgb"), [79, 158, 142]);
        const vio = parseRgb(cs.getPropertyValue("--vio-rgb"), [122, 104, 192]);
        const blue = parseRgb(cs.getPropertyValue("--blue-rgb"), [43, 103, 209]);
        const lum = (0.2126 * ground[0] + 0.7152 * ground[1] + 0.0722 * ground[2]) / 255;
        core.dark = lum < 0.45;
        const agentPal = PALETTE[core.dark ? "dark" : "light"];
        const agentColors = {};
        agents.forEach((a, i) => { agentColors[a] = agentPal[i % agentPal.length]; });
        core.pal = {
          ground, netGround, card, line, text, muted, mint, vio, blue,
          groundCss: cs.getPropertyValue("--ground").trim() || rgba(ground, 1),
          netGroundCss: cs.getPropertyValue("--net-ground").trim() || rgba(netGround, 1),
          cardCss: cs.getPropertyValue("--card").trim() || rgba(card, 1),
          lineCss: cs.getPropertyValue("--line").trim() || rgba(line, 1),
          textCss: cs.getPropertyValue("--text").trim() || rgba(text, 1),
          dotBoldCss: cs.getPropertyValue("--net-dot-bold").trim() || (core.dark ? "#e5e8ec" : "#5f6670"),
          mutedCss: cs.getPropertyValue("--muted").trim() || rgba(muted, 1),
          mintCss: cs.getPropertyValue("--mint").trim() || rgba(mint, 1),
          vioCss: cs.getPropertyValue("--vio").trim() || rgba(vio, 1),
          blueCss: cs.getPropertyValue("--blue").trim() || rgba(blue, 1),
          onMintCss: cs.getPropertyValue("--on-mint").trim() || "#ffffff",
          onVioCss: cs.getPropertyValue("--on-vio").trim() || "#ffffff",
          font: cs.getPropertyValue("--font-sans").trim() || "sans-serif",
          fontId: cs.getPropertyValue("--font-id").trim() || "monospace",
          agentColors,
          agentColor(a) { return agentColors[a] || (core.dark ? "#a2aab3" : "#59616b"); }
        };
        return core.pal;
      }
      core.readVars = readVars;

      const pushVal = n => Math.sqrt(240) * (0.6 + n.r / 8);
      const pushCharge = n => -pushVal(n);
      function quadTree(N) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const n of N) {
          if (n.x < x0) x0 = n.x;
          if (n.y < y0) y0 = n.y;
          if (n.x > x1) x1 = n.x;
          if (n.y > y1) y1 = n.y;
        }
        const root = { x0, y0, s: Math.max(x1 - x0, y1 - y0, 1) + 1, kids: null, pts: [] };
        const put = (q, n, depth) => {
          const h = q.s / 2;
          const i = (n.x >= q.x0 + h ? 1 : 0) + (n.y >= q.y0 + h ? 2 : 0);
          if (!q.kids[i]) q.kids[i] = { x0: q.x0 + (i & 1) * h, y0: q.y0 + (i >> 1) * h, s: h, kids: null, pts: [] };
          insert(q.kids[i], n, depth + 1);
        };
        const insert = (q, n, depth) => {
          if (!q.kids) {
            if (!q.pts.length || depth > 32) { q.pts.push(n); return; }
            const old = q.pts; q.pts = []; q.kids = [null, null, null, null];
            for (const o of old) put(q, o, depth);
          }
          put(q, n, depth);
        };
        const sum = q => {
          let m = 0, cx = 0, cy = 0;
          if (q.kids) {
            for (const k of q.kids) {
              if (!k) continue;
              sum(k); m += k.m; cx += k.cx * k.m; cy += k.cy * k.m;
            }
          } else {
            for (const n of q.pts) {
              const c = pushCharge(n);
              m += c; cx += n.x * c; cy += n.y * c;
            }
          }
          q.m = m; q.cx = m ? cx / m : q.x0; q.cy = m ? cy / m : q.y0;
        };
        for (const n of N) insert(root, n, 0);
        sum(root);
        return root;
      }
      function repel(q, n, alpha, scale) {
        if (!q || !q.m) return;
        const dx = q.cx - n.x, dy = q.cy - n.y;
        let l = dx * dx + dy * dy;
        if (q.kids) {
          if (q.s * q.s / 0.81 >= l) {
            for (const k of q.kids) repel(k, n, alpha, scale);
            return;
          }
        } else {
          for (const o of q.pts) {
            if (o === n) continue;
            const ex = o.x - n.x, ey = o.y - n.y, e = Math.max(1, ex * ex + ey * ey);
            const c = pushCharge(o) * scale;
            n.vx += ex * c * alpha / e; n.vy += ey * c * alpha / e;
          }
          return;
        }
        if (l < 1) l = 1;
        n.vx += dx * q.m * scale * alpha / l;
        n.vy += dy * q.m * scale * alpha / l;
      }

      function tick(alpha, friction = FRICTION) {
        const N = nodes, still = n => n === core.drag || n.placed || (core.pin && n.kept);
        if (N.length > BH_FROM) {
          const tree = quadTree(N);
          for (const n of N) if (!still(n)) repel(tree, n, alpha, pushVal(n));
        } else {
          for (let i = 0; i < N.length; i++) {
            const a = N[i], ra = a.r;
            for (let j = i + 1; j < N.length; j++) {
              const b = N[j], dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy + 0.01;
              if (d2 > 90000) continue;
              const base = hub(a) && hub(b) ? 2400 : 240;
              const f = base * (0.6 + ra / 8) * (0.6 + b.r / 8) / d2 * alpha;
              a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
            }
          }
        }
        for (const l of links) {
          const sp = SPRING[l.kind];
          const len0 = sp ? sp[0] : 34;
          const str0 = sp ? sp[1] : (0.05 + 0.1 * ((l.w || 0.7) - 0.5));
          const len = len0 + l.a.r + l.b.r;
          const dx = l.b.x - l.a.x, dy = l.b.y - l.a.y;
          const d = Math.hypot(dx, dy) || 1;
          const f = (d - len) / d * str0 * alpha;
          const ca = l.a.degAll, cb = l.b.degAll;
          const fa = f * Math.min(1, 2 * cb / (ca + cb));
          const fb = f * Math.min(1, 2 * ca / (ca + cb));
          l.a.vx += dx * fa; l.a.vy += dy * fa;
          l.b.vx -= dx * fb; l.b.vy -= dy * fb;
        }
        for (const n of N) {
          n.vx -= n.x * 0.002 * alpha;
          n.vy -= n.y * 0.002 * alpha;
          if (still(n)) { n.vx = n.vy = 0; continue; }
          const fr = hub(n) ? Math.min(friction, HUB_FRICTION) : friction;
          n.vx *= fr; n.vy *= fr;
          n.x += n.vx; n.y += n.vy;
        }
      }

      function resize() {
        const W = pane.clientWidth || 730;
        const H = pane.clientHeight || 642;
        const DPR = Math.min(2, window.devicePixelRatio || 1);
        core.W = W; core.H = H; core.DPR = DPR;
        const pw = Math.round(W * DPR), ph = Math.round(H * DPR);
        if (cv.width !== pw || cv.height !== ph) {
          cv.width = pw; cv.height = ph;
          cv.style.width = W + "px";
          cv.style.height = H + "px";
        }
      }

      function fitView() {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const n of nodes) {
          if (n.x < minX) minX = n.x;
          if (n.x > maxX) maxX = n.x;
          if (n.y < minY) minY = n.y;
          if (n.y > maxY) maxY = n.y;
        }
        ctx.font = `400 11.5px ${core.pal ? core.pal.font : "sans-serif"}`;
        let half = 0;
        for (const n of nodes) if (hub(n) && n.name) half = Math.max(half, ctx.measureText(n.name).width / 2);
        const fp = hooks.fitPad;
        const padL = fp ? fp.left : Math.max(40, half + 20);
        const padR = fp ? fp.right : Math.max(40, half + 20);
        const padT = fp ? fp.top : 48;
        const padB = fp ? fp.bottom : 40;
        const k = Math.max(0.02, Math.min(2.4,
          (core.W - padL - padR) / Math.max(1, maxX - minX),
          (core.H - padT - padB) / Math.max(1, maxY - minY)
        ));
        return {
          k,
          x: padL + (core.W - padL - padR) / 2 - (minX + maxX) / 2 * k,
          y: padT + (core.H - padT - padB) / 2 - (minY + maxY) / 2 * k
        };
      }
      function fit() { Object.assign(core.view, fitView()); }

      core.toScreen = (wx, wy) => [wx * core.view.k + core.view.x, wy * core.view.k + core.view.y];
      core.toWorld = (sx, sy) => [(sx - core.view.x) / core.view.k, (sy - core.view.y) / core.view.k];

      function pick(sx, sy) {
        const first = hooks.pickFirst ? hooks.pickFirst(sx, sy, core) : null;
        if (first) return first;
        const [wx, wy] = core.toWorld(sx, sy);
        let best = null, bd = 1e9;
        for (const n of nodes) {
          if (!core.isVis(n)) continue;
          const d = Math.hypot(n.x - wx, n.y - wy);
          if (d < n.r + 6 / core.view.k && d < bd) { best = n; bd = d; }
        }
        return best;
      }
      core.pick = pick;   /* read by the checks */

      let rafId = 0;
      /* the screen's budget: the memories are ranked once; a frame finds the rank of the N-th memory inside the screen
         and draws every memory up to that rank (also those just off the screen, so a line leaving the screen stays) */
      let rank = null;
      function visPass() {
        const B = core.budget;
        if (!B) return;
        if (!rank) {
          const newer = (a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0);
          rank = nodes.filter(n => n.kind === "memory").sort((a, b) => (core.prio ? b.recallCount - a.recallCount : 0) || newer(a, b));
          rank.forEach((n, i) => { n._rank = i; });
        }
        const { k, x: vx, y: vy } = core.view, M = 8;
        let c = 0, thr = rank.length - 1;
        for (let i = 0; i < rank.length; i++) {
          const n = rank[i], sx = n.x * k + vx, sy = n.y * k + vy;
          if (sx > -M && sx < core.W + M && sy > -M && sy < core.H + M && ++c >= B) { thr = i; break; }
        }
        core.visThr = thr; core.drawn = Math.min(c, B);
      }
      core.isVis = n => !core.budget || n.kind !== "memory" || n._rank <= core.visThr || n === core.sel || !!(core.search && core.search.has(n.id));
      /* with the budget, a line is drawn only if one of its memories is on the screen: lines between memories off the
         screen would cross it without a point that explains them (an agent on the screen does not count, or every memory
         of that agent would send its line in) */
      core.onScr = n => { const { k, x, y } = core.view, sx = n.x * k + x, sy = n.y * k + y; return sx > -8 && sx < core.W + 8 && sy > -8 && sy < core.H + 8; };
      function drawNow(now) {
        if (!core.alive) return;
        if (!core.pal) readVars();
        visPass();
        hooks.onDraw(ctx, core, now);
      }
      function step(ts) {
        rafId = 0;
        if (!core.alive) return;
        const now = ts / 1000;
        const red = RM.matches;
        let needNext = false;

        if (!red && core.heat > COLD) {
          tick(core.heat, FRICTION);
          core.heat *= 0.985;
          if (core.autoFit) {
            const v = fitView();
            core.view.k += (v.k - core.view.k) * 0.12;
            core.view.x += (v.x - core.view.x) * 0.12;
            core.view.y += (v.y - core.view.y) * 0.12;
          }
          if (core.heat <= COLD) {
            if (core.autoFit) Object.assign(core.view, fitView());
            core.autoFit = false;
            core.heat = 0;
            core.pin = false;
            saveLayout();
          } else {
            needNext = true;
          }
        }
        if (!red && core.panV && !core.panning) {
          core.view.x += core.panV.x;
          core.view.y += core.panV.y;
          core.panV.x *= 0.92;
          core.panV.y *= 0.92;
          if (Math.hypot(core.panV.x, core.panV.y) < 0.05) core.panV = null;
          else needNext = true;
        }
        if (!red && hooks.isAnimating && hooks.isAnimating(now, core)) {
          needNext = true;
        }

        drawNow(now);
        if (needNext) wake();
      }
      function wake() {
        if (!core.alive || rafId) return;
        rafId = requestAnimationFrame(step);
      }
      core.wake = wake;
      core.redraw = () => wake();

      function select(n) {
        core.sel = n;
        core.selTime = performance.now() / 1000;
        const mem = n && n.kind === "memory" && memory ? memory[n.mem] : null;
        if (hooks.onSelect) hooks.onSelect(n, mem, core);
        wake();
      }
      core.select = select;
      core.move = mover(core, () => RM.matches, () => core.heat > COLD);
      /* the memory in the middle of the view and chosen, near enough to tell it from those it is joined to */
      core.centre = n => {
        if (core.sel !== n) select(n);
        core.move.go(() => centred(n, core), 380);
      };

      /* the memories' texts and recall counts, which are read after the network: what is drawn before them says neither.
         The most recalled come first from here on, and a memory chosen before gets its text. null: they cannot be read */
      core.tell = texts => {
        memory = texts;
        core.unread = !texts;
        for (const n of nodes) {
          if (n.kind !== "memory") continue;
          n.memData = (memory && memory[n.mem]) || null;
          n.recallCount = n.memData ? n.memData.recall_count : memory ? 0 : null;
        }
        rank = null;
        visPass();   /* the point under a resting pointer may be one of those no longer drawn */
        if (core.hover && !core.isVis(core.hover)) core.hover = null;
        if (core.sel && core.sel.kind === "memory" && hooks.onSelect) hooks.onSelect(core.sel, core.sel.memData, core);
        wake();
      };

      core.setLayer = (kind, on) => {
        core.show[kind] = !!on;
        if (hooks.onLayerChange) hooks.onLayerChange(core);
        wake();
      };
      core.setByAgent = on => {
        core.byAgent = !!on;
        if (hooks.onLayerChange) hooks.onLayerChange(core);
        wake();
      };

      const at = e => {
        const r = cv.getBoundingClientRect(), sc = r.width / (core.W || r.width) || 1;
        return [(e.clientX - r.left) / sc, (e.clientY - r.top) / sc];
      };
      let dragStart = null;
      /* only the chosen memory point is dragged: in a dense view nearly every press lands on a point, so a press on
         another memory point waits here; moving it moves the view, releasing it chooses the point */
      let press = null;
      const grabCls = () => cv.classList.toggle("grabbable", !!core.hover && (core.hover === core.sel || core.hover.kind !== "memory"));

      function onPointerDown(e) {
        if (e.button !== 0) return;
        const [x, y] = at(e);
        core.move.stop();
        const n = pick(x, y);
        try { cv.setPointerCapture(e.pointerId); } catch {}
        if (n && n.kind === "memory" && n !== core.sel) { press = { n, x, y }; return; }
        if (n) {
          core.drag = n;
          n.moved = false;
          dragStart = { x, y };
          core.dragTime = performance.now() / 1000;
          /* the layout wakes only once the point is really dragged (see the move handler), so a click moves nothing */
          if (hooks.onDrag) hooks.onDrag(n, true, core);
          wake();
        } else {
          core.autoFit = false;
          core.panV = null;
          core.panning = { x: x - core.view.x, y: y - core.view.y, sx: x, sy: y, v: null };
          cv.classList.add("dragging");
        }
      }
      function onPointerMove(e) {
        const [x, y] = at(e);
        if (press) {
          if (Math.hypot(x - press.x, y - press.y) <= 2.5) return;
          const p = press; press = null;
          core.autoFit = false; core.panV = null;
          core.panning = { x: p.x - core.view.x, y: p.y - core.view.y, sx: p.x, sy: p.y, v: null };
          cv.classList.add("dragging");
        }
        if (core.drag) {
          if (dragStart && Math.hypot(x - dragStart.x, y - dragStart.y) > 2.5) {
            core.drag.moved = true;
          }
          if (core.drag.moved) {
            const [wx, wy] = core.toWorld(x, y);
            core.drag.x = wx; core.drag.y = wy;
            /* only this point moves, and it stays where it is put: the forces laid the graph out once */
            core.drag.placed = true;
            wake();
          }
          return;
        }
        if (core.panning) {
          const nx = x - core.panning.x, ny = y - core.panning.y;
          core.panning.v = { x: nx - core.view.x, y: ny - core.view.y };
          core.view.x = nx; core.view.y = ny;
          wake();
          return;
        }
        const h = pick(x, y);
        if (h !== core.hover) {
          core.hover = h;
          core.hoverTime = performance.now() / 1000;
          cv.classList.toggle("over", !!h);
          grabCls();
          if (hooks.onHover) hooks.onHover(h, core);
          wake();
        }
      }
      function endPointer(e) {
        const [x, y] = at(e);
        if (press) {
          const p = press; press = null;
          if (e.type === "pointerup") { select(p.n); grabCls(); }
          return;
        }
        if (core.drag) {
          const n = core.drag;
          core.drag = null;
          dragStart = null;
          n.vx = n.vy = 0;
          if (hooks.onDrag) hooks.onDrag(n, false, core);
          if (!n.moved) { select(n === core.sel ? null : n); grabCls(); }
          else { saveLayout(); wake(); }
        } else if (core.panning) {
          if (Math.hypot(x - core.panning.sx, y - core.panning.sy) < 3) select(null);
          else if (core.panning.v && !RM.matches) core.panV = { ...core.panning.v };
          core.panning = null;
          cv.classList.remove("dragging");
          wake();
        }
      }
      function onPointerLeave() {
        if (!core.drag && !core.panning && core.hover) {
          core.hover = null;
          cv.classList.remove("over");
          if (hooks.onHover) hooks.onHover(null, core);
          wake();
        }
      }
      function onWheel(e) {
        e.preventDefault();
        core.move.stop();
        core.autoFit = false;
        const [x, y] = at(e);
        const f = Math.exp(-e.deltaY * 0.0015);
        const [wx, wy] = core.toWorld(x, y);
        core.view.k = clamp(core.view.k * f, Math.min(0.2, fitView().k), 8);
        core.view.x = x - wx * core.view.k;
        core.view.y = y - wy * core.view.k;
        wake();
      }

      cv.addEventListener("pointerdown", onPointerDown);
      cv.addEventListener("pointermove", onPointerMove);
      cv.addEventListener("pointerup", endPointer);
      cv.addEventListener("pointercancel", endPointer);
      cv.addEventListener("pointerleave", onPointerLeave);
      cv.addEventListener("wheel", onWheel, { passive: false });

      const onThemeMut = () => {
        readVars();
        if (hooks.onThemeChange) hooks.onThemeChange(core);
        wake();
      };
      const mo = new MutationObserver(onThemeMut);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
      mo.observe(pane, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });

      const ro = new ResizeObserver(() => {
        if (!core.alive) return;
        resize();
        wake();
      });
      ro.observe(pane);

      const onRmChange = () => {
        if (RM.matches && core.heat > COLD) {
          let guard = 0;
          while (core.heat > COLD && guard++ < 500) {
            tick(core.heat, FRICTION);
            core.heat *= 0.985;
          }
          core.heat = 0;
          core.pin = false;
          saveLayout();
          if (core.autoFit) { fit(); core.autoFit = false; }
        }
        wake();
      };
      if (RM.addEventListener) RM.addEventListener("change", onRmChange);

      readVars();
      resize();
      /* all points seen before: nothing to compute. Some new: only they move, the seen ones held still.
         None seen, or left before they had settled: from full strength, or from the strength reached */
      const start = startOf(saved, keptCount, nodes.length);
      core.heat = start.heat; core.pin = start.hold;
      if (!start.heat || start.hold) core.autoFit = false;
      if (RM.matches) {
        let guard = 0;
        while (core.heat > COLD && guard++ < 500) {
          tick(core.heat, FRICTION);
          core.heat *= 0.985;
        }
        core.heat = 0;
        core.autoFit = false;
        core.pin = false;
        saveLayout();
        fit();
        drawNow(performance.now() / 1000);
      } else {
        /* settle before the first picture, within a time budget; what is left runs on screen at the strength reached */
        const t0 = performance.now();
        let steps = 0;
        while (core.heat > COLD && performance.now() - t0 < 160) {
          tick(core.heat, FRICTION);
          core.heat *= 0.985;
          steps++;
        }
        if (core.heat <= COLD) {
          core.heat = 0;
          core.autoFit = false;
          core.pin = false;
          for (const n of nodes) { n.vx = 0; n.vy = 0; }
          saveLayout();
        }
        core.settled = { steps, ms: Math.round(performance.now() - t0), heatLeft: core.heat, kept: keptCount, of: nodes.length };   /* read by the checks */
        fit();
        drawNow(performance.now() / 1000);
        wake();
      }

      core.destroy = () => {
        if (core.heat > COLD) saveLayout();   /* left before it had settled: it goes on from here */
        core.alive = false;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        cv.removeEventListener("pointerdown", onPointerDown);
        cv.removeEventListener("pointermove", onPointerMove);
        cv.removeEventListener("pointerup", endPointer);
        cv.removeEventListener("pointercancel", endPointer);
        cv.removeEventListener("pointerleave", onPointerLeave);
        cv.removeEventListener("wheel", onWheel);
        mo.disconnect();
        ro.disconnect();
        if (RM.removeEventListener) RM.removeEventListener("change", onRmChange);
      };

      return core;
    }
  };

  const OriginalPicture = {
    create(pane, opts = {}) {
      const FIGURES = ["stripes", "crescent", "ring", "diamond", "quarters"];
      const PATTERN_FROM = 6;
      const dots = new Map();
      let netTok = null;

      function refreshTokens() {
        const cs = getComputedStyle(pane);
        const get = n => cs.getPropertyValue(n).trim();
        const dark = pane.dataset.theme === "dark";
        netTok = {
          dark,
          ground: get("--net-ground") || (dark ? "#0f131c" : "#f5f6f8"),
          dot: get("--net-dot") || (dark ? "#c7d6f2" : "#7d8590"),
          "dot-bold": get("--net-dot-bold") || (dark ? "#e6eeff" : "#5f6670"),
          on: get("--net-on") || (dark ? "#ffffff" : "#1a1d21"),
          ink: get("--net-ink") || (dark ? "#aac8ff" : "#46505f"),
          "ink-bold": get("--net-ink-bold") || "",
          accent: get("--net-accent") || (dark ? "#ffd9ef" : "#b8326e"),
          label: get("--net-label") || (dark ? "#c9dcff" : "#59616b"),
          "label-strong": get("--net-label-strong") || (dark ? "#eef3ff" : "#1a1d21"),
          hub: get("--net-hub") || (dark ? "#c7d6f2" : "#838b96"),
          "hub-ink": get("--net-hub-ink") || (dark ? "#4f6aa6" : "#2f3540"),
          font: get("--font-sans") || "sans-serif"
        };
        dots.clear();
        return netTok;
      }
      refreshTokens();

      const hsl = (h, sat, l, a = 1) => `hsla(${((h % 360) + 360) % 360},${sat}%,${l}%,${a})`;
      function lookOf(agent, uniform = false) {
        if (uniform) return { h1: 218, h2: 250, sat: 85 };
        const h1 = mix01(`${agent}:h`) * 360;
        return { h1, h2: h1 + 50 + mix01(`${agent}:g`) * 110, sat: 62 + mix01(`${agent}:s`) * 26 };
      }
      function agentDot(R, agent, uniform) {
        const plain = R < PATTERN_FROM;
        const ic = cppIcons.get(agent);
        const key = `${R}|${agent}|${uniform ? 1 : 0}|${cppIcons.version(ic)}|${ic.kind === "img" && cppIcons.image(ic.src) ? 1 : 0}`;
        if (dots.has(key)) return dots.get(key);
        const L = lookOf(agent, uniform);
        const size = Math.ceil(R * 2 + 2);
        const c = document.createElement("canvas");
        c.width = c.height = size * 2;
        const x = c.getContext("2d");
        const agentL = netTok.dark ? [80, 42] : [52, 30];
        x.scale(2, 2); x.translate(size / 2, size / 2);
        const base = uniform ? netTok.hub : hsl(L.h1, L.sat, agentL[0]);
        const ink = uniform ? netTok["hub-ink"] : hsl(L.h2, L.sat, agentL[1]);
        x.beginPath(); x.arc(0, 0, R, 0, Math.PI * 2); x.fillStyle = base; x.fill();
        if (!plain) cppIcons.paintInside(x, R, agent, ink, ic);   /* the chosen pattern or picture */
        const out = { c, size };
        dots.set(key, out);
        return out;
      }

      function draw(ctx, s, runtime = null) {
        const { view } = s;
        const NET = netTok;
        const lineGain = NET.dark ? 1 : 0.9;
        const agentL = NET.dark ? [80, 42] : [52, 30];
        const minHubR = opts.minHubR || 2;
        const minDotScale = !!opts.minDotScale;
        /* a memory point grows with the zoom up to 3.5x and keeps that size on screen beyond it; from 4x
           its label is the start of the memory instead of its date */
        const DOT_KMAX = 3.5, TEXT_K = 4;
        const memRAt = (r, kk) => bold && minDotScale ? Math.max(r * 0.7, 1.3 / kk)
          : minDotScale ? Math.max(r * 0.7, (1.35 + (r - 2.4) * 0.45) / kk)
          : bold ? Math.max(r * 1.1, 1.3 / kk) : r * 0.7;
        const focusRAt = (r, kk) => minDotScale ? Math.max(r * 0.95, 2.7 / kk) : r * 0.95;
        const dotScreenR = n => view.k > DOT_KMAX ? memRAt(n.r, DOT_KMAX) * DOT_KMAX : memRAt(n.r, view.k) * view.k;
        const memLine = n => { const c = n.memData && n.memData.content ? String(n.memData.content).replace(/\s+/g, " ").trim() : "";
          return c.length > 16 ? c.slice(0, 16) + "…" : c; };
        const memLabel = n => view.k >= TEXT_K && memLine(n) ? memLine(n) : day(n.timestamp);

        ctx.setTransform(s.DPR, 0, 0, s.DPR, 0, 0);
        ctx.fillStyle = NET.ground;
        ctx.fillRect(0, 0, s.W, s.H);
        ctx.setTransform(s.DPR * view.k, 0, 0, s.DPR * view.k, s.DPR * view.x, s.DPR * view.y);

        const focus = s.hover || s.sel;
        const near = focus ? s.adj.get(focus.id) : null;
        s.markAt = null;   /* where the state square goes (left of the label), set by the labels below */
        const lit = n => focus ? (n === focus || near.has(n.id)) : (!s.search || s.hub(n) || s.search.has(n.id));
        ctx.lineWidth = 0.9 / view.k;

        const hotStruct = new Path2D();
        const hotOther = new Path2D();
        let anyHotStruct = false, anyHotOther = false;
        const bold = (s.drawCap ?? s.memTotal ?? s.nodes.length) > 1000;
        const boldPane = ctx.canvas.closest(".nd-pane");
        if (boldPane && ("bold" in boldPane.dataset) !== bold) { if (bold) boldPane.dataset.bold = ""; else delete boldPane.dataset.bold; }

        for (const kind of ["structure", "similar", "declared"]) {
          if (!s.show[kind]) continue;
          const steps = new Map();
          for (const l of s.links) {
            if (l.kind !== kind) continue;
            if (s.isVis && (!s.isVis(l.a) || !s.isVis(l.b) || (s.budget && !(l.a.kind === "memory" && s.onScr(l.a)) && !(l.b.kind === "memory" && s.onScr(l.b))))) continue;
            if (focus && (l.a === focus || l.b === focus)) {
              if (kind === "structure") {
                hotStruct.moveTo(l.a.x, l.a.y); hotStruct.lineTo(l.b.x, l.b.y);
                anyHotStruct = true;
              } else {
                hotOther.moveTo(l.a.x, l.a.y); hotOther.lineTo(l.b.x, l.b.y);
                anyHotOther = true;
              }
              continue;
            }
            let alpha = kind === "structure" ? 0.45 : kind === "declared" ? 0.55
              : 0.04 + 0.3 * clamp((l.w - 0.55) / 0.35, 0, 1);
            if (focus) alpha *= 0.35;
            else if (s.search && !(lit(l.a) && lit(l.b))) alpha *= 0.25;
            const step = Math.round(alpha * 100) / 100;
            let p = steps.get(step);
            if (!p) steps.set(step, p = new Path2D());
            p.moveTo(l.a.x, l.a.y); p.lineTo(l.b.x, l.b.y);
          }
          ctx.strokeStyle = kind === "declared" ? NET.accent : bold && NET["ink-bold"] ? NET["ink-bold"] : NET.ink;
          for (const [alpha, path] of steps) {
            ctx.globalAlpha = Math.max(0.02, alpha * lineGain);
            ctx.stroke(path);
          }
        }

        if (opts.hotLineInk) {
          if (anyHotStruct) {
            ctx.globalAlpha = NET.dark ? 0.52 : 0.46;
            ctx.strokeStyle = NET.on;
            ctx.lineWidth = 0.95 / view.k;
            ctx.stroke(hotStruct);
          }
          if (anyHotOther) {
            ctx.globalAlpha = NET.dark ? 0.84 : 0.76;
            ctx.strokeStyle = NET.on;
            ctx.lineWidth = 1.15 / view.k;
            ctx.stroke(hotOther);
          }
          ctx.lineWidth = 0.9 / view.k;
        } else if (anyHotStruct || anyHotOther) {
          ctx.globalAlpha = 0.9;
          ctx.strokeStyle = NET.accent;
          if (anyHotStruct) ctx.stroke(hotStruct);
          if (anyHotOther) ctx.stroke(hotOther);
        }

        const plainLit = new Path2D(), plainDim = new Path2D();
        for (const n of s.nodes) {
          if (s.isVis && !s.isVis(n)) continue;
          const r = n.r;
          const memR = view.k > DOT_KMAX ? memRAt(r, DOT_KMAX) * DOT_KMAX / view.k : memRAt(r, view.k);
          const focusR = view.k > DOT_KMAX ? focusRAt(r, DOT_KMAX) * DOT_KMAX / view.k : focusRAt(r, view.k);

          if (n.kind === "memory" && !s.byAgent && n !== focus && n !== s.sel) {
            const path = lit(n) ? plainLit : plainDim;
            path.moveTo(n.x + memR, n.y);
            path.arc(n.x, n.y, memR, 0, Math.PI * 2);
            continue;
          }
          /* a large store: an agent's point buried under its memories gives way to its name, cut out of the cloud (the
             graph view sets the share per agent; a picture without it hides every point, as before) */
          const hubCut = s.hub(n) ? (n._tileOn ? 1 : bold ? (n._cut ?? 1) : 0) : 0;
          if (hubCut >= 0.99) continue;
          ctx.globalAlpha = (lit(n) ? 1 : 0.18) * (1 - hubCut);
          if (s.hub(n)) {
            const R = Math.max(minHubR, Math.round(r * view.k * 2) / 2);
            const sp = agentDot(R, n.agent, !s.byAgent);
            const d = sp.size / view.k;
            ctx.drawImage(sp.c, n.x - d / 2, n.y - d / 2, d, d);
          } else {
            const L = s.byAgent && n.agent ? lookOf(n.agent) : null;
            ctx.fillStyle = n === focus && NET.dark ? NET.on : L ? hsl(L.h1, L.sat, agentL[0]) : NET.dot;  /* light: the focus keeps the points' grey */
            ctx.beginPath(); ctx.arc(n.x, n.y, n === focus ? focusR : memR, 0, Math.PI * 2); ctx.fill();
          }
          if (n === s.sel && !opts.skipSelRing) {
            ctx.strokeStyle = NET.on; ctx.lineWidth = 1 / view.k;
            ctx.beginPath(); ctx.arc(n.x, n.y, (r + 3.5) * Math.min(1, DOT_KMAX / view.k), 0, Math.PI * 2); ctx.stroke();
          }
        }
        ctx.fillStyle = bold ? NET["dot-bold"] : NET.dot;
        ctx.globalAlpha = 1; ctx.fill(plainLit);
        ctx.globalAlpha = 0.18; ctx.fill(plainDim);

        if (!opts.avoidHubLabelOverlap) {
          ctx.textAlign = "center"; ctx.textBaseline = "top";
          ctx.font = `400 ${11.5 / view.k}px ${NET.font}`;
          ctx.lineJoin = "round"; ctx.lineWidth = 3 / view.k; ctx.strokeStyle = NET.ground;
          for (const n of s.nodes) {
            if (s.isVis && !s.isVis(n)) continue;
            if (opts.skipHubLabels && s.hub(n)) continue;
            let a = clamp((view.k - (n.kind === "memory" ? 2.2 : 1.6)) / 0.6, 0, 1);
            if (focus) a = n === focus ? 1 : near.has(n.id) ? Math.max(a, view.k > 1 ? 0.9 : 0) : a * 0.25;
            if (s.hub(n)) a = Math.max(a, focus && !lit(n) ? 0.3 : 0.95);
            if (a < 0.02) continue;
            ctx.globalAlpha = a;
            ctx.fillStyle = n === focus || s.hub(n) ? NET["label-strong"] : NET.label;
            const lbl = n.kind === "memory" ? memLabel(n) : n.name;
            const ly = n.y + n.r * (s.hub(n) ? 1.4 : 1) + 4 / view.k;
            ctx.strokeText(lbl, n.x, ly);
            ctx.fillText(lbl, n.x, ly);
          }
        } else {
          /* memory labels in screen coordinates, kept clear of the agent tiles, the safe area and the readout band */
          ctx.setTransform(s.DPR, 0, 0, s.DPR, 0, 0);
          const avoid = (runtime && runtime.avoidRects) ? runtime.avoidRects : [];
          const bounds = (runtime && runtime.labelBounds) || { x0: 10, x1: s.W - 10, y0: 28, y1: s.H - 28 };
          ctx.font = `400 11.5px ${NET.font}`;
          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.lineJoin = "round";
          ctx.lineWidth = 3;
          ctx.strokeStyle = NET.ground;
          const placed = [];
          /* the point that carries the state square: the dragged point, or the point under the pointer while nothing is chosen */
          const markCand = s.drag ? s.drag : (s.hover && !s.sel && !s.hub(s.hover) ? s.hover : null);
          /* only a memory never recalled carries the square (green means "never recalled"; recalled ones have none) */
          const markNode = neverRecalled(markCand) ? markCand : null;

          for (const n of s.nodes) {
            if (s.hub(n)) continue;
            if (s.isVis && !s.isVis(n)) continue;
            if (opts.skipSelectedLabel && n === s.sel && s.hover !== n) continue;
            let a = clamp((view.k - 2.2) / 0.6, 0, 1);
            if (focus) a = n === focus ? 1 : near.has(n.id) ? Math.max(a, view.k > 1 ? 0.9 : 0) : a * 0.25;
            if (a < 0.02) continue;
            const sx = n.x * view.k + view.x;
            const sy = n.y * view.k + view.y;
            if (sx < -40 || sx > s.W + 40 || sy < -20 || sy > s.H + 20) continue;
            const lbl = memLabel(n);
            const markHere = n === markNode;
            const tw = ctx.measureText(lbl).width + (markHere ? 10 : 0);
            const th = 13;
            const off = Math.max(9, dotScreenR(n) + 4);
            const cands = [
              { x: sx - tw / 2, y: sy + off },
              { x: sx - tw / 2, y: sy - th - off },
              { x: sx + off + 1, y: sy - th / 2 },
              { x: sx - tw - off - 1, y: sy - th / 2 },
              { x: sx - tw / 2, y: sy - th - off - 15 },
              { x: sx - tw / 2, y: sy + off + 15 }
            ];
            let chosen = null;
            for (const c of cands) {
              const rx = clamp(c.x, bounds.x0, bounds.x1 - tw);
              const ry = clamp(c.y, bounds.y0, bounds.y1 - th);
              const r = { x: rx, y: ry, w: tw, h: th };
              let hit = false;
              for (const ar of avoid) { if (rectsOverlap(r, ar, 3)) { hit = true; break; } }
              if (!hit) {
                for (const pr of placed) { if (rectsOverlap(r, pr, 2)) { hit = true; break; } }
              }
              if (!hit) { chosen = r; break; }
            }
            if (!chosen && n === focus) {
              chosen = {
                x: clamp(sx - tw / 2, bounds.x0, bounds.x1 - tw),
                y: clamp(sy - th - 12, bounds.y0, bounds.y1 - th),
                w: tw, h: th
              };
            }
            if (!chosen) continue;
            placed.push(chosen);
            ctx.globalAlpha = a;
            ctx.fillStyle = n === focus ? NET["label-strong"] : NET.label;
            const tx = chosen.x + (markHere ? 10 : 0);
            ctx.strokeText(lbl, tx, chosen.y);
            ctx.fillText(lbl, tx, chosen.y);
            if (markHere) s.markAt = { n, x: Math.round(chosen.x), y: Math.round(chosen.y + (th - 6) / 2) };
          }
        }
        ctx.globalAlpha = 1;
      }

      return {
        refreshTokens,
        draw,
        get tokens() { return netTok; }
      };
    }
  };

  const NetworkDesignLeader = {
    mount(pane, network, opts = {}) {
      const keyRows = buildKeyRowsHtml(network);
      const hintHtml = TXT.graphHint.split(" · ").map(h => `<span>${h}</span>`).join("");

      pane.innerHTML = `<div class="nd-wrap">
        <canvas></canvas>
        <div class="d1-top">
          <div class="d1-trow">
            <h1>${TXT.graph}</h1>
          </div>
          <div class="d1-v07" aria-hidden="true"></div>
          ${keyRows ? `<div class="d1-legend">${keyRows}</div>` : ""}
        </div>
        <div class="d1-rtel">
          <span>縮尺 <b class="d1-zoom">0.39×</b></span>
        </div>
        <button class="d1-gear" type="button" aria-expanded="false" aria-label="${TXT.display}" title="${TXT.display}">${SHARP_GEAR_SVG}</button>
        ${buildSettingsDrawerHtml(network)}
        <div class="ag-tiles" aria-hidden="true"></div>
        <div class="ag-roster" role="group" aria-label="エージェント"></div>
        <div class="gs-chip" hidden><span></span><button type="button" aria-label="検索をクリア"><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button></div>
        <div class="d1-callout"></div>
        <p class="gs-none" role="status"></p>
        <div class="d1-hint">${hintHtml}</div>
      </div>`;

      const cv = pane.querySelector("canvas");
      const topEl = pane.querySelector(".d1-top");
      const gear = pane.querySelector(".d1-gear");
      const setEl = pane.querySelector(".nd-set");
      const calloutEl = pane.querySelector(".d1-callout");
      const tileHost = pane.querySelector(".ag-tiles"), tileEls = new Map();   /* trial: an agent's icon on a tile */
      const rosterEl = pane.querySelector(".ag-roster"), rowEls = new Map();   /* trial: the agents listed on the right */
      const reveal = n => {   /* bring an agent off the screen into view before it is chosen */
        const k = core.view.k, sx = n.x * k + core.view.x, sy = n.y * k + core.view.y;
        if (sx > 60 && sx < core.W - 240 && sy > 70 && sy < core.H - 70) return;
        core.move.go(() => ({ k, x: core.W / 2 - n.x * k, y: core.H / 2 - n.y * k }), 260);
      };
      const rosterFor = (s, tv) => {
        const rv = tv === "a4" ? "t" : "";
        rosterEl.classList.toggle("ag-mat", rv === "p");
        if (!rv || !s.agentOrder) return;
        const key = rv + "|" + s.agentOrder.map(e => `${e.code} ${e.label} ${e.count}`).join("|");
        if (rosterEl._key === key) return;
        rosterEl._key = key; rosterEl.textContent = ""; rowEls.clear();
        for (const e of s.agentOrder) {
          const n = e.node, b = document.createElement("button");
          b.type = "button"; b.className = "ag-row" + (rv === "s" ? " ag-mat" : "");
          b.innerHTML = `<i class="agm" data-ag="${esc(n.agent)}" data-px="20"></i><span>${esc(`${e.code} ${e.label}`)}</span><span class="ag-tc">${e.count}</span>`;
          const enter = () => { core.hover = n; core.redraw(); }, leave = () => { if (core.hover === n) { core.hover = null; core.redraw(); } };
          b.addEventListener("pointerenter", enter); b.addEventListener("pointerleave", leave);
          b.addEventListener("focus", enter); b.addEventListener("blur", leave);
          b.addEventListener("click", () => { reveal(n); core.select(n); });
          rosterEl.appendChild(b); rowEls.set(n.agent, b);
        }
        cppIcons.paintAll(false);
      };
      const tileFor = (entry, tv) => {
        let el = tileEls.get(entry.node.agent);
        if (!tv) { if (el) el.classList.remove("show"); return null; }
        if (!el) { el = document.createElement("div"); el.className = "ag-tile"; tileHost.appendChild(el); tileEls.set(entry.node.agent, el); }
        const pair = tv.length > 1;   /* a1 / a2 / a3: two pieces, the material on each */
        el.classList.toggle("ag-mat", !pair);
        el.classList.add("show");
        const key = `${tv}|${entry.code}|${entry.label}|${entry.count}`;
        if (el._key !== key) {
          const ic = `<i class="agm" data-ag="${esc(entry.node.agent)}" data-px="${tv === "b" ? 24 : 28}"></i>`, nm = esc(`${entry.code} ${entry.label}`);
          el.innerHTML = pair ? `<div class="ag-ic ag-mat">${ic}</div><div class="ag-nm ag-mat">${nm} <span class="ag-tc">· ${entry.count}</span></div>`
            : tv === "a" ? ic
            : tv === "b" ? `${ic}<span class="ag-tt">${nm} <span class="ag-tc">· ${entry.count}</span></span>`
            : `${ic}<span class="ag-tt"><span>${nm}</span><span class="ag-tc">${entry.count}</span></span>`;
          cppIcons.paintAll(false);
          el._w = el.offsetWidth; el._h = el.offsetHeight; el._key = key;
          const icEl = pair ? el.querySelector(".ag-ic") : el;   /* the point the tile stands on: the icon's middle */
          el._cx = pair ? icEl.offsetLeft + icEl.offsetWidth / 2 : el._w / 2;
          el._cy = pair ? icEl.offsetTop + icEl.offsetHeight / 2 : el._h / 2;
          if (tv === "a4") { el._w = icEl.offsetWidth; el._h = icEl.offsetHeight; }   /* the hidden name takes no pointer */
        }
        return el;
      };
      const zoomEl = pane.querySelector(".d1-zoom");
      const agWin = document.createElement("div");
      agWin.className = "nd-set ag-win";
      agWin.setAttribute("role", "dialog");
      agWin.setAttribute("aria-label", "アイコン");
      pane.querySelector(".nd-wrap").appendChild(agWin);

      const pic = OriginalPicture.create(pane, {
        minDotScale: true,
        minHubR: 6,
        hotLineInk: true,
        skipHubLabels: true,
        skipSelRing: true,
        avoidHubLabelOverlap: true,
        skipSelectedLabel: true
      });

      const anim = { selT: -10, hovT: -10 };
      const ui = {
        boxW: 276, boxH: 142, lastSlot: -1,
        lastLeft: -999, lastTop: -999, lastZoom: "", lastPos: "",
        placedRect: null, away: false
      };

      /* pressing an agent point opens a card beside it in the memory card's look, with a link to the profile
         screen, where its mark is changed (chosen over choices in the card and a window at the top right; the window's
         code below is no longer opened from the card) */
      function agentStats(agent) {
        let c = 0, last = "";
        for (const x of (network.full || network).nodes) if (x.kind === "memory" && x.agent === agent) { c++; if (x.timestamp > last) last = x.timestamp; }
        return { c, last };
      }
      function renderAgentCard(n, s) {
        const v = "c";
        const st = agentStats(n.agent);
        calloutEl.classList.remove("is-vio", "is-drag", "mn-2", "mn-3", "mn-bg-e", "mn-bg-h");
        calloutEl.classList.add("mn", "mn-1", "mn-bg", "mn-bg-s", "ag");
        const more = v === "a" ? cppIcons.pickerHtml(n.agent)
          : `<div class="mn-acts"><button type="button" class="mn-lk" data-agact="${v === "b" ? "win" : "prof"}">${v === "b" ? "アイコンを変更" : "プロフィールでアイコンを変更"}${CHEV_SVG}</button></div>`;
        calloutEl.innerHTML = `<div class="mn-in"><div class="ag-head"><i class="agm" data-ag="${esc(n.agent)}" data-px="36"></i>
          <div class="ag-hd"><p class="mn-tx">${esc(n.agent)}</p><div class="mn-mt"><span>記憶${st.c}件</span>${st.last ? `<span>最新: ${esc(day(st.last))}</span>` : ""}</div></div></div>${more}</div>`;
        cppIcons.paintAll(false);
        calloutEl.classList.add("open");
        ui.boxW = calloutEl.offsetWidth || 296;
        ui.boxH = calloutEl.offsetHeight || 130;
        const head = calloutEl.querySelector(".ag-head");
        ui.attachY = Math.round(head.offsetTop + head.offsetHeight / 2);
        ui.lastSlot = -1; ui.lastLeft = -999; ui.lastTop = -999;
        if (v === "b" && agWin.classList.contains("open")) openAgWin(n.agent);
        if (v !== "b") closeAgWin();
      }
      function openAgWin(agent) {
        agWin.innerHTML = `<div class="nd-set-head"><strong>アイコン</strong><span class="ag-wn"><span>${esc(agent)}</span><button type="button" class="ag-x" aria-label="閉じる" title="閉じる"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></span></div>
          <div class="ag-big"><i class="agm" data-ag="${esc(agent)}" data-px="48"></i><p class="nd-lead">模様を選択するか、画像を指定します。</p></div>
          ${cppIcons.pickerHtml(agent, false)}`;
        agWin.dataset.ag = agent;
        if (setEl.classList.contains("open")) { setEl.classList.remove("open"); gear.setAttribute("aria-expanded", "false"); }
        agWin.classList.add("open");
        cppIcons.paintAll(false);
        try { core.redraw(); } catch (e) { /* not made yet */ }
      }
      function closeAgWin() {
        if (!agWin.classList.contains("open")) return;
        agWin.classList.remove("open");
        try { core.redraw(); } catch (e) { /* not made yet */ }
      }

      function renderCallout(n, m, s) {
        if (s) pane.dataset.byagent = s.byAgent ? "1" : "0";
        if (n && n.kind === "agent") { renderAgentCard(n, s); return; }
        closeAgWin();
        calloutEl.classList.remove("ag");
        if (!n) {
          calloutEl.classList.remove("open", "is-vio", "is-drag");
          ui.lastSlot = -1;
          ui.placedRect = null;
          return;
        }
        /* the card is made anew, also as the text of its memory comes: the button that has the keyboard keeps it */
        const at = document.activeElement, act = at && calloutEl.contains(at) ? at.dataset.mnact : null;
        const vio = isRecalled(n);
        calloutEl.classList.toggle("is-vio", vio);
        calloutEl.classList.toggle("is-drag", !!s.drag);
        const simExtra = n.deg > 0 ? ` · 最大${n.maxSim.toFixed(2)}` : "";
        const mv = "M1s";
        calloutEl.classList.remove("mn", "mn-1", "mn-2", "mn-3", "mn-bg", "mn-bg-e", "mn-bg-s", "mn-bg-h");
        if (mv !== "now") {
          const k = mv.slice(1, 2), bgv = mv.slice(2);
          calloutEl.classList.add("mn", "mn-" + k);
          if (bgv) calloutEl.classList.add("mn-bg", "mn-bg-" + bgv);
          const dot = `<i class="agm mn-agm" data-ag="${esc(n.agent)}" data-px="14"></i>`;
          calloutEl.innerHTML = `<div class="mn-in"><p class="mn-tx"></p>
            <div class="mn-mt"><span>${dot}${esc(n.agent)}</span><span>${esc(day(n.timestamp))}</span>${n.recallCount == null ? "" : `<span>想起${esc(String(n.recallCount))}回</span>`}<span>${n.deg > 0 ? `類似する記憶${n.deg}件` : "類似する記憶なし"}</span></div>
            <div class="mn-acts"><button type="button" class="mn-lk" data-mnact="open">${TXT.openMemory}${CHEV_SVG}</button><button type="button" class="mn-lk" data-mnact="centre">${TXT.centerHere}${CHEV_SVG}</button></div></div>`;
          const ad = calloutEl.querySelector(".mn-adot");
          if (ad) ad.style.background = s.pal.agentColor(n.agent);
          const tx = calloutEl.querySelector(".mn-tx");
          tx.textContent = n.recallCount == null ? (s.unread ? TXT.unread : TXT.reading) : clipContent(m ? m.content : "");
          calloutEl.classList.add("open");
          if (act) calloutEl.querySelector(`[data-mnact=${act}]`).focus({ preventScroll: true });
          ui.boxW = calloutEl.offsetWidth || 276;
          ui.boxH = calloutEl.offsetHeight || 130;
          const lh = parseFloat(getComputedStyle(tx).lineHeight) || 22;
          ui.attachY = k === "2" ? 0 : Math.round(tx.offsetTop + lh / 2);
          ui.lastSlot = -1; ui.lastLeft = -999; ui.lastTop = -999;
          return;
        }
        ui.attachY = 21;
        calloutEl.innerHTML = `<div class="d1-chead">
          <span class="d1-chleft">
            <span class="d1-stamp">mem:${esc(n.mem)}</span>
            <span class="d1-agent"><span class="nd-adot${s.byAgent ? " on" : ""}"></span>${esc(`${n.agentCode} ${n.agent}`)}</span>
          </span>
          <span class="d1-day">${esc(day(n.timestamp))}</span>
        </div>
        <div class="d1-datum" aria-hidden="true"></div>
        <p class="d1-body"></p>
        <div class="d1-meta">
          <span>${esc(TXT.similarN(n.deg))}${esc(simExtra)}</span>
          <strong>${esc(TXT.recalled(n.recallCount))}</strong>
        </div>
        <div class="d1-acts">${v05ButtonsHtml()}</div>`;
        const adot = calloutEl.querySelector(".nd-adot");
        if (adot) adot.style.background = s.pal.agentColor(n.agent);
        calloutEl.querySelector(".d1-body").textContent = clipContent(m ? m.content : "");
        calloutEl.classList.add("open");
        ui.boxW = calloutEl.offsetWidth || 276;
        ui.boxH = calloutEl.offsetHeight || 142;
        ui.lastSlot = -1;
        ui.lastLeft = -999;
        ui.lastTop = -999;
      }

      function solveCallout(s, hubRects) {
        const n = s.sel;
        if (!n || (n.kind !== "memory" && n.kind !== "agent")) { ui.placedRect = null; return null; }
        const [sx, sy] = s.toScreen(n.x, n.y);
        /* an agent point: the card keeps clear of the point and of its name label below it, and its head is level
           with the point. The lines of an agent run in every direction, so they are not counted against a place */
        const isAg = n.kind === "agent";
        const own = isAg && s.agentOrder ? s.agentOrder.find(e => e.node === n) : null;
        const gap = isAg ? Math.max(34, Math.max(6, Math.round(n.r * s.view.k * 2) / 2) + 22, own && own._rect ? own._rect.w / 2 + 12 : 0) : 34;
        const upY = isAg ? sy - (ui.attachY || 30) : sy - 24;
        const bw = ui.boxW, bh = ui.boxH;
        const safe = { x0: 18, x1: s.W - 18, y0: 44, y1: s.H - 54 };
        const hotSegs = n.kind === "agent" ? [] : hotSegmentsOf(s, n);
        const winEl = setEl.classList.contains("open") ? setEl : agWin.classList.contains("open") ? agWin : null;
        const setOpen = !!winEl;
        const setRect = (() => {
          const pr = pane.getBoundingClientRect(), r = (winEl || setEl).getBoundingClientRect(), sc = pr.width / s.W || 1;
          return setOpen && r.width ? { x: (r.left - pr.left) / sc, y: (r.top - pr.top) / sc, w: r.width / sc, h: r.height / sc }
            : { x: s.W - 332, y: 42, w: 320, h: 256 };
        })();

        const cands = [
          { id: 0, x: clamp(sx + gap, safe.x0, safe.x1 - bw), y: clamp(upY, safe.y0, safe.y1 - bh) },
          { id: 1, x: clamp(sx + gap, safe.x0, safe.x1 - bw), y: clamp(sy - bh + 22, safe.y0, safe.y1 - bh) },
          { id: 2, x: clamp(sx - gap - bw, safe.x0, safe.x1 - bw), y: clamp(upY, safe.y0, safe.y1 - bh) },
          { id: 3, x: clamp(sx - gap - bw, safe.x0, safe.x1 - bw), y: clamp(sy - bh + 22, safe.y0, safe.y1 - bh) },
          /* beside the point only (ids 4 to 8, the fixed corners and the edges, are gone), so the
             readout never jumps away from its point */
        ];
        if (setOpen) {
          const below = setRect.y + setRect.h + 8;
          cands.push({ id: 9, x: clamp(sx + gap, safe.x0, safe.x1 - bw), y: clamp(below, safe.y0, safe.y1 - bh) });
          cands.push({ id: 10, x: clamp(sx - gap - bw, safe.x0, safe.x1 - bw), y: clamp(below, safe.y0, safe.y1 - bh) });
        }

        /* in a narrow pane a card beside a point in the middle would lie on the point: it goes under or over it instead */
        const on = c => ptInRect(sx, sy, { x: c.x, y: c.y, w: bw, h: bh }, 22);
        if (!isAg && cands.every(on)) {
          const x = clamp(sx - bw / 2, safe.x0, safe.x1 - bw);
          cands.push({ id: 11, x, y: clamp(sy + 52, safe.y0, safe.y1 - bh), under: 1 });
          cands.push({ id: 13, x, y: Math.max(sy + 52, safe.y1 - bh), under: 1 });
          cands.push({ id: 12, x, y: clamp(sy - bh - 52, safe.y0, safe.y1 - bh), under: -1 });
        }

        let best = null, bestSc = Infinity;
        for (const c of cands) {
          const r = { x: Math.round(c.x), y: Math.round(c.y), w: bw, h: bh };
          let sc = 0;
          if (ptInRect(sx, sy, r, n.kind === "agent" ? gap - 12 : 22)) sc += 1e6;
          for (const seg of hotSegs) sc += segRectOverlapLen(seg[0], seg[1], seg[2], seg[3], r) * 55;
          /* nor on a point it is joined to, or on that one's date */
          if (c.under) for (const id of s.adj.get(n.id)) { const m = s.byId.get(id); if (m.kind === "memory" && ptInRect(...s.toScreen(m.x, m.y), { x: r.x, y: r.y - 26, w: bw, h: bh + 26 })) sc += 2e4; }
          for (const hr of hubRects) if (rectsOverlap(r, hr, 6)) sc += 3000;
          if (setOpen && rectsOverlap(r, setRect, 6)) sc += 6000;
          const attachLeft = sx <= r.x + r.w / 2;
          const ax = c.under ? clamp(sx, r.x + 16, r.x + r.w - 16) : attachLeft ? r.x : r.x + r.w;
          const ay = c.under ? (c.under > 0 ? r.y : r.y + r.h) : r.y + (ui.attachY || 0);
          sc += Math.hypot(ax - sx, ay - sy) * 0.35;
          if (c.id === ui.lastSlot && sc < 5e5) sc -= 220;
          if (sc < bestSc) { bestSc = sc; best = { id: c.id, r, attachLeft, ax, ay, under: c.under || 0 }; }
        }
        ui.lastSlot = best.id;
        ui.placedRect = best.r;
        return best;
      }

      let lastSel = null;
      const core = NetCore.create(pane, network, {
        layoutKey: opts.layoutKey,
        canvas: cv,
        fitPad: { top: 64, bottom: 48, left: 26, right: 26 },
        isAnimating(now) {
          return (now - anim.selT) < (SNAP_DUR + 0.04) || (now - anim.hovT) < (SNAP_DUR + 0.02);
        },
        onSelect(n, m, s) {
          anim.selT = performance.now() / 1000;
          lastSel = [n, m, s];
          pane.querySelector(".gs-none").textContent = "";
          renderCallout(n, m, s);
        },
        onHover() {
          anim.hovT = performance.now() / 1000;
        },
        onDrag(n, active) {
          calloutEl.classList.toggle("is-drag", active);
        },
        onLayerChange(s) {
          pane.dataset.byagent = s.byAgent ? "1" : "0";
          if (s.sel && s.sel.kind === "agent") renderCallout(s.sel, null, s);
          if (s.sel && s.sel.kind === "memory") {
            const adot = calloutEl.querySelector(".nd-adot");
            if (adot) {
              adot.classList.toggle("on", s.byAgent);
              adot.style.background = s.pal.agentColor(s.sel.agent);
            }
          }
        },
        onThemeChange(s) {
          pic.refreshTokens();
          if (s.sel && s.sel.kind === "memory") {
            const adot = calloutEl.querySelector(".nd-adot");
            if (adot) adot.style.background = s.pal.agentColor(s.sel.agent);
          }
        },
        pickFirst(sx, sy, s) {
          /* a large store: the agent's name stands for its buried point */
          if (!s.agentOrder) return null;
          for (const e of s.agentOrder) {
            const t = e._tile;
            if (t && sx >= t.x && sx <= t.x + t.w && sy >= t.y && sy <= t.y + t.h) return e.node;
            const r = e._rect;
            if (r && (s.drawCap ?? s.memTotal ?? s.nodes.length) > 1000 && sx >= r.x - 4 && sx <= r.x + r.w + 4 && sy >= r.y - 3 && sy <= r.y + r.h + 3) return e.node;
          }
          return null;
        },
        onDraw(ctx, s, now) {
          const pal = s.pal;
          const red = RM.matches;
          const { k, x: vx, y: vy } = s.view;
          const focus = s.hover || s.sel;
          const near = focus ? s.adj.get(focus.id) : null;
          const lit = n => focus ? (n === focus || near.has(n.id)) : (!s.search || s.hub(n) || s.search.has(n.id));

          /* the best place for a card is another one at each step of a move, so the card is away while the view moves and
             comes as a chosen point's does once it is there. It is only not seen: its button can have the keyboard */
          const away = s.move.going;
          if (away !== ui.away) {
            ui.away = away; ui.lastSlot = -1;
            calloutEl.style.opacity = away ? "0" : "";
            calloutEl.style.pointerEvents = away ? "none" : "";
            if (!away) { anim.selT = now; s.redraw(); }
          }

          /* the agents' label boxes, worked out first (the label of the memory pointed at keeps clear of them) */
          const hubRects = [];
          const many = (s.drawCap ?? s.memTotal ?? s.nodes.length) > 1000;   /* a large store: a name on a dense cloud is cut out of it, below */
          const tv = "a4";   /* trial: the tile at every count and zoom */
          rosterFor(s, tv);
          if (rosterEl.offsetParent) hubRects.push({ x: rosterEl.offsetLeft, y: rosterEl.offsetTop, w: rosterEl.offsetWidth, h: rosterEl.offsetHeight });
          /* how much of the ground under a name the cloud covers (0..1), from the points' places and sizes on the screen
             (drawn as in a large store: at least 1.3 px), not read from pixels */
          const cover = (cx, cy, w, h) => {
            const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, kk = Math.min(k, 3.5);
            let a = 0;
            for (const m of s.nodes) {
              if (m.kind !== "memory" || !s.isVis(m)) continue;
              const px = m.x * k + vx, py = m.y * k + vy;
              if (px < x0 || px > x1 || py < y0 || py > y1) continue;
              const rs = Math.max(m.r * 0.7 * kk, 1.3);
              a += Math.PI * rs * rs;
            }
            return 1 - Math.exp(-a / (w * h));
          };
          /* cover at which the cut-out look starts, and where it is whole. Set by eye on 10,000 made-up memories (2026-12-15):
             the cut-out sat well from 0.14 up (zoom 0.06 and wider); from 0.04 down (zoom 0.11, or a 5-memory agent
             between the clouds, 0.044) it read as a dark word on a pale patch and the boxed name with its point sat better */
          const CUT_LO = 0.05, CUT_HI = 0.12;
          ctx.setTransform(s.DPR, 0, 0, s.DPR, 0, 0);
          for (const entry of s.agentOrder) {
            const n = entry.node;
            const sx = n.x * k + vx, sy = n.y * k + vy;
            const R = Math.max(6, Math.round(n.r * k * 2) / 2);
            const lbl = `${entry.code} ${entry.label} · ${entry.count}`;
            ctx.font = `500 11px ${pal.font}`; ctx.letterSpacing = "0px";
            let tw = ctx.measureText(lbl).width + 14, cut = 0;
            if (many) {
              ctx.font = `700 11.5px ${pal.font}`; ctx.letterSpacing = "0.03em";
              const twCut = ctx.measureText(lbl).width + 14;
              cut = clamp((cover(sx, sy, twCut + 12, 29) - CUT_LO) / (CUT_HI - CUT_LO), 0, 1);
              tw += (twCut - tw) * cut;
            }
            n._cut = cut;   /* read by the picture: the agent's point fades out as its name is cut out */
            entry._tile = null;
            let byCut = sy - 8.5, byBox = sy + R + 6;
            const tel = tileFor(entry, tv);
            n._tileOn = !!tel;   /* read by the picture: the tile stands for the agent's point */
            if (tel) {
              entry._tile = { x: Math.round(sx - tel._cx), y: Math.round(sy - tel._cy), w: tel._w, h: tel._h };
              byCut = sy + tel._h / 2 + 3; byBox = sy + tel._h / 2 + 4;
              hubRects.push(entry._tile);
            }
            const bx = Math.round(sx - tw / 2), by = Math.round(byBox + (byCut - byBox) * cut);
            entry._sx = sx; entry._sy = sy; entry._R = R; entry._lbl = lbl;
            entry._rect = { x: bx, y: by, w: Math.ceil(tw), h: 17 };
            hubRects.push({ x: sx - R - 2, y: sy - R - 2, w: (R + 2) * 2, h: (R + 2) * 2 });
            hubRects.push(entry._rect);
          }

          ctx.letterSpacing = "0px";
          hubRects.push({ x: topEl.offsetLeft, y: topEl.offsetTop, w: topEl.offsetWidth, h: topEl.offsetHeight });

          /* where the chosen memory's readout goes */
          const placed = away ? null : solveCallout(s, hubRects);
          const avoidRects = placed ? hubRects.concat([placed.r]) : hubRects;

          /* 1. the dashboard's picture as it is (OriginalPicture) */
          pic.draw(ctx, s, {
            avoidRects,
            labelBounds: { x0: 14, x1: s.W - 14, y0: 42, y1: s.H - 50 }
          });

          /* 2. the instrument layer over it (in screen pixels) */
          ctx.setTransform(s.DPR, 0, 0, s.DPR, 0, 0);
          const selSnap = expSnap(now - anim.selT, red);
          const hovSnap = expSnap(now - anim.hovT, red);

          /* the pane's corner brackets and the ticks at the middle of its edges */
          ctx.strokeStyle = rgba(pal.line, s.dark ? 0.95 : 1);
          ctx.lineWidth = 1;
          ctx.beginPath();
          const m = 8.5, arm = 9;
          ctx.moveTo(m, m + arm); ctx.lineTo(m, m); ctx.lineTo(m + arm, m);
          ctx.moveTo(s.W - m - arm, m); ctx.lineTo(s.W - m, m); ctx.lineTo(s.W - m, m + arm);
          ctx.moveTo(m, s.H - m - arm); ctx.lineTo(m, s.H - m); ctx.lineTo(m + arm, s.H - m);
          ctx.moveTo(s.W - m - arm, s.H - m); ctx.lineTo(s.W - m, s.H - m); ctx.lineTo(s.W - m, s.H - m - arm);
          const midX = Math.round(s.W / 2) + 0.5, midY = Math.round(s.H / 2) + 0.5;
          ctx.moveTo(midX, 0); ctx.lineTo(midX, 5);
          ctx.moveTo(0, midY); ctx.lineTo(5, midY);
          ctx.moveTo(s.W - 5, midY); ctx.lineTo(s.W, midY);
          ctx.stroke();

          /* a numbered label just under each round agent point */
          for (const entry of s.agentOrder) {
            const n = entry.node;
            const r = entry._rect;
            const isLit = lit(n);
            const isAgSel = s.sel === n && !s.drag;
            const isAgHov = !s.sel && !s.drag && s.hover === n;
            ctx.save();
            const cut = n._cut || 0, base = isLit ? 1 : 0.28;
            const tel = tileEls.get(n.agent);
            if (tel && entry._tile) {
              tel.style.transform = `translate(${entry._tile.x}px, ${entry._tile.y}px)`;
              tel.style.opacity = base.toFixed(3);
              tel.classList.toggle("on", isAgSel || isAgHov);
              tel.classList.toggle("hov", isAgHov);
              const row = rowEls.get(n.agent); if (row) row.classList.toggle("on", isAgSel || isAgHov);
            }
            ctx.globalAlpha = base * cut;
            if (tel && entry._tile && tv !== "a") { ctx.restore(); continue; }   /* the name is on the tile */
            if (cut > 0.01) {
              /* the name in the ground colour, as if cut from the agent's cloud, over a glow in the colour of the
                 cloud's points: on the cloud the glow is not seen, and a letter that falls off the cloud stays readable.
                 Chosen 2026-12-15 over a box, a ring on the point, a soft shadow and a faint spaced name */
              const strong = isAgSel || focus === n, mark = isAgSel || isAgHov;
              const cx = r.x + r.w / 2, cy = r.y + r.h / 2 + 0.5;
              ctx.font = `${strong ? 800 : 700} 11.5px ${pal.font}`;
              ctx.letterSpacing = "0.03em";
              ctx.textAlign = "center"; ctx.textBaseline = "middle";
              const mx = Math.round(cx - ctx.measureText(entry._lbl).width / 2) - 11, my = Math.round(cy - 3.5);
              ctx.save(); ctx.shadowColor = pal.dotBoldCss; ctx.shadowBlur = 7 * s.DPR; ctx.fillStyle = pal.dotBoldCss;
              for (let i = 0; i < 3; i++) { ctx.fillText(entry._lbl, cx, cy); if (mark) ctx.fillRect(mx, my, 6, 6); }
              ctx.restore();
              ctx.fillStyle = rgba(pal.netGround, strong ? 1 : 0.92);
              ctx.fillText(entry._lbl, cx, cy);
              if (mark) ctx.fillRect(mx, my, 6, 6);   /* chosen or pointed at: the box's mark, cut out like the name */
              ctx.letterSpacing = "0px";
              if (cut >= 0.99) { ctx.restore(); continue; }
            }
            if (cut >= 0.99) { ctx.restore(); continue; }
            ctx.globalAlpha = base * (1 - cut);
            ctx.fillStyle = rgba(pal.netGround, 0.84);
            ctx.fillRect(r.x, r.y, r.w, r.h);

            /* the thin end brackets left and right of the label */
            const x0 = r.x + 0.5, x1 = r.x + r.w - 0.5, y0 = r.y + 0.5, y1 = r.y + r.h - 0.5;
            ctx.strokeStyle = (isAgSel || focus === n) ? rgba(pal.text, 0.78) : rgba(pal.text, 0.34);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x0 + 4, y0); ctx.lineTo(x0, y0); ctx.lineTo(x0, y1); ctx.lineTo(x0 + 4, y1);
            ctx.moveTo(x1 - 4, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y1); ctx.lineTo(x1 - 4, y1);
            ctx.stroke();

            /* the one full-strength mark (a 6x6 square) when an agent is chosen or pointed at */
            if (isAgSel || isAgHov) {
              ctx.fillStyle = pal.textCss;   /* text colour: green is kept for "never recalled" */
              ctx.fillRect(r.x - 8, Math.round(r.y + r.h / 2 - 3), 6, 6);
            }
            ctx.font = `${(isAgSel || focus === n) ? 600 : 500} 11px ${pal.font}`;
            ctx.fillStyle = (isAgSel || focus === n) ? pal.textCss : rgba(pal.text, 0.86);
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(entry._lbl, r.x + r.w / 2, r.y + r.h / 2 + 0.5);
            ctx.restore();
          }

          /* where the tracked point is (the one dragged, under the pointer or chosen; with none, the middle
             of the view). "ruler" is the X ruler along the bottom; the trials put a cross in the bottom right instead,
             inside the strip the readout already keeps clear (its lowest edge is 54 px above the bottom):
             a = a cross with the point's coordinates, b = a cross whose arms are short rulers sliding with the point,
             c = a small map of the whole network with the view's frame and a cross on the point */
          const posv = "a";
          const trackNode = s.drag || s.hover || s.sel;   /* also read below by the top right's coordinates */
          if (posv === "ruler") {
          /* the ruler along the bottom, in the network's own x, following the pan and the zoom */
          const rulerY = s.H - 42 + 0.5;
          const rx0 = 18, rx1 = s.W - 18;
          ctx.strokeStyle = rgba(pal.line, 1);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(rx0, rulerY); ctx.lineTo(rx1, rulerY);
          const stepW = niceStep(k, 76);
          const minorW = stepW / 5;
          const wMin = (rx0 - vx) / k, wMax = (rx1 - vx) / k;
          const firstMin = Math.ceil(wMin / minorW) * minorW;
          for (let w = firstMin; w <= wMax + 1e-6; w += minorW) {
            const sx = Math.round(w * k + vx) + 0.5;
            if (sx < rx0 || sx > rx1) continue;
            const isMaj = Math.abs(Math.round(w / stepW) * stepW - w) < minorW * 0.15;
            ctx.moveTo(sx, rulerY);
            ctx.lineTo(sx, rulerY + (isMaj ? 6 : 3));
          }
          ctx.stroke();

          ctx.font = `400 11px ${pal.font}`;
          ctx.fillStyle = rgba(pal.muted, 0.9);
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          const firstMaj = Math.ceil(wMin / stepW) * stepW;
          for (let w = firstMaj; w <= wMax + 1e-6; w += stepW) {
            const sx = Math.round(w * k + vx);
            if (sx < rx0 + 14 || sx > rx1 - 14) continue;
            ctx.fillText(String(Math.round(w)), sx, rulerY + 7);
          }

          /* the ruler's tracking marker (with nothing chosen, the only full-strength mint mark) */
          const trackNode = s.drag || s.hover || s.sel;
          const trackX = clamp(trackNode ? (trackNode.x * k + vx) : (s.W / 2), rx0 + 4, rx1 - 4);
          const nothingActive = !s.sel && !s.hover && !s.drag;
          ctx.fillStyle = pal.netGroundCss;
          ctx.beginPath(); ctx.arc(trackX, rulerY, 5, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = rgba(pal.text, 0.62);
          ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(trackX, rulerY, 4.5, 0, Math.PI * 2); ctx.stroke();
          if (nothingActive) {
            ctx.fillStyle = pal.mintCss;
            ctx.fillRect(Math.round(trackX - 2.5), Math.round(rulerY - 2.5), 5, 5);
          } else {
            ctx.fillStyle = pal.textCss;
            ctx.fillRect(Math.round(trackX - 1.5), Math.round(rulerY - 1.5), 3, 3);
          }

          } else {
            const pNode = s.drag || s.hover || s.sel;
            const pIdle = !s.sel && !s.hover && !s.drag;
            const tX = pNode ? pNode.x : (s.W / 2 - vx) / k, tY = pNode ? pNode.y : (s.H / 2 - vy) / k;
            /* the ruler's marker: a ring on the ground, full mint at its heart only when nothing is active */
            const posMark = (px, py) => {
              ctx.fillStyle = pal.netGroundCss;
              ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fill();
              ctx.strokeStyle = rgba(pal.text, 0.62); ctx.lineWidth = 1;
              ctx.beginPath(); ctx.arc(px, py, 4.5, 0, Math.PI * 2); ctx.stroke();
              if (pIdle) { ctx.fillStyle = pal.textCss; ctx.fillRect(Math.round(px - 2.5), Math.round(py - 2.5), 5, 5); }
              else if (neverRecalled(pNode)) {
                /* a memory never recalled: the green square, as at the left of its label */
                ctx.fillStyle = pal.mintCss; ctx.fillRect(Math.round(px - 2.5), Math.round(py - 2.5), 5, 5);
              }
              else { ctx.fillStyle = pal.textCss; ctx.fillRect(Math.round(px - 1.5), Math.round(py - 1.5), 3, 3); }
            };
            const label = (txt, x, y, align) => {
              ctx.font = `400 11px ${pal.font}`; ctx.textAlign = align; ctx.textBaseline = "middle";
              ctx.fillStyle = rgba(pal.muted, 0.9); ctx.fillText(txt, x, y);
            };
            if (posv === "a") {
              const cx = s.W - 34.5, cy = s.H - 27.5;
              ctx.strokeStyle = rgba(pal.text, 0.5); ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(cx - 15, cy); ctx.lineTo(cx - 8, cy); ctx.moveTo(cx + 8, cy); ctx.lineTo(cx + 15, cy);
              ctx.moveTo(cx, cy - 15); ctx.lineTo(cx, cy - 8); ctx.moveTo(cx, cy + 8); ctx.lineTo(cx, cy + 15);
              ctx.stroke();
              posMark(cx, cy);
              label(`x ${Math.round(tX)}   y ${Math.round(tY)}`, cx - 24, cy + 0.5, "right");
            } else if (posv === "b") {
              const cx = s.W - 110.5, cy = s.H - 27.5, ah = 52, av = 20;
              const stepW = niceStep(k, 76), minorW = stepW / 5;
              ctx.strokeStyle = rgba(pal.line, 1); ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(cx - ah, cy); ctx.lineTo(cx + ah, cy); ctx.moveTo(cx, cy - av); ctx.lineTo(cx, cy + av);
              for (let w = Math.ceil((tX - ah / k) / minorW) * minorW; w <= tX + ah / k + 1e-6; w += minorW) {
                const px = Math.round(cx + (w - tX) * k) + 0.5;
                if (Math.abs(px - cx) > ah) continue;
                const maj = Math.abs(Math.round(w / stepW) * stepW - w) < minorW * 0.15;
                ctx.moveTo(px, cy); ctx.lineTo(px, cy + (maj ? 6 : 3));
              }
              for (let w = Math.ceil((tY - av / k) / minorW) * minorW; w <= tY + av / k + 1e-6; w += minorW) {
                const py = Math.round(cy + (w - tY) * k) + 0.5;
                if (Math.abs(py - cy) > av) continue;
                const maj = Math.abs(Math.round(w / stepW) * stepW - w) < minorW * 0.15;
                ctx.moveTo(cx, py); ctx.lineTo(cx - (maj ? 6 : 3), py);
              }
              ctx.stroke();
              posMark(cx, cy);
              label(`x ${Math.round(tX)}`, cx + ah + 6, cy + 0.5, "left");
              label(`y ${Math.round(tY)}`, cx + 6, cy - av + 5, "left");
            } else {
              const fw = 72, fh = 44, fx = s.W - 18 - fw + 0.5, fy = s.H - 50 + 0.5;
              let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
              for (const n of s.nodes) { if (n.x < x0) x0 = n.x; if (n.x > x1) x1 = n.x; if (n.y < y0) y0 = n.y; if (n.y > y1) y1 = n.y; }
              if (!isFinite(x0)) { x0 = tX - 1; x1 = tX + 1; y0 = tY - 1; y1 = tY + 1; }
              const pad = 5, bw = Math.max(1e-6, x1 - x0), bh = Math.max(1e-6, y1 - y0);
              const sc = Math.min((fw - 2 * pad) / bw, (fh - 2 * pad) / bh);
              const ox = fx + (fw - bw * sc) / 2 - x0 * sc, oy = fy + (fh - bh * sc) / 2 - y0 * sc;
              const mx = v => ox + v * sc, my = v => oy + v * sc;
              ctx.save();
              ctx.beginPath(); ctx.rect(fx, fy, fw, fh); ctx.clip();
              ctx.fillStyle = rgba(pal.text, 0.28);
              for (const n of s.nodes) ctx.fillRect(Math.round(mx(n.x)), Math.round(my(n.y)), 1, 1);
              const wx0 = (0 - vx) / k, wx1 = (s.W - vx) / k, wy0 = (0 - vy) / k, wy1 = (s.H - vy) / k;
              ctx.strokeStyle = rgba(pal.text, 0.3); ctx.lineWidth = 1;
              ctx.strokeRect(Math.round(mx(wx0)) + 0.5, Math.round(my(wy0)) + 0.5, Math.round((wx1 - wx0) * sc), Math.round((wy1 - wy0) * sc));
              const px = Math.round(mx(tX)) + 0.5, py = Math.round(my(tY)) + 0.5;
              ctx.strokeStyle = rgba(pal.text, 0.55);
              ctx.beginPath(); ctx.moveTo(fx, py); ctx.lineTo(fx + fw, py); ctx.moveTo(px, fy); ctx.lineTo(px, fy + fh); ctx.stroke();
              ctx.fillStyle = pIdle ? pal.mintCss : pal.textCss;
              ctx.fillRect(Math.round(px - 1.5), Math.round(py - 1.5), 3, 3);
              ctx.restore();
              ctx.strokeStyle = rgba(pal.line, 1); ctx.lineWidth = 1;
              ctx.strokeRect(fx, fy, fw, fh);
            }
          }

          /* the chosen memory: corner brackets that close on it, and a bent leader line */
          if (s.sel && (s.sel.kind === "memory" || s.sel.kind === "agent") && (placed || away)) {
            const n = s.sel;
            const sx = n.x * k + vx, sy = n.y * k + vy;
            const isAg = n.kind === "agent";
            const half = isAg ? Math.max(6, Math.round(n.r * k * 2) / 2) + 3 : 10 + (1 - selSnap) * 8;
            if (!isAg) {
            drawRoundCorners(ctx, sx, sy, half, rgba(pal.text, 0.88), 1.15);

            /* short crossed ticks */
            const rix = Math.round(sx) + 0.5, riy = Math.round(sy) + 0.5;
            ctx.strokeStyle = rgba(pal.text, 0.45);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(rix - half - 4, riy); ctx.lineTo(rix - half - 1, riy);
            ctx.moveTo(rix + half + 1, riy); ctx.lineTo(rix + half + 4, riy);
            ctx.moveTo(rix, riy - half - 4); ctx.lineTo(rix, riy - half - 1);
            ctx.moveTo(rix, riy + half + 1); ctx.lineTo(rix, riy + half + 4);
            ctx.stroke();
            }

            /* the bent leader line (bracket end, then a 45° bend, then the horizontal base line) */
            if (placed) {
            const dir = placed.attachLeft ? 1 : -1;
            const startX = clamp(sx + dir * (half + 2), 10, s.W - 10);
            const startY = clamp(sy, 10, s.H - 10);
            const endX = placed.ax;
            const endY = placed.ay + 0.5;
            const dy = endY - startY;
            const elbowDx = clamp(Math.abs(dy) * 0.55, 8, Math.max(8, Math.abs(endX - startX) - 10));
            const midLx = startX + Math.sign(endX - startX || dir) * elbowDx;
            const v = placed.under;   /* 1: the card is under the point, -1: over it */
            const pts = v ? [[sx, sy + v * (half + 2)], [sx, placed.ay - v * Math.abs(endX - sx)], [endX, placed.ay]]
              : [[startX, startY], [midLx, endY], [endX, endY]];
            const seg1 = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
            const seg2 = Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1]);
            const totalLen = Math.max(1, seg1 + seg2);
            const drawLen = totalLen * selSnap;

            /* a readout one can see through stops the leader at its edge, so the line never runs under the words */
            const glass = calloutEl.classList.contains("mn-bg");
            if (glass) { const R = placed.r; ctx.save(); ctx.beginPath(); ctx.rect(0, 0, s.W, s.H); if (ctx.roundRect) ctx.roundRect(R.x, R.y, R.w, R.h, 12); else ctx.rect(R.x, R.y, R.w, R.h); ctx.clip("evenodd"); }
            ctx.strokeStyle = rgba(pal.text, 0.72);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(pts[0][0], pts[0][1]);
            if (drawLen <= seg1) {
              const u = drawLen / Math.max(1, seg1);
              ctx.lineTo(pts[0][0] + (pts[1][0] - pts[0][0]) * u, pts[0][1] + (pts[1][1] - pts[0][1]) * u);
            } else {
              ctx.lineTo(pts[1][0], pts[1][1]);
              const u = clamp((drawLen - seg1) / Math.max(1, seg2), 0, 1);
              ctx.lineTo(pts[1][0] + (pts[2][0] - pts[1][0]) * u, pts[1][1] + (pts[2][1] - pts[1][1]) * u);
            }
            ctx.stroke();
            if (glass) ctx.restore();

            /* place the readout, with the 0.03 s chained snap */
            if (ui.lastLeft !== placed.r.x || ui.lastTop !== placed.r.y) {
              calloutEl.style.left = placed.r.x + "px";
              calloutEl.style.top = placed.r.y + "px";
              ui.lastLeft = placed.r.x;
              ui.lastTop = placed.r.y;
            }
            const cs = expSnap(now - anim.selT - 0.03, red);
            const dx = red || v ? 0 : (1 - cs) * 5 * dir;
            calloutEl.style.transform = Math.abs(dx) > 0.05 ? `translateX(${dx.toFixed(2)}px)` : "none";
            calloutEl.style.opacity = cs < 0.999 ? (0.35 + 0.65 * cs).toFixed(3) : "1";
            }
          }

          /* the memory pointed at (the only full-strength square when nothing is chosen; ink corner brackets only while one is) */
          if (s.hover && !s.hub(s.hover) && s.hover !== s.sel && !s.drag) {
            const n = s.hover;
            const sx = n.x * k + vx, sy = n.y * k + vy;
            const half = 8.5 + (1 - hovSnap) * 5;
            drawRoundCorners(ctx, sx, sy, half, rgba(pal.text, 0.78), 1);
            if (!s.sel && (n.kind !== "memory" || neverRecalled(n))) {
              const at = s.markAt && s.markAt.n === n ? s.markAt : { x: Math.round(sx - 3), y: Math.round(sy - 3) };
              ctx.fillStyle = rgba(stateRgb(n, pal), 1);
              ctx.fillRect(at.x, at.y, 6, 6);
            }
          }

          /* while dragging: the moving cross and the only full-strength lock square */
          if (s.drag) {
            const n = s.drag;
            const sx = n.x * k + vx, sy = n.y * k + vy;
            const rix = Math.round(sx) + 0.5, riy = Math.round(sy) + 0.5;
            if (n.kind === "memory") drawRoundCorners(ctx, sx, sy, 11.5, rgba(pal.text, 0.62), 1); else {
            ctx.strokeStyle = rgba(pal.text, 0.58);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(rix - 14, riy); ctx.lineTo(rix - 6, riy);
            ctx.moveTo(rix + 6, riy); ctx.lineTo(rix + 14, riy);
            ctx.moveTo(rix, riy - 14); ctx.lineTo(rix, riy - 6);
            ctx.moveTo(rix, riy + 6); ctx.lineTo(rix, riy + 14);
            ctx.stroke();
            }
            if (neverRecalled(n)) {
              const at = s.markAt && s.markAt.n === n ? s.markAt : { x: Math.round(sx - 3), y: Math.round(sy - 3) };
              ctx.fillStyle = rgba(stateRgb(n, pal), 1);
              ctx.fillRect(at.x, at.y, 6, 6);
            }
          }

          /* the zoom readout at the top right (written to the page only when it changes); the position is shown by the cross at the bottom right */
          const zStr = `${k.toFixed(2)}×`;
          if (zStr !== ui.lastZoom) { zoomEl.textContent = zStr; ui.lastZoom = zStr; }
        }
      });

      const onGear = () => {
        const open = setEl.classList.toggle("open");
        gear.setAttribute("aria-expanded", String(open));
        core.redraw();
      };
      gear.addEventListener("click", onGear);
      gear.addEventListener("click", closeAgWin);
      calloutEl.addEventListener("click", e => {
        const act = e.target.closest("[data-mnact]"), n = core.sel;
        if (!act || !n || n.kind !== "memory") return;
        if (act.dataset.mnact === "centre") core.centre(n);
        /* the card can be drawn again meanwhile, and its button with it */
        else if (opts.onOpen) opts.onOpen(n.mem, () => calloutEl.querySelector("[data-mnact=open]"));
      });
      calloutEl.addEventListener("click", e => {
        const b = e.target.closest("[data-agact]");
        if (!b || !core.sel || core.sel.kind !== "agent") return;
        if (b.dataset.agact === "win") openAgWin(core.sel.agent);
        else if (opts.onProfile) opts.onProfile(core.sel.agent);
      });
      agWin.addEventListener("click", e => { if (e.target.closest(".ag-x")) { closeAgWin(); gear.focus(); } });
      /* Esc closes the window wherever the focus is (the app may draw its work area again and drop the focus) */
      const onEscape = e => {
        if (e.key !== "Escape" || !agWin.classList.contains("open")) return;
        const inside = agWin.contains(document.activeElement);
        closeAgWin();
        if (inside || document.activeElement === document.body) gear.focus();
      };
      document.addEventListener("keydown", onEscape);
      const onIcons = () => { cppIcons.paintAll(false); try { core.redraw(); } catch (e) { /* not made yet */ } };
      document.addEventListener("cpp-icons", onIcons);
      const layerInputs = Array.from(setEl.querySelectorAll("[data-layer]"));
      const onLayerInput = e => core.setLayer(e.target.dataset.layer, e.target.checked);
      layerInputs.forEach(inp => inp.addEventListener("change", onLayerInput));
      const byAgentInp = setEl.querySelector("[data-by-agent]");
      const onByAgent = e => core.setByAgent(e.target.checked);
      byAgentInp.addEventListener("change", onByAgent);

      pane._core = core;   /* read by the search below */
      return {
        destroy() {
          gear.removeEventListener("click", onGear);
          layerInputs.forEach(inp => inp.removeEventListener("change", onLayerInput));
          byAgentInp.removeEventListener("change", onByAgent);
          document.removeEventListener("keydown", onEscape);
          document.removeEventListener("cpp-icons", onIcons);
          core.destroy();
          pane.innerHTML = "";
        }
      };
    }
  };

  /* the system's light or dark (data-look and data-theme are not set in the app) */
  const isDark = () => {
    const r = document.documentElement, l = r.dataset.look, t = r.dataset.theme;
    if (l === 'dark' || l === 'light') return l === 'dark';
    if (t === 'dark' || t === 'light') return t === 'dark';
    return matchMedia('(prefers-color-scheme: dark)').matches;
  };

  /* each agent's mark, drawn from the app's store of marks (src/agentIconStore.ts): the pattern picked from the
     agent's name, one of the five patterns, or a picture of the user's own. The profile screen changes them. */
  const cppIcons = (() => {
    const NOTE = "";   /* which pictures and where they are kept is said once, at the top of the profile screen */
    const get = getIcon;
    const parse = (v, agent) => choiceIcon(v || "", getIcon(agent));
    const version = iconVersion;
    const image = iconImage;
    const escH = t => String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
    const paintInside = (x, R, agent, ink, icon) => paintIcon(x, R, agent, ink, icon || getIcon(agent));

    /* marks in the page (<i class="agm" data-ag data-px [data-icon]>): the same colours as the agent's point on the graph
       (the pane's agent grey, or the agent's own colours when the graph colours by agent) */
    const hsl = (h, sat, l) => `hsla(${((h % 360) + 360) % 360},${sat}%,${l}%,1)`;
    function colorsFor(agent, el) {
      const pane = el.closest(".nd-pane");
      const dark = pane ? pane.dataset.theme === "dark" : isDark();
      if (pane && pane.dataset.byagent === "1") {
        const h1 = mix01(`${agent}:h`) * 360, sat = 62 + mix01(`${agent}:s`) * 26, h2 = h1 + 50 + mix01(`${agent}:g`) * 110;
        const L = dark ? [80, 42] : [52, 30];
        return { base: hsl(h1, sat, L[0]), ink: hsl(h2, sat, L[1]) };
      }
      if (pane) {
        const cs = getComputedStyle(pane);
        const b = cs.getPropertyValue("--net-hub").trim(), i = cs.getPropertyValue("--net-hub-ink").trim();
        if (b && i) return { base: b, ink: i };
      }
      return dark ? { base: "#a2aab3", ink: "#2b3036" } : { base: "#838b96", ink: "#ffffff" };
    }
    const cache = new Map();
    function paint(el, force) {
      const agent = el.dataset.ag || "", px = +el.dataset.px || 14;
      const icon = el.dataset.icon ? parse(el.dataset.icon, agent) : get(agent);
      const col = colorsFor(agent, el);
      const ready = icon.kind === "img" ? (image(icon.src) ? 1 : 0) : 1;
      const key = `${agent}|${px}|${version(icon)}|${col.base}|${col.ink}|${ready}`;
      if (!force && el.dataset.k === key) return;
      let url = cache.get(key);
      if (!url) {
        const c = document.createElement("canvas");
        c.width = c.height = px * 2;
        const x = c.getContext("2d");
        x.scale(2, 2); x.translate(px / 2, px / 2);
        x.beginPath(); x.arc(0, 0, px / 2, 0, Math.PI * 2); x.fillStyle = col.base; x.fill();
        paintInside(x, px / 2, agent, col.ink, icon);
        url = c.toDataURL();
        cache.set(key, url);
      }
      el.style.width = el.style.height = px + "px";
      el.style.backgroundImage = `url("${url}")`;
      el.dataset.k = key;
    }
    const paintAll = force => document.querySelectorAll(".nd-pane i.agm").forEach(el => paint(el, force));

    /* the choices: automatic (from the name), the five patterns, a picture */
    const PICTURE_SVG = `<span class="ag-ph" aria-hidden="true"><svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3" y="4" width="14" height="12" rx="2"/><circle cx="7.5" cy="8.5" r="1.4"/><path d="M4.5 15l4-4 3 3 2-2 3 3"/></svg></span>`;
    function pickerInner(agent) {
      const cur = get(agent), a = escH(agent);
      const opt = (v, label, inner, on, cls = "") => `<button type="button" class="ag-opt${cls}" data-icv="${v}" aria-pressed="${on}" aria-label="${label}" title="${label}">${inner}</button>`;
      let h = opt("auto", "名前から自動設定", "自動", cur.kind === "auto", " ag-auto");
      for (const f of FIGS) h += opt("fig:" + f, FIG_NAMES[f], `<i class="agm" data-ag="${a}" data-px="22" data-icon="fig:${f}"></i>`, cur.kind === "fig" && cur.fig === f);
      h += opt("img", cur.kind === "img" ? "画像を変更" : "画像を選択", cur.kind === "img" ? `<i class="agm" data-ag="${a}" data-px="22"></i>` : PICTURE_SVG, cur.kind === "img");
      return h;
    }
    function pickerHtml(agent, label = true) {
      return `${label ? `<div class="ag-lb">アイコン</div>` : ""}<div class="ag-pick" role="group" aria-label="アイコン" data-ag="${escH(agent)}">${pickerInner(agent)}</div>`
        + `<p class="ag-note" role="status" data-ag="${escH(agent)}">${NOTE}</p>`;
    }
    return { FIGS, get, image, version, paintInside, paintAll, pickerHtml };
  })();

/** Draw the graph of `network` (the shape /api/v1/graph answers) in `pane`. `tell` gives it each memory's text and
 * recall count ({[id]: {content, recall_count}}), which take longer to read, or null when they could not be. Returns {tell, search, pick, centre, destroy}. */
export function mountGraph(pane, network, opts) {
  /* how many memories the graph draws at once; with `prio` the most recalled first (ties to the newer), without it
     the newest */
  const cap = opts.cap;
  const mems = network.nodes.filter(n => n.kind === "memory");
  const agentTotals = {}; for (const m of mems) agentTotals[m.agent] = (agentTotals[m.agent] || 0) + 1;
  const budget = cap.cap && mems.length > cap.n ? cap.n : 0;
  const net = { ...network, full: network, agentTotals, budget, prio: cap.prio, total: network.total ?? mems.length, given: mems.length };
  const mounted = NetworkDesignLeader.mount(pane, net, opts);
  /* the agent marks in the pane (the readout's, the agent card's) are painted as they appear, and again when the
     theme or the colouring by agent changes; the prototype watched the whole page for this */
  const marks = new MutationObserver(() => cppIcons.paintAll(false));
  marks.observe(pane, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-theme", "data-byagent"] });
  cppIcons.paintAll(false);
  /* the search, as the prototype's: its hits light up (the rest is dimmed, as when a point is pointed at) and the
     view moves to them. The ranking comes from the app, as memory ids, best first; the stand-in scorer is gone */
  const core = pane._core, chip = pane.querySelector(".gs-chip"), clear = chip.querySelector("button");
  const RM = matchMedia("(prefers-reduced-motion: reduce)");
  const byMem = new Map(core.nodes.filter(n => n.kind === "memory").map(n => [n.mem, n]));
  const onClear = () => { if (opts.onClear) opts.onClear(); };
  clear.addEventListener("click", onClear);
  function search(ids, q, notes = [], stay = false) {
    q = (q || "").trim();
    if (!q) { core.search = null; chip.hidden = true; core.redraw(); return; }
    const hits = ids.map(id => byMem.get(id)).filter(Boolean).slice(0, 30);
    core.search = new Set(hits.map(n => n.id)); if (!stay) core.select(null); core.hover = null;
    chip.hidden = false; chip.firstElementChild.textContent = `「${q}」の想起結果: ${hits.length}件`;
    if (notes.length) { const el = document.createElement("small"); el.className = "fsn"; el.textContent = notes.join("\n"); chip.firstElementChild.append(el); }
    if (hits.length && !stay) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const n of hits) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
      const W = core.W - 260, H = core.H - 160, k = Math.min(2.2, Math.max(0.02, Math.min(W / (x1 - x0 + 80), H / (y1 - y0 + 80))));
      const to = { k, x: 40 + W / 2 - (x0 + x1) / 2 * k, y: 80 + H / 2 - (y0 + y1) / 2 * k };
      core.move.go(() => to, 380);
    }
    core.redraw();
  }
  function pick(id) { const n = byMem.get(id); if (n) core.select(n); }
  function centre(id) {
    const n = byMem.get(id);
    if (n) return core.centre(n);
    core.select(null);
    pane.querySelector(".gs-none").textContent = WORDS.notDrawn;
  }
  return { tell: core.tell, search, pick, centre, destroy() { clear.removeEventListener("click", onClear); marks.disconnect(); mounted.destroy(); } };
}
