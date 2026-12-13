/* ============================================================
   Suhoor Circle
   A pod of friends wakes each other for suhoor, shares iftar,
   and finishes the Quran together.
   ============================================================ */

/* ---------- constants ---------- */
const SUHOOR_WINDOW_MIN = 90;   // window opens this long before fajr
const NUDGE_AFTER_MIN   = 20;   // surface non-responders this far into window
const RAMADAN_HIJRI     = { month: 9, year: 1448 }; // Ramadan 1448 ≈ Feb 2027
const LS = "suhoor-circle/v1";

/* ---------- tiny helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const el = (h) => { const t = document.createElement("template"); t.innerHTML = h.trim(); return t.content.firstElementChild; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const uid = () => Math.random().toString(36).slice(2, 10);
const code6 = () => { const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return Array.from({length:6}, () => A[Math.floor(Math.random()*A.length)]).join(""); };
const initials = (n) => (n || "?").trim().split(/\s+/).slice(0,2).map(w => w[0]).join("").toUpperCase();

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 2600);
}

/* parse "04:58" (today) into a Date */
function todayAt(hhmm, base = new Date()) {
  const [h, m] = String(hhmm).split(":").map(Number);
  const d = new Date(base);
  d.setHours(h, m, 0, 0);
  return d;
}
function fmtClock(ms) {
  if (ms <= 0) return "00:00";
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/* ============================================================
   STORE — local (demo) or Supabase (live)
   Same async interface either way, so the UI never branches.
   ============================================================ */

const LIVE = Boolean(window.SUPABASE_URL && window.SUPABASE_ANON_KEY);
let sb = null;
if (LIVE && window.supabase) {
  sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);
}

const LocalStore = {
  mode: "demo",
  _db: null,
  _load() {
    if (this._db) return this._db;
    const raw = localStorage.getItem(LS);
    this._db = raw ? JSON.parse(raw) : { users: [], pods: [], checkins: [], iftars: [], juz: [] };
    return this._db;
  },
  _save() { localStorage.setItem(LS, JSON.stringify(this._db)); },

  async createPod(name, user) {
    const db = this._load();
    const pod = { id: uid(), name, join_code: code6(), created_at: Date.now() };
    db.pods.push(pod);
    user.pod_id = pod.id;
    if (!db.users.find(u => u.id === user.id)) db.users.push(user);
    this._save();
    return pod;
  },
  async joinPod(code, user) {
    const db = this._load();
    const pod = db.pods.find(p => p.join_code === code.toUpperCase().trim());
    if (!pod) throw new Error("No pod with that code.");
    user.pod_id = pod.id;
    if (!db.users.find(u => u.id === user.id)) db.users.push(user);
    this._save();
    return pod;
  },
  async getPod(id) { return this._load().pods.find(p => p.id === id) || null; },
  async members(podId) {
    return this._load().users.filter(u => u.pod_id === podId)
      .sort((a, b) => (a.created_at || 0) - (b.created_at || 0));
  },
  async checkins(podId, day) {
    return this._load().checkins.filter(c => c.pod_id === podId && c.ramadan_day === day);
  },
  async allCheckins(podId) { return this._load().checkins.filter(c => c.pod_id === podId); },
  async checkIn(podId, userId, day, status = "up") {
    const db = this._load();
    const seen = db.checkins.find(c => c.pod_id === podId && c.user_id === userId && c.ramadan_day === day);
    if (seen) { seen.status = status; } else {
      db.checkins.push({ id: uid(), pod_id: podId, user_id: userId, ramadan_day: day, status, created_at: Date.now() });
    }
    this._save();
  },
  async iftars(podId, day) {
    return this._load().iftars.filter(i => i.pod_id === podId && i.ramadan_day >= day)
      .sort((a, b) => a.ramadan_day - b.ramadan_day);
  },
  async addIftar(row) { const db = this._load(); db.iftars.push({ id: uid(), ...row }); this._save(); },
  async claimSeat(id) {
    const db = this._load();
    const p = db.iftars.find(i => i.id === id);
    if (p && p.seats_taken < p.seats_total) { p.seats_taken++; this._save(); }
  },
  async juz(podId) { return this._load().juz.filter(j => j.pod_id === podId); },
  async claimJuz(podId, userId, n) {
    const db = this._load();
    const seen = db.juz.find(j => j.pod_id === podId && j.juz_number === n);
    if (seen && seen.user_id !== userId) throw new Error("Already claimed.");
    if (seen && seen.user_id === userId) {
      if (seen.completed_at) db.juz = db.juz.filter(j => j !== seen);
      else seen.completed_at = Date.now();
    } else {
      db.juz.push({ id: uid(), pod_id: podId, user_id: userId, juz_number: n, completed_at: null });
    }
    this._save();
  },
};

