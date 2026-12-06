// ---------- state + config ----------
let cfg;
let API;
const state = {
  token: null,
  accounts: {}, // role -> mirror node account (HBAR balance)
  relations: {}, // role -> token relationship: balance, kyc_status, freeze_status
  transfers: [], // transaction records (carry assessed_custom_fees)
  messages: [], // HCS messages, newest first
  agent: null, // mandate, wallet, policy, catalog (from the server)
};

const VIEWS = ["home", "wallet", "merchants", "platform"];
const DEFAULT_VIEW = "home";
const SYM = "TUSD";
const DECIMALS = 2;
const $ = (id) => document.getElementById(id);

// ---------- helpers ----------
async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${url}`);
  return res.json();
}

async function postJSON(url, body) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

const fromUnits = (raw) => Number(raw || 0) / 10 ** DECIMALS;
const fmtNum = (n) => Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (n) => `${fmtNum(n)} ${SYM}`;
const fmtHbar = (tinybar) => `${(Number(tinybar) / 1e8).toFixed(2)} ℏ`;
const fmtTs = (ts) => new Date(parseFloat(ts) * 1000).toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fmtRelativeTs(ts) {
  const date = new Date(parseFloat(ts) * 1000);
  const sec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (sec < 60) return `${Math.max(sec, 0)}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return date.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function decodeMessage(m) {
  try {
    return JSON.parse(atob(m.message));
  } catch {
    return null;
  }
}

// SDK id "0.0.1@123.456" -> mirror node id "0.0.1-123-456". A transaction executed from a schedule
// shares its id with the ScheduleCreate and carries a "?scheduled" suffix.
function mirrorTxId(sdkId) {
  if (!sdkId) return null;
  const [id, flag] = String(sdkId).split("?");
  const [account, ts] = id.split("@");
  return ts ? `${account}-${ts.replace(".", "-")}${flag === "scheduled" ? "?scheduled=true" : ""}` : null;
}

const hashscanTx = (id) => `https://hashscan.io/testnet/transaction/${encodeURIComponent(String(id).split("?")[0])}`;
const txLink = (id, label = "transaction") => (id ? `<a href="${hashscanTx(id)}" target="_blank" rel="noopener">${label} ↗</a>` : "");

const ROLES = ["operator", "user", "paperline", "stackhub", "voltix"];
const roleId = (role) => (role === "operator" || role === "user" ? cfg[role] : cfg.merchants[role]);
const balanceOf = (role) => fromUnits(state.relations[role]?.balance);

const MERCHANT_NAMES = { paperline: "Paperline Office Supply", stackhub: "Stackhub Software", voltix: "Voltix Electronics" };
const merchantName = (id) => state.agent?.catalog?.merchants?.find((m) => m.id === id)?.name ?? MERCHANT_NAMES[id] ?? id;

function productLabel(id, quantity = 1) {
  const name = state.agent?.catalog?.products?.find((p) => p.id === id)?.name ?? id;
  return `${esc(name)}${Number(quantity) > 1 ? ` ×${Number(quantity)}` : ""}`;
}

// ---------- data fetch ----------
async function fetchAll() {
  setStatus("Refreshing…");
  const ids = ROLES.map(roleId);
  const [token, accounts, relations, messages, agent] = await Promise.all([
    getJSON(`${API}/tokens/${cfg.tokenId}`),
    Promise.all(ids.map((id) => (id ? getJSON(`${API}/accounts/${id}?transactions=false`).catch(() => null) : null))),
    Promise.all(ids.map((id) => (id ? getJSON(`${API}/accounts/${id}/tokens?token.id=${cfg.tokenId}`).then((r) => r.tokens?.[0] ?? null).catch(() => null) : null))),
    getJSON(`${API}/topics/${cfg.topicId}/messages?limit=100&order=desc`),
    getJSON("/api/agent/state").catch((err) => ({ enabled: !!cfg.agent, error: err.message })),
  ]);
  const msgs = messages.messages || [];

  // Each audit event names its transfer. Looking the record up by id keeps old transfers visible
  // and returns assessed_custom_fees.
  const txIds = msgs.map((m) => mirrorTxId(decodeMessage(m)?.transfer_tx)).filter(Boolean).slice(0, 25);
  const transfers = (await Promise.all(txIds.map((id) => getJSON(`${API}/transactions/${id}`).then((d) => d.transactions[0]).catch(() => null)))).filter(Boolean);

  state.token = token;
  state.accounts = Object.fromEntries(ROLES.map((r, i) => [r, accounts[i]]));
  state.relations = Object.fromEntries(ROLES.map((r, i) => [r, relations[i]]));
  state.transfers = transfers;
  state.messages = msgs;
  state.agent = agent;
  setStatus(`Live · updated ${new Date().toLocaleTimeString()}`);
}

// ---------- derived ----------
const payloads = () => state.messages.map(decodeMessage).filter(Boolean);

// Approval requests by schedule id: the resolved event does not repeat the product or the amount.
function approvalRequests() {
  const map = new Map();
  for (const p of payloads()) if (p.event === "agent_approval_requested") map.set(p.schedule_id, p);
  return map;
}

// Every payment that left the user's wallet for a merchant: the agent's purchases and the payments the user signed.
function payments() {
  const requests = approvalRequests();
  const out = [];
  for (const p of payloads()) {
    if (p.event === "agent_purchase") out.push({ kind: "agent", merchant: p.merchant, amount: Number(p.amount) || 0, product: p.product_id, quantity: p.quantity, tx: p.transfer_tx, ts: p.ts });
    if (p.event === "agent_approval_resolved" && p.result === "signed") {
      const r = requests.get(p.schedule_id);
      if (r) out.push({ kind: "signed", merchant: r.merchant, amount: Number(r.amount) || 0, product: r.product_id, quantity: r.quantity, tx: p.transfer_tx, ts: p.ts });
    }
  }
  return out;
}