const SupaStore = {
  mode: "live",
  async createPod(name, user) {
    const { data: pod, error } = await sb.from("pods").insert({ name, join_code: code6() }).select().single();
    if (error) throw error;
    await this._upsertUser({ ...user, pod_id: pod.id });
    return pod;
  },
  async joinPod(code, user) {
    const { data: pod, error } = await sb.from("pods").select().eq("join_code", code.toUpperCase().trim()).maybeSingle();
    if (error) throw error;
    if (!pod) throw new Error("No pod with that code.");
    await this._upsertUser({ ...user, pod_id: pod.id });
    return pod;
  },
  async _upsertUser(u) {
    const { error } = await sb.from("users").upsert({
      id: u.id, name: u.name, phone: u.phone || null,
      lat: u.lat, lng: u.lng, city: u.city || null, pod_id: u.pod_id,
    });
    if (error) throw error;
  },
  async getPod(id) { const { data } = await sb.from("pods").select().eq("id", id).maybeSingle(); return data; },
  async members(podId) {
    const { data } = await sb.from("users").select().eq("pod_id", podId).order("created_at");
    return data || [];
  },
  async checkins(podId, day) {
    const { data } = await sb.from("checkins").select().eq("pod_id", podId).eq("ramadan_day", day);
    return data || [];
  },
  async allCheckins(podId) {
    const { data } = await sb.from("checkins").select().eq("pod_id", podId);
    return data || [];
  },
  async checkIn(podId, userId, day, status = "up") {
    const { error } = await sb.from("checkins")
      .upsert({ pod_id: podId, user_id: userId, ramadan_day: day, status }, { onConflict: "pod_id,user_id,ramadan_day" });
    if (error) throw error;
  },
  async iftars(podId, day) {
    const { data } = await sb.from("iftar_posts").select().eq("pod_id", podId).gte("ramadan_day", day).order("ramadan_day");
    return data || [];
  },
  async addIftar(row) { const { error } = await sb.from("iftar_posts").insert(row); if (error) throw error; },
  async claimSeat(id) { const { error } = await sb.rpc("claim_seat", { post_id: id }); if (error) throw error; },
  async juz(podId) { const { data } = await sb.from("juz_claims").select().eq("pod_id", podId); return data || []; },
  async claimJuz(podId, userId, n) {
    const { data: seen } = await sb.from("juz_claims").select().eq("pod_id", podId).eq("juz_number", n).maybeSingle();
    if (seen && seen.user_id !== userId) throw new Error("Already claimed.");
    if (seen && seen.completed_at) { await sb.from("juz_claims").delete().eq("id", seen.id); return; }
    if (seen) { await sb.from("juz_claims").update({ completed_at: new Date().toISOString() }).eq("id", seen.id); return; }
    await sb.from("juz_claims").insert({ pod_id: podId, user_id: userId, juz_number: n });
  },
};

const store = LIVE ? SupaStore : LocalStore;

/* ============================================================
   PRAYER TIMES — Aladhan, cached. Falls back to sane defaults.
   ============================================================ */

const Times = {
  cache: null,
  fallback: { Fajr: "05:12", Maghrib: "17:48", Isha: "19:05" },

  async load(lat, lng) {
    const key = `${LS}/times/${lat.toFixed(2)},${lng.toFixed(2)}`;
    const hit = localStorage.getItem(key);
    if (hit) { this.cache = JSON.parse(hit); return this.cache; }
    try {
      const url = `https://api.aladhan.com/v1/hijriCalendar?latitude=${lat}&longitude=${lng}` +
                  `&method=2&month=${RAMADAN_HIJRI.month}&year=${RAMADAN_HIJRI.year}`;
      const res = await fetch(url);
      const json = await res.json();
      if (!json.data || !json.data.length) throw new Error("no data");
      this.cache = json.data.map(d => ({
        day: Number(d.date.hijri.day),
        gregorian: d.date.gregorian.date,
        fajr: d.timings.Fajr.slice(0, 5),
        maghrib: d.timings.Maghrib.slice(0, 5),
      }));
      localStorage.setItem(key, JSON.stringify(this.cache));
    } catch (e) {
      this.cache = null;
    }
    return this.cache;
  },

  forDay(day) {
    if (this.cache) {
      const row = this.cache.find(r => r.day === day);
      if (row) return { fajr: row.fajr, maghrib: row.maghrib };
    }
    return { fajr: this.fallback.Fajr, maghrib: this.fallback.Maghrib };
  },
};

/* Which Ramadan day are we on?
   Before Ramadan starts the app runs in preview on day 1, so the demo
   always has something to show. */
function ramadanDay() {
  if (Times.cache) {
    const today = new Date();
    const g = `${pad(today.getDate())}-${pad(today.getMonth() + 1)}-${today.getFullYear()}`;
    const row = Times.cache.find(r => r.gregorian === g);
    if (row) return row.day;
  }
  const saved = Number(localStorage.getItem(`${LS}/previewDay`));
  return saved && saved >= 1 && saved <= 30 ? saved : 4;
}

/* ============================================================
   APP STATE
   ============================================================ */

const state = {
  me: null, pod: null, members: [], checkins: [], iftars: [], juz: [],
  day: 4, tab: "tonight", poll: null, tick: null,
  previewWindow: localStorage.getItem(`${LS}/previewWindow`) === "1",
};

function saveMe() { localStorage.setItem(`${LS}/me`, JSON.stringify(state.me)); }
function loadMe() {
  const raw = localStorage.getItem(`${LS}/me`);
  return raw ? JSON.parse(raw) : null;
}

/* Where "tonight" sits against the suhoor window */
function windowPhase() {
  const t = Times.forDay(state.day);
  const fajr = todayAt(t.fajr);
  const opens = new Date(fajr.getTime() - SUHOOR_WINDOW_MIN * 60000);
  const nudgeAt = new Date(opens.getTime() + NUDGE_AFTER_MIN * 60000);
  let now = new Date();
  // Demo aid: pretend we are 35 minutes into the suhoor window, so the
  // check-in and call-them states are visible at any hour of the day.
  if (state.previewWindow) now = new Date(opens.getTime() + 35 * 60000);
  let phase = "before";
  if (now >= fajr) phase = "closed";
  else if (now >= opens) phase = "open";
  return { phase, fajr, opens, nudgeAt, now, maghrib: todayAt(t.maghrib), nudging: now >= nudgeAt && now < fajr };
}

/* Pod streak: consecutive days where every member checked in */
function podStreak(all) {
  const size = state.members.length || 1;
  let streak = 0;
  // Tonight isn't over, so the streak counts completed nights only —
  // unless everyone is already up, in which case tonight counts too.
  const tonightDone = all.filter(c => c.ramadan_day === state.day && c.status === "up").length >= size;
  for (let d = tonightDone ? state.day : state.day - 1; d >= 1; d--) {
    const ups = all.filter(c => c.ramadan_day === d && c.status === "up").length;
    if (ups >= size && size > 0) streak++; else break;
  }
  return streak;
}

function whoseTurn() {
  if (!state.members.length) return null;
  return state.members[(state.day - 1) % state.members.length];
}

/* ============================================================
   DATA REFRESH
   ============================================================ */

async function refresh() {
  if (!state.pod) return;
  const [members, checkins, iftars, juz] = await Promise.all([
    store.members(state.pod.id),
    store.allCheckins(state.pod.id),
    store.iftars(state.pod.id, state.day),
    store.juz(state.pod.id),
  ]);
  state.members = members; state.checkins = checkins;
  state.iftars = iftars; state.juz = juz;
  render();
}

/* ============================================================
   VIEWS
   ============================================================ */

function render() {
  const app = $("#app");
  const bar = $("#tabbar");
  if (!state.me || !state.pod) { bar.hidden = true; app.innerHTML = ""; app.append(viewOnboard()); return; }
  bar.hidden = false;
  [...bar.querySelectorAll(".tab")].forEach(t => t.classList.toggle("active", t.dataset.tab === state.tab));
  app.innerHTML = "";
  app.append({ tonight: viewTonight, iftar: viewIftar, khatm: viewKhatm, pod: viewPod }[state.tab]());
}