function feesCollected() {
  let units = 0;
  for (const tx of state.transfers)
    for (const f of tx.assessed_custom_fees || []) if (f.token_id === cfg.tokenId && f.collector_account_id === cfg.operator) units += Number(f.amount);
  return fromUnits(units);
}

function stats() {
  const ps = payloads();
  const pays = payments();
  const sum = (xs) => xs.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  return {
    deposited: sum(ps.filter((p) => p.event === "deposit")),
    withdrawn: sum(ps.filter((p) => p.event === "withdrawal")),
    refunded: sum(ps.filter((p) => p.event === "refund")),
    paid: sum(pays),
    paidByAgent: sum(pays.filter((p) => p.kind === "agent")),
    refusals: ps.filter((p) => p.event === "agent_refused").length,
    runs: ps.filter((p) => p.event === "agent_run").length,
  };
}

// ---------- shared pieces ----------
function dial(pct, value, label) {
  const p = Math.max(0, Math.min(1, pct || 0));
  const r = 84;
  const c = 2 * Math.PI * r;
  const a = (-90 + 360 * p) * (Math.PI / 180);
  return `
    <div class="dial">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <circle cx="100" cy="100" r="${r}" class="dial-arc" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 100 100)" />
        <circle cx="${(100 + r * Math.cos(a)).toFixed(1)}" cy="${(100 + r * Math.sin(a)).toFixed(1)}" r="9" class="dial-knob" />
      </svg>
      <div class="dial-core"><span class="dial-value">${value}</span><span class="dial-label">${label}</span></div>
    </div>`;
}

const ICON = {
  up: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6v12M15 6v12"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  key: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2.5 2.5"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l7 2.5v5.5c0 4.2-2.8 7.4-7 9-4.2-1.6-7-4.8-7-9V6l7-2.5z"/></svg>',
  send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v4M12 16v4M4 12h4M16 12h4M6.5 6.5l2.5 2.5M15 15l2.5 2.5M17.5 6.5L15 9M9 15l-2.5 2.5"/></svg>',
  snow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/></svg>',
};

function feed(items, emptyText) {
  if (!items.length) return `<p class="empty">${emptyText}</p>`;
  return `<ul class="feed">${items
    .map(
      (i) => `
      <li class="feed-item">
        <span class="feed-dot ${i.tone || ""}">${ICON[i.icon] || ICON.spark}</span>
        <div class="feed-body"><div>${i.line}</div><div class="feed-meta">${i.meta}</div></div>
        <span class="feed-amt ${i.amtCls || ""}">${i.amt || ""}</span>
      </li>`,
    )
    .join("")}</ul>`;
}

// ---------- home ----------
function renderHome() {
  const s = stats();
  const m = state.agent?.mandate;
  const w = state.agent?.wallet;
  if (m?.status === "active" && w) {
    const total = Math.max(m.budget, w.budgetLeft) || 1;
    $("hero-dial").innerHTML = dial(w.budgetLeft / total, fmtNum(w.budgetLeft), `of ${fmtNum(total)} ${SYM} mandate left`);
  } else {
    $("hero-dial").innerHTML = dial(0, "—", "no active mandate");
  }
  $("hero-stat-paid").textContent = money(s.paid);
  $("hero-stat-refused").textContent = String(s.refusals);
  $("hero-stat-events").textContent = String(state.messages.length);
}

// ---------- wallet ----------
let busy = false;
let agentRunning = false;
let agentModel = "claude";
let timelineFilter = "all";
let timelineAll = false;
const TIMELINE_LIMIT = 12;

const REFUSAL = {
  MANDATE_INACTIVE: "your agent is paused or has no budget",
  MANDATE_EXPIRED: "your mandate has expired",
  MERCHANT_NOT_ALLOWED: "that merchant is not in your mandate",
  OUT_OF_STOCK: "out of stock",
  OFFER_EXPIRED: "the offer has ended",
  UNKNOWN_PRODUCT: "not in the catalog",
  INVALID_QUANTITY: "invalid quantity",
  INSUFFICIENT_BALANCE: "not enough in your wallet",
  APPROVAL_PENDING: "another payment is waiting for your signature",
  REPEATED_REFUSAL: "already refused in this run",
  AMOUNT_EXCEEDS_ALLOWANCE: "above the mandate budget, refused by the network",
  SPENDER_DOES_NOT_HAVE_ALLOWANCE: "no budget, refused by the network",
  ACCOUNT_FROZEN_FOR_TOKEN: "the merchant is frozen, refused by the network",
  ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN: "the merchant has no KYC, refused by the network",
};
const refusalText = (code) => `${REFUSAL[code] || "refused"} <span class="mono">${esc(code)}</span>`;

function triggerText(list, pol) {
  const t = { per_request: `your per-request limit (${money(pol.perRequest)})`, daily: `your daily limit (${money(pol.daily)})`, budget: "what is left of the budget" };
  return list?.length ? list.map((x) => t[x] || esc(x)).join(" and ") : "a limit";
}

const agentReady = () => !!(state.agent?.enabled && state.agent.wallet);

function unavailableText() {
  if (state.agent?.error) return `The agent state could not be read: ${esc(state.agent.error)}`;
  return "No agent account in <code>.env</code> yet. Run <code>npm run agent:create</code> and restart the server.";
}

function renderWallet() {
  $("wallet-chip").textContent = cfg.user;
  const s = stats();
  $("wallet-balance").textContent = fmtNum(balanceOf("user"));
  $("wallet-in").textContent = `+${fmtNum(s.deposited + s.refunded)}`;
  $("wallet-out").textContent = s.withdrawn ? `−${fmtNum(s.withdrawn)}` : "0.00";
  $("wallet-agent").textContent = s.paid ? `−${fmtNum(s.paid)}` : "0.00";
  renderApproval();
  renderMandate();
  renderComposer();
  renderTimeline();
}