/* ---------- onboarding ---------- */
function viewOnboard() {
  const wrap = el(`<div></div>`);
  wrap.append(el(`
    <div class="welcome">
      <img src="assets/motif.svg" alt="" />
      <h1>Suhoor Circle</h1>
      <p>Ramadan, kept together — for students living away from family.</p>
    </div>`));

  if (!LIVE) wrap.append(el(`<div class="demo-note"><b>Demo mode.</b> Everything works and saves on this device. Add Supabase keys in <code>config.js</code> to share a pod across real phones.</div>`));

  const form = el(`
    <div class="card">
      <p class="eyebrow">Your details</p>
      <label for="n">Name</label>
      <input id="n" placeholder="Aisha" autocomplete="name" />
      <label for="p">Phone — so your pod can call you awake</label>
      <input id="p" type="tel" placeholder="+1 555 014 2200" autocomplete="tel" />
      <label for="c">City — for your prayer times</label>
      <input id="c" placeholder="Boston" />
      <div class="rule"><span>then</span></div>
      <button class="btn" id="create">Start a pod</button>
      <div style="height:10px"></div>
      <div class="field-row">
        <input id="code" placeholder="Join code" maxlength="6" style="text-transform:uppercase" />
        <button class="btn ghost" id="join" style="width:auto;padding-inline:22px">Join</button>
      </div>
    </div>`);

  const gather = () => {
    const name = $("#n", form).value.trim();
    if (!name) { toast("Your name, first."); return null; }
    return {
      id: state.me?.id || uid(),
      name,
      phone: $("#p", form).value.trim(),
      city: $("#c", form).value.trim() || "Boston",
      lat: 42.36, lng: -71.06,
      created_at: Date.now(),
    };
  };

  const begin = async (user, pod) => {
    state.me = user; state.pod = pod; saveMe();
    localStorage.setItem(`${LS}/pod`, pod.id);
    await Times.load(user.lat, user.lng);
    state.day = ramadanDay();
    await refresh();
    startTimers();
    toast(`Pod code: ${pod.join_code}`);
  };

  $("#create", form).onclick = async () => {
    const u = gather(); if (!u) return;
    try {
      if (!LIVE) seedDemoPod(u);
      const pod = await store.createPod(`${u.name}'s circle`, u);
      if (!LIVE) await attachDemoMembers(pod, u);
      await begin(u, pod);
    } catch (e) { toast(e.message || "Could not create the pod."); }
  };
  $("#join", form).onclick = async () => {
    const u = gather(); if (!u) return;
    const code = $("#code", form).value.trim();
    if (!code) { toast("Enter a join code."); return; }
    try { const pod = await store.joinPod(code, u); await begin(u, pod); }
    catch (e) { toast(e.message || "Could not join."); }
  };

  wrap.append(form);
  return wrap;
}