function renderApproval() {
  const pa = agentReady() ? state.agent.wallet.pendingApproval : null;
  const card = $("approval-card");
  card.hidden = !pa;
  if (!pa) return;
  const dis = busy ? "disabled" : "";
  const mins = Math.max(0, Math.round((Date.parse(pa.expires_at) - Date.now()) / 60000));
  card.innerHTML = `
    <div class="approval-top">
      <span class="pill pill-accent">${ICON.clock} Needs your signature</span>
      <span class="feed-meta">Expires in ${mins} min</span>
    </div>
    <div class="approval-main">
      <div>
        <h2 class="approval-title">${productLabel(pa.product_id, pa.quantity)}</h2>
        <p class="card-sub">From ${esc(merchantName(pa.merchant))}. Your agent asked for this, but it is above ${triggerText(pa.triggers, state.agent.policy)}, so the agent could only prepare the payment. It executes on the network when you sign. Nothing has moved yet.</p>
      </div>
      <div class="approval-amt">${fmtNum(pa.amount)} <span>${SYM}</span></div>
    </div>
    <div class="btn-row">
      <button type="button" class="btn btn-accent btn-sm" data-decision="sign" data-schedule="${esc(pa.schedule_id)}" ${dis}>Sign and pay ${money(pa.amount)}</button>
      <button type="button" class="btn btn-sm" data-decision="decline" data-schedule="${esc(pa.schedule_id)}" ${dis}>Decline</button>
      <a class="link-quiet" href="https://hashscan.io/testnet/schedule/${esc(pa.schedule_id)}" target="_blank" rel="noopener">Schedule ${esc(pa.schedule_id)} ↗</a>
    </div>`;
}

function renderMandate() {
  const tag = $("mandate-tag");
  const body = $("mandate-body");
  const card = $("mandate-card");
  $("agent-account").textContent = state.agent?.agent || cfg.agent || "—";
  if (!agentReady()) {
    card.classList.add("is-off");
    tag.textContent = "Unavailable";
    tag.className = "tag";
    body.innerHTML = `<p class="note">${unavailableText()}</p>`;
    return;
  }

  const { mandate: m, wallet: w, policy: pol } = state.agent;
  const dis = busy ? "disabled" : "";
  const expired = m.status === "active" && m.expiresAt && Date.parse(m.expiresAt) <= Date.now();
  const active = m.status === "active" && !expired;
  card.classList.toggle("is-off", !active);
  tag.textContent = expired ? "Expired" : { active: "Active", paused: "Paused", revoked: "Revoked", none: "No mandate" }[m.status];
  tag.className = `tag ${active ? "on" : ""}`;

  let gauge;
  if (m.status === "active") {
    const total = Math.max(m.budget, w.budgetLeft) || pol.budget;
    gauge = dial(w.budgetLeft / total, fmtNum(w.budgetLeft), `of ${fmtNum(total)} ${SYM} left`);
  } else if (m.status === "paused") {
    gauge = dial(m.budget ? m.resumeBudget / m.budget : 0, fmtNum(m.resumeBudget), `${SYM} on hold`);
  } else {
    gauge = dial(0, "0", "no budget");
  }

  const btn = (act, label, accent = false, block = false) =>
    `<button type="button" class="btn btn-sm ${accent ? "btn-accent" : ""} ${block ? "btn-block" : ""}" data-act="${act}" ${dis}>${label}</button>`;
  let buttons;
  if (active && w.budgetLeft > 0) buttons = btn("pause", "Pause") + btn("revoke", "Revoke");
  else if (m.status === "active") buttons = btn("grant", `Renew ${money(pol.budget)}`, true, true) + btn("revoke", "Revoke");
  else if (m.status === "paused" && m.resumeBudget > 0) buttons = btn("resume", `Resume with ${money(m.resumeBudget)}`, true, true) + btn("revoke", "Revoke");
  else buttons = btn("grant", `Grant ${money(pol.budget)} for ${pol.validDays} days`, true, true);

  const merchants = (m.merchants?.length ? m.merchants : pol.merchants).map((id) => esc(merchantName(id))).join(", ");
  const expiry = m.expiresAt ? new Date(m.expiresAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
  const dayPct = Math.min(100, (w.spentToday / pol.daily) * 100);
  body.innerHTML = `
    <div class="budget-dial">${gauge}</div>
    <ul class="limits">
      <li><div><strong>Budget</strong><span>Held by the network as an HTS allowance. Anything above it is refused.</span></div><b>${money(pol.budget)}</b></li>
      <li><div><strong>Per request</strong><span>Above this, the agent can only ask you to sign.</span></div><b>${money(pol.perRequest)}</b></li>
      <li><div><strong>Per day</strong><span>${fmtNum(w.spentToday)} of ${fmtNum(pol.daily)} used today (UTC)</span><div class="meter"><i style="width:${dayPct.toFixed(1)}%"></i></div></div><b>${money(pol.daily)}</b></li>
      <li><div><strong>Merchants</strong><span>${merchants}. Any other payee is refused.</span></div><b>${(m.merchants?.length ? m.merchants : pol.merchants).length}</b></li>
      <li><div><strong>Expires</strong><span>After this date the agent refuses every purchase.</span></div><b>${expiry}</b></li>
    </ul>
    <div class="btn-row">${buttons}</div>`;
}

function renderComposer() {
  const ready = agentReady();
  const a = state.agent;
  const box = $("agent-form").querySelector("textarea");
  box.disabled = !ready;

  const models = ready ? a.models || [] : [];
  if (models.length && !models.find((m) => m.id === agentModel)?.available) agentModel = models.find((m) => m.available)?.id || agentModel;
  $("agent-models").innerHTML = models
    .map((m) => {
      const name = m.id === "claude" ? "Claude" : "Qwen, local";
      const title = m.available ? esc(m.label) : "Add ANTHROPIC_API_KEY to .env to use Claude";
      return `<button type="button" data-model="${m.id}" class="${m.id === agentModel ? "on" : ""}" title="${title}" ${m.available && !busy ? "" : "disabled"}>${name}</button>`;
    })
    .join("");
  $("agent-models").hidden = !models.length;

  const submit = $("agent-submit");
  submit.disabled = busy || !ready;
  submit.innerHTML = agentRunning ? "Working…" : `Ask ${ICON.send}`;

  let hint = "";
  if (!ready) hint = unavailableText();
  else if (a.wallet.pendingApproval) hint = "A payment is waiting for your signature. Until you answer it, the agent refuses new purchases.";
  else if (a.mandate.status === "paused") hint = "Your agent is paused. It will refuse purchases until you resume it.";
  else if (a.mandate.status !== "active") hint = "No mandate granted. The agent will refuse purchases until you grant one.";
  $("composer-hint").innerHTML = hint;
  $("composer-hint").hidden = !hint;
}

const fmtTime = (ms) => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function dayLabel(ms) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

// One list for everything that touched the user's wallet or the agent, newest first.
// Run events are folded into the actions they produced; a run shows on its own only if it did nothing.
function timelineItems() {
  const agentId = state.agent?.agent || cfg.agent;
  const requests = approvalRequests();
  const resolved = new Map();
  const runs = new Map();
  const acted = new Set();
  const decoded = state.messages.map((m) => ({ m, p: decodeMessage(m) })).filter(({ p }) => p);
  for (const { p } of decoded) {
    if (p.event === "agent_approval_resolved") resolved.set(p.schedule_id, p);
    if (p.event === "agent_run") runs.set(p.run_id, p);
    if (["agent_purchase", "agent_refused", "agent_approval_requested"].includes(p.event)) acted.add(p.run_id);
  }

  const items = [];
  for (const { m, p } of decoded) {
    const ts = parseFloat(m.consensus_timestamp) * 1000;
    const add = (i) => items.push({ ts, meta: [], ...i });
    const amt = Number(p.amount) || 0;

    if (p.event === "deposit") {
      add({ kinds: ["wallet"], icon: "up", tone: "on", title: "Deposit", meta: ["minted by the platform", txLink(p.transfer_tx)], amt: `+${money(amt)}`, amtCls: "pos" });
      continue;
    }
    if (p.event === "withdrawal") {
      add({ kinds: ["wallet"], icon: "down", title: "Withdrawal", meta: ["burned by the platform", txLink(p.burn_tx)], amt: `−${money(amt)}` });
      continue;
    }
    if (p.event === "refund") {
      add({ kinds: ["wallet"], icon: "up", tone: "on", title: `Refund from ${esc(merchantName(p.merchant))}`, meta: [p.reason ? esc(p.reason) : null, txLink(p.transfer_tx)], amt: `+${money(amt * 0.99)}`, amtCls: "pos" });
      continue;
    }
    if (!String(p.event).startsWith("agent_")) continue;
    if (agentId && p.agent !== agentId) continue;

    const run = p.run_id ? runs.get(p.run_id) : null;
    const by = run?.model && run.model !== "none (manual)" ? `Agent · ${esc(run.model)}` : "Agent";
    switch (p.event) {
      case "agent_mandate": {
        const what = {
          granted: { icon: "key", tone: "on", title: `You granted a mandate of ${money(p.budget)}`, note: p.expires_at ? `until ${new Date(p.expires_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : null },
          paused: { icon: "pause", title: "You paused your agent", note: "allowance set to 0" },
          revoked: { icon: "x", title: "You revoked the mandate", note: "allowance set to 0" },
        }[p.action] || { icon: "key", title: `Mandate ${esc(p.action)}` };
        add({ kinds: ["agent"], icon: what.icon, tone: what.tone, title: what.title, meta: ["You", what.note, txLink(p.tx_id)] });
        break;
      }
      case "agent_purchase":
        add({
          kinds: ["agent", "wallet"],
          icon: "spark",
          tone: "tone",
          title: `Agent bought ${productLabel(p.product_id, p.quantity)} from ${esc(merchantName(p.merchant))}`,
          meta: [by, `${money(p.budget_left)} left in the mandate`, txLink(p.transfer_tx)],
          amt: `−${money(p.amount)}`,
        });
        break;
      case "agent_approval_requested": {
        const r = resolved.get(p.schedule_id);
        const chip = r
          ? r.result === "signed" ? { text: "Signed", tone: "ok" } : { text: "Declined", tone: "mute" }
          : Date.parse(p.expires_at) <= Date.now() ? { text: "Expired", tone: "mute" } : { text: "Waiting for you", tone: "accent" };
        add({
          kinds: ["agent"],
          icon: "clock",
          tone: "tone",
          title: `Agent asked you to sign ${productLabel(p.product_id, p.quantity)}`,
          chip,
          meta: [by, `above the ${(p.triggers || []).map((t) => ({ per_request: "per-request", daily: "daily", budget: "budget" })[t] || esc(t)).join(" and ")} limit`, `<a href="https://hashscan.io/testnet/schedule/${esc(p.schedule_id)}" target="_blank" rel="noopener">schedule ↗</a>`],
          amt: money(p.amount),
          amtCls: "soft",
        });
        break;
      }
      case "agent_approval_resolved": {
        const r = requests.get(p.schedule_id);
        const what = r ? productLabel(r.product_id, r.quantity) : "the payment";
        if (p.result === "signed")
          add({ kinds: ["agent", "wallet"], icon: "check", tone: "on", title: `You signed ${what}`, meta: ["You", "the network executed the payment", txLink(p.transfer_tx)], amt: r ? `−${money(r.amount)}` : "" });
        else add({ kinds: ["agent"], icon: "x", title: `You declined ${what}`, meta: ["You", "nothing moved"] });
        break;
      }
      case "agent_refused":
        add({ kinds: ["agent"], icon: "shield", tone: "neg", title: `Refused ${productLabel(p.product_id, p.quantity)}`, meta: [by, refusalText(p.code)] });
        break;
      case "agent_run":
        if (!acted.has(p.run_id)) add({ kinds: ["agent"], icon: "spark", title: "Agent bought nothing", meta: [by, `${Number(p.tool_calls) || 0} tool calls`] });
        break;
    }
  }
  return items;
}

function renderTimeline() {
  for (const b of $("timeline-filter").querySelectorAll("button")) b.classList.toggle("on", b.dataset.filter === timelineFilter);
  const items = timelineItems().filter((i) => timelineFilter === "all" || i.kinds.includes(timelineFilter));
  if (!items.length) {
    $("timeline").innerHTML = `<p class="empty">Nothing here yet.</p>`;
    return;
  }
  const shown = timelineAll ? items : items.slice(0, TIMELINE_LIMIT);
  let html = "";
  let day = null;
  for (const i of shown) {
    const d = dayLabel(i.ts);
    if (d !== day) {
      html += `${day === null ? "" : "</ul>"}<h3 class="tl-day">${d}</h3><ul class="feed tl">`;
      day = d;
    }
    const chip = i.chip ? `<span class="pill pill-${i.chip.tone}">${i.chip.text}</span>` : "";
    html += `
      <li class="feed-item">
        <span class="feed-dot ${i.tone || ""}">${ICON[i.icon] || ICON.spark}</span>
        <div class="feed-body"><div class="tl-title">${i.title}${chip}</div><div class="feed-meta">${[fmtTime(i.ts), ...i.meta].filter(Boolean).join(" · ")}</div></div>
        <span class="feed-amt ${i.amtCls || ""}">${i.amt || ""}</span>
      </li>`;
  }
  html += "</ul>";
  if (items.length > shown.length) html += `<button type="button" class="link-btn" data-more>Show ${items.length - shown.length} earlier</button>`;
  else if (timelineAll && items.length > TIMELINE_LIMIT) html += `<button type="button" class="link-btn" data-more>Show less</button>`;
  $("timeline").innerHTML = html;
}

function runResultHtml(r) {
  const [tone, head] = { purchased: ["ok", "Bought"], approval_requested: ["accent", "Needs your signature"], nothing: ["mute", "Nothing bought"] }[r.outcome] || ["mute", "Done"];
  const lines = (r.actions || [])
    .map((x) => {
      const what = `${productLabel(x.product_id, x.quantity)}${x.merchant ? ` · ${esc(merchantName(x.merchant))}` : ""}`;
      if (x.status === "purchased") return `<li>${what} · −${money(x.amount)} · ${txLink(x.transfer_tx)}</li>`;
      if (x.status === "approval_requested") return `<li>${what} · ${money(x.amount)} is waiting for your signature</li>`;
      return `<li>${what} refused: ${refusalText(x.code)}</li>`;
    })
    .join("");
  return `
    <div class="reply">
      <div class="reply-head">
        <span class="reply-avatar">${ICON.spark}</span>
        <span class="pill pill-${tone}">${head}</span>
        <span class="feed-meta">${esc(r.model)} · ${(r.ms / 1000).toFixed(1)} s · ${r.toolCalls} tool calls</span>
      </div>
      ${r.finalText ? `<p class="reply-text">${esc(r.finalText)}</p>` : ""}
      ${lines ? `<ul class="reply-actions">${lines}</ul>` : ""}
      <div class="feed-meta">Trace sha-256 <span class="mono">${esc(String(r.traceSha256).slice(0, 12))}…</span> recorded on the audit topic</div>
    </div>`;
}

// Runs one signing action with the screen locked, then re-reads the chain. The mirror node trails
// consensus by a few seconds, so the state is read twice.
async function action(resultId, fn) {
  if (busy) return;
  busy = true;
  renderActive();
  const el = $(resultId);
  try {
    await fn(el);
    await sleep(2500);
  } catch (err) {
    el.innerHTML = `<div class="msg err">${esc(err.message)}</div>`;
  } finally {
    busy = false;
    agentRunning = false;
    await refresh();
    setTimeout(() => !busy && refresh(), 5000);
  }
}

async function refresh() {
  try {
    await fetchAll();
  } catch {
    setStatus("Mirror node unreachable");
  }
  renderActive();
}

function bindWallet() {
  const view = $("view-wallet");

  view.addEventListener("click", (e) => {
    const filter = e.target.closest("[data-filter]");
    if (filter) {
      timelineFilter = filter.dataset.filter;
      timelineAll = false;
      renderTimeline();
      return;
    }
    if (e.target.closest("[data-more]")) {
      timelineAll = !timelineAll;
      renderTimeline();
      return;
    }

    const act = e.target.closest("[data-act]");
    if (act) {
      const a = act.dataset.act;
      action("mandate-result", async (el) => {
        el.innerHTML = '<div class="msg">Signing with your key and waiting for consensus…</div>';
        const r = await postJSON("/api/agent/mandate", { action: a });
        const done = { granted: "Mandate granted.", paused: "Agent paused.", revoked: "Mandate revoked." }[r.action];
        el.innerHTML = `<div class="msg ok"><div><strong>${done}</strong> The allowance is now ${money(r.budget)}. <a href="${esc(r.hashscan)}" target="_blank" rel="noopener">transaction ↗</a></div></div>`;
      });
      return;
    }

    const dec = e.target.closest("[data-decision]");
    if (dec) {
      const { decision, schedule: scheduleId } = dec.dataset;
      action("approval-result", async (el) => {
        el.innerHTML = `<div class="msg">${decision === "sign" ? "Signing the scheduled payment with your key…" : "Recording your answer on the audit topic…"}</div>`;
        const r = await postJSON("/api/agent/approval", { scheduleId, decision });
        el.innerHTML =
          r.result === "declined"
            ? '<div class="msg"><div><strong>Declined.</strong> Nothing moved. Without your signature the payment cannot execute, and it expires on its own.</div></div>'
            : `<div class="msg ok"><div><strong>Signed.</strong> ${r.result === "already_executed" ? "The payment had already executed." : "Yours was the missing signature, so the network executed the payment."} ${r.hashscan ? `<a href="${esc(r.hashscan)}" target="_blank" rel="noopener">transaction ↗</a>` : ""}</div></div>`;
      });
      return;
    }

    const model = e.target.closest("[data-model]");
    if (model && !model.disabled) {
      agentModel = model.dataset.model;
      renderComposer();
    }
  });

  const form = $("agent-form");
  const box = form.querySelector("textarea");
  $("agent-suggest").addEventListener("click", (e) => {
    if (e.target.tagName !== "BUTTON" || box.disabled) return;
    box.value = e.target.textContent;
    box.focus();
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const instruction = box.value.trim();
    if (!instruction || busy) return;
    agentRunning = true;
    action("agent-result", async (el) => {
      el.innerHTML = `<div class="reply is-loading"><div class="reply-head"><span class="reply-avatar">${ICON.spark}</span><span class="feed-meta">Reading your wallet, the mandate and the catalog…</span></div></div>`;
      const r = await postJSON("/api/agent/run", { instruction, model: agentModel });
      el.innerHTML = runResultHtml(r);
    });
  });

  const moneyForm = $("money-form");
  moneyForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const kind = e.submitter?.dataset.money || "deposit";
    const amount = Number(new FormData(moneyForm).get("amount"));
    action("money-result", async (el) => {
      el.innerHTML = `<div class="msg">${kind === "deposit" ? "Minting and sending TUSD…" : "Returning and burning TUSD…"}</div>`;
      const r = await postJSON(`/api/${kind}`, { amount });
      el.innerHTML = `<div class="msg ok"><div><strong>${kind === "deposit" ? "Deposited" : "Withdrawn"}:</strong> ${fmtNum(r.amount)} ${SYM}. <a href="${esc(r.hashscan)}" target="_blank" rel="noopener">transaction ↗</a></div></div>`;
    });
  });

  // Keeps the approval countdown and the mandate current while the Wallet view is open.
  setInterval(async () => {
    if (busy || document.hidden || currentView() !== "wallet" || !state.agent?.enabled) return;
    try {
      const next = await getJSON("/api/agent/state");
      if (busy) return;
      state.agent = next;
      renderWallet();
    } catch {
      // keep what is on screen
    }
  }, 30000);
}

// ---------- merchants ----------
let refundMerchant = "paperline";

function renderMerchants() {
  const pays = payments();
  const refunds = payloads().filter((p) => p.event === "refund");
  const status = (role) => {
    const rel = state.relations[role];
    if (!rel) return { text: "Not associated", tone: "mute" };
    if (rel.freeze_status === "FROZEN") return { text: "Frozen", tone: "mute" };
    if (rel.kyc_status !== "GRANTED") return { text: "No KYC", tone: "mute" };
    return { text: "Can be paid", tone: "ok" };
  };
  const inMandate = new Set(state.agent?.mandate?.merchants?.length ? state.agent.mandate.merchants : state.agent?.policy?.merchants ?? []);
  const dis = busy ? "disabled" : "";

  $("merchant-cards").innerHTML = ["paperline", "stackhub", "voltix"]
    .map((id) => {
      const sales = pays.filter((p) => p.merchant === id).reduce((s, p) => s + p.amount, 0);
      const refunded = refunds.filter((p) => p.merchant === id).reduce((s, p) => s + (Number(p.amount) || 0), 0);
      const st = status(id);
      const frozen = state.relations[id]?.freeze_status === "FROZEN";
      const canFreeze = state.relations[id]?.kyc_status === "GRANTED";
      return `
        <div class="card kpi">
          <div class="kpi-label">${esc(merchantName(id))}</div>
          <div class="kpi-value">${fmtNum(balanceOf(id))} <span class="kpi-unit">${SYM}</span></div>
          <div class="kpi-hint">${money(sales)} in agent payments · ${money(refunded)} refunded</div>
          <div class="kpi-hint"><span class="pill pill-${st.tone}">${st.text}</span> ${inMandate.has(id) ? '<span class="pill pill-accent">In the mandate</span>' : '<span class="pill pill-mute">Not in the mandate</span>'}</div>
          <div class="kpi-hint mono">${esc(cfg.merchants[id] || "—")}</div>
          ${canFreeze ? `<div class="btn-row"><button type="button" class="btn btn-sm" data-freeze="${id}" data-op="${frozen ? "unfreeze" : "freeze"}" ${dis}>${ICON.snow} ${frozen ? "Unfreeze" : "Freeze"}</button></div>` : ""}
        </div>`;
    })
    .join("");

  const requests = approvalRequests();
  const items = state.messages
    .map((m) => {
      const p = decodeMessage(m) || {};
      const meta = `${fmtRelativeTs(m.consensus_timestamp)} · seq #${m.sequence_number}`;
      if (p.event === "agent_purchase")
        return { icon: "down", line: `${esc(merchantName(p.merchant))} was paid by the user's agent: ${productLabel(p.product_id, p.quantity)}`, meta: `${meta} · 1% network fee · ${txLink(p.transfer_tx)}`, amt: `+${money(p.amount * 0.99)}` };
      if (p.event === "agent_approval_resolved" && p.result === "signed") {
        const r = requests.get(p.schedule_id);
        if (!r) return null;
        return { icon: "check", tone: "on", line: `${esc(merchantName(r.merchant))} was paid, signed by the user: ${productLabel(r.product_id, r.quantity)}`, meta: `${meta} · ${txLink(p.transfer_tx)}`, amt: `+${money(r.amount * 0.99)}` };
      }
      if (p.event === "refund") return { icon: "up", line: `${esc(merchantName(p.merchant))} refunded the user${p.reason ? `: ${esc(p.reason)}` : ""}`, meta: `${meta} · ${txLink(p.transfer_tx)}`, amt: `−${money(p.amount)}` };
      if (p.event === "merchant_frozen" || p.event === "merchant_unfrozen")
        return { icon: "snow", line: `Platform ${p.event === "merchant_frozen" ? "froze" : "unfroze"} ${esc(merchantName(p.merchant))}`, meta: `${meta} · ${txLink(p.tx_id)}` };
      if (p.event === "agent_refused" && ["ACCOUNT_FROZEN_FOR_TOKEN", "ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN", "MERCHANT_NOT_ALLOWED"].includes(p.code))
        return { icon: "shield", tone: "neg", line: `Payment to ${esc(merchantName(p.merchant))} refused: ${refusalText(p.code)}`, meta };
      return null;
    })
    .filter(Boolean);
  $("merchant-activity").innerHTML = feed(items, "No payments yet.");
  for (const b of $("refund-merchant").querySelectorAll("button")) b.classList.toggle("on", b.dataset.merchant === refundMerchant);
}

function bindMerchants() {
  $("view-merchants").addEventListener("click", (e) => {
    const f = e.target.closest("[data-freeze]");
    if (f) {
      const merchant = f.dataset.freeze;
      const op = f.dataset.op;
      action("refund-result", async (el) => {
        el.innerHTML = `<div class="msg">Signing with the platform's freeze key…</div>`;
        const r = await postJSON("/api/merchant", { op, merchant });
        el.innerHTML = `<div class="msg ok"><div><strong>${esc(merchantName(merchant))} ${r.frozen ? "frozen" : "unfrozen"}.</strong> ${r.frozen ? "The agent's payments to it now fail on the network." : ""} <a href="${esc(r.hashscan)}" target="_blank" rel="noopener">transaction ↗</a></div></div>`;
      });
      return;
    }
    const pick = e.target.closest("[data-merchant]");
    if (pick) {
      refundMerchant = pick.dataset.merchant;
      renderMerchants();
    }
  });
  const form = $("refund-form");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    action("refund-result", async (el) => {
      el.innerHTML = '<div class="msg">Signing with the merchant\'s key…</div>';
      const r = await postJSON("/api/merchant", { op: "refund", merchant: refundMerchant, amount: Number(fd.get("amount")), reason: fd.get("reason") });
      el.innerHTML = `<div class="msg ok"><div><strong>Refunded ${money(r.amount)}.</strong> <a href="${esc(r.hashscan)}" target="_blank" rel="noopener">transaction ↗</a></div></div>`;
    });
  });
}

// ---------- platform ----------
function renderPlatform() {
  const t = state.token;
  const s = stats();
  const supply = fromUnits(t.total_supply);
  $("platform-kpis").innerHTML = `
    <div class="card kpi"><div class="kpi-label">TUSD in circulation</div><div class="kpi-value">${fmtNum(supply)} <span class="kpi-unit">${SYM}</span></div><div class="kpi-hint">${money(s.deposited)} minted · ${money(s.withdrawn)} burned</div></div>
    <div class="card kpi"><div class="kpi-label">Network fees collected</div><div class="kpi-value accent-text">${fmtNum(feesCollected())} <span class="kpi-unit">${SYM}</span></div><div class="kpi-hint">1% of each payment, to the treasury</div></div>
    <div class="card kpi"><div class="kpi-label">Agent runs</div><div class="kpi-value">${s.runs}</div><div class="kpi-hint">${s.refusals} refusal${s.refusals === 1 ? "" : "s"} logged</div></div>
    <div class="card kpi"><div class="kpi-label">Audit events</div><div class="kpi-value">${state.messages.length}</div><div class="kpi-hint">on topic <span class="mono">${esc(cfg.topicId)}</span></div></div>`;

  const fees = (t.custom_fees?.fractional_fees || [])
    .map((f) => `${((f.amount.numerator / f.amount.denominator) * 100).toFixed(2)}% → ${f.collector_account_id} <span class="muted">(${f.net_of_transfers ? "exclusive" : "inclusive"})</span>`)
    .join("<br />") || "none";
  const key = (k) => (t[k] ? `<span class="tag on">set</span>` : `<span class="tag">none</span>`);
  $("token-card").innerHTML = `
    <dl class="spec">
      <dt>Name</dt><dd>${esc(t.name)} (${esc(t.symbol)})</dd>
      <dt>Token ID</dt><dd class="mono">${cfg.tokenId}</dd>
      <dt>Decimals</dt><dd>${t.decimals}</dd>
      <dt>Supply</dt><dd>${fmtNum(supply)} ${SYM} · <span class="mono">${t.supply_type}</span></dd>
      <dt>Treasury</dt><dd class="mono">${t.treasury_account_id}</dd>
      <dt>Custom fees</dt><dd>${fees}</dd>
      <dt>Supply key</dt><dd>${key("supply_key")} mint on deposit, burn on withdrawal</dd>
      <dt>KYC key</dt><dd>${key("kyc_key")} only KYC-granted accounts hold TUSD</dd>
      <dt>Freeze key</dt><dd>${key("freeze_key")} stops an account instantly</dd>
      <dt>Fee schedule key</dt><dd>${key("fee_schedule_key")}</dd>
      <dt>Admin · wipe · pause</dt><dd>${key("admin_key")} ${key("wipe_key")} ${key("pause_key")} can never be added</dd>
      <dt>Audit topic</dt><dd class="mono">${cfg.topicId}</dd>
    </dl>`;

  const ROLE_LABEL = {
    operator: ["Platform", "issuer · treasury · fee collector"],
    user: ["User", "principal of the mandate"],
    paperline: ["Paperline", "merchant"],
    stackhub: ["Stackhub", "merchant"],
    voltix: ["Voltix", "merchant, no KYC on purpose"],
  };
  const agentRow = cfg.agent
    ? `<div class="card account"><div><h3>Agent</h3><p class="feed-meta"><span class="mono">${cfg.agent}</span> · spender under the mandate · never associated with TUSD</p></div><div class="account-bal"><div><strong>—</strong></div><div class="feed-meta">cannot hold TUSD</div></div></div>`
    : "";
  $("accounts").innerHTML =
    ROLES.map((r) => {
      const rel = state.relations[r];
      const acc = state.accounts[r];
      const flags = rel ? `${rel.kyc_status === "GRANTED" ? "KYC" : rel.kyc_status === "REVOKED" ? "no KYC" : rel.kyc_status === "NOT_APPLICABLE" ? "" : "no KYC"}${rel.freeze_status === "FROZEN" ? " · frozen" : ""}` : "not associated";
      return `
        <div class="card account">
          <div>
            <h3>${ROLE_LABEL[r][0]}</h3>
            <p class="feed-meta"><span class="mono">${esc(roleId(r) || "—")}</span> · ${ROLE_LABEL[r][1]}${flags ? ` · ${flags}` : ""}</p>
          </div>
          <div class="account-bal">
            <div><strong>${fmtNum(balanceOf(r))}</strong> ${SYM}</div>
            <div class="feed-meta">${acc ? fmtHbar(acc.balance.balance) : "—"}</div>
          </div>
        </div>`;
    }).join("") + agentRow;

  $("transfers").innerHTML = state.transfers.length
    ? `<table>
        <thead><tr><th>Consensus timestamp</th><th>Token movements</th><th>Assessed custom fees</th></tr></thead>
        <tbody>${state.transfers
          .map((tx) => {
            const moves =
              (tx.token_transfers || [])
                .filter((x) => x.token_id === cfg.tokenId)
                .map((x) => `<div><span class="mono">${x.account}</span> <strong class="${Number(x.amount) >= 0 ? "pos" : ""}">${Number(x.amount) >= 0 ? "+" : "−"}${fmtNum(fromUnits(Math.abs(Number(x.amount))))}</strong>${x.is_approval ? ' <span class="tag">allowance</span>' : ""}</div>`)
                .join("") || `<span class="muted">no ${SYM} movement</span>`;
            const fees =
              (tx.assessed_custom_fees || [])
                .map((f) => `<div><strong>${money(fromUnits(f.amount))}</strong> → <span class="mono">${f.collector_account_id}</span><div class="feed-meta">effective payer: ${(f.effective_payer_account_ids || []).join(", ") || "—"}</div></div>`)
                .join("") || '<span class="muted">none (treasury exemption)</span>';
            return `<tr><td class="mono">${fmtTs(tx.consensus_timestamp)}</td><td>${moves}</td><td>${fees}</td></tr>`;
          })
          .join("")}</tbody>
      </table>`
    : '<p class="empty">No transfers yet.</p>';

  $("topic-messages").innerHTML = state.messages.length
    ? `<table>
        <thead><tr><th>Seq</th><th>Consensus timestamp</th><th>Payload</th></tr></thead>
        <tbody>${state.messages
          .map((m) => {
            const p = decodeMessage(m);
            const body = p ? `<span class="tag ${String(p.event).startsWith("agent_") ? "on" : ""}">${esc(p.event || "event")}</span><pre>${esc(JSON.stringify(p, null, 2))}</pre>` : '<span class="muted">(not JSON)</span>';
            return `<tr><td class="mono">#${m.sequence_number}</td><td class="mono">${fmtTs(m.consensus_timestamp)}</td><td>${body}</td></tr>`;
          })
          .join("")}</tbody>
      </table>`
    : '<p class="empty">No messages yet.</p>';
}

// ---------- router ----------
function currentView() {
  const hash = location.hash.replace("#", "");
  return VIEWS.includes(hash) ? hash : DEFAULT_VIEW;
}

function renderActive() {
  if (!state.token) return;
  const view = currentView();
  if (view === "home") renderHome();
  else if (view === "wallet") renderWallet();
  else if (view === "merchants") renderMerchants();
  else renderPlatform();
}

function applyRoute() {
  const view = currentView();
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
  for (const n of document.querySelectorAll(".nav-item")) n.classList.toggle("active", n.dataset.view === view);
  renderActive();
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", applyRoute);

// ---------- chrome ----------
function setStatus(text) {
  $("status-text").textContent = text;
}

// ---------- boot ----------
async function main() {
  try {
    cfg = await getJSON("/api/config");
  } catch {
    setStatus("Server not running");
    document.querySelector("main").innerHTML =
      '<section class="block"><h2 class="block-title">Start the server</h2><p class="block-lead">This dashboard signs on Hedera testnet through a local server. Run <code>npm run setup</code> once, then <code>npm run web</code>, and open <code>http://localhost:7373</code>.</p></section>';
    return;
  }
  API = `${cfg.mirrorNode}/api/v1`;
  $("hashscan-link").href = `https://hashscan.io/testnet/token/${cfg.tokenId}`;
  $("mirror-url").textContent = cfg.mirrorNode;
  bindWallet();
  bindMerchants();
  if (!location.hash) history.replaceState(null, "", `#${DEFAULT_VIEW}`);
  try {
    await fetchAll();
  } catch (err) {
    setStatus("Mirror node unreachable");
    throw err;
  }
  applyRoute();
}

main();