/* ---------- tonight ---------- */
function viewTonight() {
  const wrap = el(`<div></div>`);
  const w = windowPhase();
  const today = state.checkins.filter(c => c.ramadan_day === state.day);
  const mine = today.find(c => c.user_id === state.me.id);

  let eyebrow, clockLabel, target;
  if (w.phase === "before") { eyebrow = `Ramadan · Night ${state.day}`; clockLabel = "Suhoor window opens in"; target = w.opens; }
  else if (w.phase === "open") { eyebrow = `The circle is awake`; clockLabel = "Until fajr"; target = state.previewWindow ? new Date(Date.now() + (w.fajr - w.now)) : w.fajr; }
  else { eyebrow = `Ramadan · Day ${state.day}`; clockLabel = "Iftar in"; target = w.maghrib; }

  const hero = el(`
    <div class="card hero framed">
      <div class="frame-in">
        <p class="eyebrow">${esc(eyebrow)}</p>
        <p class="muted tiny" style="margin:0">${esc(clockLabel)}</p>
        <div class="clock" id="clock">—</div>
        <div class="timesrow">
          <div class="timecell"><b>${esc(Times.forDay(state.day).fajr)}</b><span>Fajr</span></div>
          <div class="timecell"><b>${esc(Times.forDay(state.day).maghrib)}</b><span>Maghrib</span></div>
          <div class="timecell"><b>${state.members.length}</b><span>In the pod</span></div>
        </div>
      </div>
    </div>`);
  hero.dataset.target = target.getTime();
  wrap.append(hero);

  if (w.phase === "open" && !mine) {
    const b = el(`<button class="btn big gold">I'm up — alhamdulillah</button>`);
    b.onclick = async () => {
      await store.checkIn(state.pod.id, state.me.id, state.day, "up");
      toast("Your pod can see you're awake.");
      refresh();
    };
    wrap.append(b);
  } else if (mine) {
    wrap.append(el(`<div class="card" style="text-align:center;padding:14px"><span class="status up">✓ You checked in tonight</span></div>`));
  } else {
    wrap.append(el(`<div class="card" style="text-align:center;padding:14px"><span class="muted tiny">Check-in opens ${SUHOOR_WINDOW_MIN} minutes before fajr.</span></div>`));
  }

  const turn = whoseTurn();
  const roster = el(`<div class="card"><p class="eyebrow">The circle tonight</p></div>`);
  state.members.forEach(m => {
    const c = today.find(x => x.user_id === m.id);
    const up = c && c.status === "up";
    const late = !up && w.nudging;
    const row = el(`
      <div class="member">
        <div class="avatar ${up ? "up" : (w.phase === "closed" && !up ? "missed" : "")}">${esc(initials(m.name))}</div>
        <div class="member-main">
          <b>${esc(m.name)}${m.id === state.me.id ? " (you)" : ""}</b>${turn && turn.id === m.id ? '<span class="turn-chip">waking tonight</span>' : ""}
          <div class="status ${up ? "up" : late ? "late" : "asleep"}">${up ? "Awake" : late ? "Not up yet — call them" : "Asleep"}</div>
        </div>
      </div>`);
    if (late && m.id !== state.me.id && m.phone) {
      const call = el(`<a class="btn-sm call" href="tel:${esc(m.phone)}">Call</a>`);
      row.append(call);
    }
    roster.append(row);
  });

  const streak = podStreak(state.checkins);
  roster.append(el(`
    <div class="streak">
      <div><div class="eyebrow" style="margin:0">Pod streak</div><span class="tiny muted">nights everyone made it</span></div>
      <b>${streak}</b>
    </div>`));
  wrap.append(roster);
  return wrap;
}

/* ---------- iftar ---------- */
function viewIftar() {
  const wrap = el(`<div></div>`);
  wrap.append(el(`<div class="rule"><span>Iftar table</span></div>`));

  const form = el(`
    <div class="card">
      <p class="eyebrow">Hosting tonight?</p>
      <label for="pl">Where</label>
      <input id="pl" placeholder="My apartment, 14 Pearl St" />
      <div class="field-row">
        <div><label for="tm">Time</label><input id="tm" placeholder="${esc(Times.forDay(state.day).maghrib)}" /></div>
        <div><label for="st">Seats</label><input id="st" type="number" min="1" max="20" value="4" /></div>
      </div>
      <div style="height:14px"></div>
      <button class="btn olive" id="host">Open my table</button>
    </div>`);
  $("#host", form).onclick = async () => {
    const place = $("#pl", form).value.trim();
    if (!place) { toast("Where are you hosting?"); return; }
    await store.addIftar({
      pod_id: state.pod.id, host_user_id: state.me.id, ramadan_day: state.day,
      place, time: $("#tm", form).value.trim() || Times.forDay(state.day).maghrib,
      seats_total: Number($("#st", form).value) || 4, seats_taken: 0,
    });
    toast("Your table is open.");
    refresh();
  };
  wrap.append(form);

  const list = el(`<div class="card"><p class="eyebrow">Open tables</p></div>`);
  if (!state.iftars.length) list.append(el(`<p class="empty">No one has opened a table yet.<br/>Be the one who does.</p>`));
  state.iftars.forEach(p => {
    const host = state.members.find(m => m.id === p.host_user_id);
    const free = p.seats_total - p.seats_taken;
    const post = el(`
      <div class="post">
        <h3 class="display">${esc(p.place)}</h3>
        <div class="tiny muted">Night ${p.ramadan_day} · ${esc(p.time)} · ${esc(host ? host.name : "someone")}</div>
        <div class="seats">${Array.from({length:p.seats_total}, (_,i) => `<i class="seat ${i < p.seats_taken ? "taken" : ""}"></i>`).join("")}</div>
        <div class="tiny muted">${free > 0 ? `${free} seat${free===1?"":"s"} left` : "Full"}</div>
      </div>`);
    if (free > 0 && p.host_user_id !== state.me.id) {
      const b = el(`<button class="btn-sm" style="margin-top:8px">Take a seat</button>`);
      b.onclick = async () => { await store.claimSeat(p.id); toast("Seat saved for you."); refresh(); };
      post.append(b);
    }
    list.append(post);
  });
  wrap.append(list);
  return wrap;
}

/* ---------- khatm ---------- */
function viewKhatm() {
  const wrap = el(`<div></div>`);
  const done = state.juz.filter(j => j.completed_at).length;
  const pct = Math.round((done / 30) * 100);

  wrap.append(el(`
    <div class="card framed">
      <div class="frame-in">
        <p class="eyebrow">Khatm together</p>
        <h2 class="display" style="font-size:1.8rem">${done} of 30 juz complete</h2>
        <div class="progress"><i style="width:${pct}%"></i></div>
        <p class="tiny muted" style="margin:4px 0 0">Claim a juz, read it, tap again to mark it done.</p>
      </div>
    </div>`));

  const grid = el(`<div class="card"><div class="juz-grid"></div></div>`);
  const g = $(".juz-grid", grid);
  for (let n = 1; n <= 30; n++) {
    const claim = state.juz.find(j => j.juz_number === n);
    const mine = claim && claim.user_id === state.me.id;
    const cls = claim ? (claim.completed_at ? "done" : mine ? "mine" : "taken") : "";
    const b = el(`<button class="juz ${cls}">${n}</button>`);
    b.onclick = async () => {
      try { await store.claimJuz(state.pod.id, state.me.id, n); refresh(); }
      catch (e) { toast(e.message); }
    };
    g.append(b);
  }
  wrap.append(grid);

  const by = el(`<div class="card"><p class="eyebrow">Who's reading what</p></div>`);
  let any = false;
  state.members.forEach(m => {
    const mj = state.juz.filter(j => j.user_id === m.id);
    if (!mj.length) return;
    any = true;
    by.append(el(`
      <div class="member">
        <div class="avatar">${esc(initials(m.name))}</div>
        <div class="member-main"><b>${esc(m.name)}</b>
          <div class="status asleep">Juz ${mj.map(j => j.juz_number).sort((a,b)=>a-b).join(", ")}</div>
        </div>
      </div>`));
  });
  if (!any) by.append(el(`<p class="empty">No juz claimed yet.</p>`));
  wrap.append(by);
  return wrap;
}

/* ---------- pod ---------- */
function viewPod() {
  const wrap = el(`<div></div>`);
  wrap.append(el(`
    <div class="card framed">
      <div class="frame-in" style="text-align:center">
        <p class="eyebrow">Invite to ${esc(state.pod.name)}</p>
        <div class="code-box">${esc(state.pod.join_code)}</div>
        <p class="tiny muted" style="margin-top:10px">Friends enter this code to join your circle.</p>
      </div>
    </div>`));

  const list = el(`<div class="card"><p class="eyebrow">Members</p></div>`);
  state.members.forEach(m => list.append(el(`
    <div class="member">
      <div class="avatar">${esc(initials(m.name))}</div>
      <div class="member-main"><b>${esc(m.name)}</b>
        <div class="status asleep">${esc(m.city || "—")}${m.phone ? " · " + esc(m.phone) : ""}</div>
      </div>
    </div>`)));
  wrap.append(list);

  const tools = el(`
    <div class="card">
      <p class="eyebrow">Preview a night</p>
      <p class="tiny muted" style="margin:0 0 8px">Ramadan hasn't begun yet — step through nights to see the app as it will run.</p>
      <div class="field-row">
        <input id="dayin" type="number" min="1" max="30" value="${state.day}" />
        <button class="btn ghost" id="setday" style="width:auto;padding-inline:20px">Go</button>
      </div>
      <div style="height:14px"></div>
      <button class="btn ${state.previewWindow ? "gold" : "ghost"}" id="pw">${state.previewWindow ? "Suhoor window: previewing" : "Preview the suhoor window"}</button>
      <p class="tiny muted" style="margin:8px 0 0">Shows the 4am check-in from any hour — for the demo.</p>
      <div style="height:14px"></div>
      <button class="btn ghost" id="leave">Leave pod</button>
    </div>`);
  $("#setday", tools).onclick = () => {
    const d = Math.min(30, Math.max(1, Number($("#dayin", tools).value) || 1));
    state.day = d; localStorage.setItem(`${LS}/previewDay`, d);
    state.tab = "tonight"; refresh();
  };
  $("#pw", tools).onclick = () => {
    state.previewWindow = !state.previewWindow;
    localStorage.setItem(`${LS}/previewWindow`, state.previewWindow ? "1" : "0");
    state.tab = "tonight"; refresh();
  };
  $("#leave", tools).onclick = () => {
    localStorage.removeItem(`${LS}/me`); localStorage.removeItem(`${LS}/pod`);
    state.me = null; state.pod = null; render();
  };
  wrap.append(tools);
  return wrap;
}

/* ============================================================
   DEMO SEED — so a fresh visitor sees a living pod
   ============================================================ */

function seedDemoPod(me) { LocalStore._load(); }

async function attachDemoMembers(pod, me) {
  const db = LocalStore._load();
  const friends = [
    { name: "Yusuf Rahman", phone: "+15550142201", city: "Boston" },
    { name: "Mariam Diallo", phone: "+15550142202", city: "Boston" },
    { name: "Omar Siddiqui", phone: "+15550142203", city: "Cambridge" },
  ];
  friends.forEach((f, i) => db.users.push({
    id: uid(), ...f, lat: 42.36, lng: -71.06, pod_id: pod.id, created_at: Date.now() + i + 1,
  }));
  const ids = db.users.filter(u => u.pod_id === pod.id).map(u => u.id);
  const day = ramadanDay();

  // three clean nights behind us, so the streak reads 3
  for (let d = Math.max(1, day - 3); d < day; d++) {
    ids.forEach(id => db.checkins.push({ id: uid(), pod_id: pod.id, user_id: id, ramadan_day: d, status: "up", created_at: Date.now() }));
  }
  // tonight: two up, one not — so the call-them state is visible
  db.checkins.push({ id: uid(), pod_id: pod.id, user_id: ids[1], ramadan_day: day, status: "up", created_at: Date.now() });
  db.checkins.push({ id: uid(), pod_id: pod.id, user_id: ids[2], ramadan_day: day, status: "up", created_at: Date.now() });

  db.iftars.push({
    id: uid(), pod_id: pod.id, host_user_id: ids[1], ramadan_day: day,
    place: "Mariam's — 14 Pearl St, Apt 3", time: Times.forDay(day).maghrib,
    seats_total: 6, seats_taken: 2,
  });
  [1,2,3,4,5].forEach(n => db.juz.push({ id: uid(), pod_id: pod.id, user_id: ids[1], juz_number: n, completed_at: Date.now() }));
  [6,7].forEach(n => db.juz.push({ id: uid(), pod_id: pod.id, user_id: ids[2], juz_number: n, completed_at: null }));
  LocalStore._save();
}

/* ============================================================
   TIMERS — countdown each second, poll the pod every five
   ============================================================ */

function startTimers() {
  clearInterval(state.tick); clearInterval(state.poll);
  state.tick = setInterval(() => {
    const hero = document.querySelector(".card.hero");
    const c = $("#clock");
    if (!hero || !c) return;
    const left = Number(hero.dataset.target) - Date.now();
    if (left <= 0) { refresh(); return; }
    c.textContent = fmtClock(left);
  }, 1000);
  state.poll = setInterval(() => { if (state.pod && !document.hidden) refresh(); }, 5000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
}

/* ============================================================
   BOOT
   ============================================================ */

$("#tabbar").addEventListener("click", (e) => {
  const t = e.target.closest(".tab");
  if (!t) return;
  state.tab = t.dataset.tab;
  render();
});

(async function boot() {
  const me = loadMe();
  const podId = localStorage.getItem(`${LS}/pod`);
  if (me && podId) {
    const pod = await store.getPod(podId);
    if (pod) {
      state.me = me; state.pod = pod;
      await Times.load(me.lat || 42.36, me.lng || -71.06);
      state.day = ramadanDay();
      await refresh();
      startTimers();
      return;
    }
  }
  render();
})();
