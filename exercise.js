// ── HealthCobber: Exercise blocks ──────────────────────────────────────────────
// A "block" is one exercise, how long it lasts, and how often it happens
// (every day, or every 2nd, 3rd or 4th day). Once added, a block can only grow:
// more often, or longer. Nothing in this file ever lowers either.
//
// Loaded after app.js and sync.js. It builds its own tab and plugs into the
// existing section/tab system, the save-and-sync flow, and the Backup email,
// so app.js and sync.js do not need to change.

(function () {
  var KEY = "nutriwise_exercise";           // same prefix as the rest of the app's saved data
  var GRACE_MS = 24 * 60 * 60 * 1000;      // a block can be removed or renamed for 24 hours after adding
  var STEP = 5, MIN = 5, MAX = 600;        // minutes
  var FREQ_WORDS = { 1: "every day", 2: "every 2nd day", 3: "every 3rd day", 4: "every 4th day" };
  var FREQ_OPTIONS = { 1: "Every day", 2: "Every 2nd day", 3: "Every 3rd day", 4: "Every 4th day" };

  // ── small helpers ──────────────────────────────────────────────────────────
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function today() { return ymd(new Date()); }
  function dayNum(s) { var p = s.split("-"); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000); }
  function addDays(s, n) {
    var p = s.split("-"), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  }
  function dayLabel(s) {
    var p = s.split("-");
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  }
  function h(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function newId() { return "b" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function mins(n) {
    if (n < 60) return n + " min";
    var hr = Math.floor(n / 60), m = n % 60;
    return hr + " h" + (m ? " " + m + " min" : "");
  }

  // ── the schedule ───────────────────────────────────────────────────────────
  function dueOn(b, dateStr) {
    var diff = dayNum(dateStr) - dayNum(b.start);
    return diff >= 0 && diff % b.every === 0;
  }
  function nextDue(b, fromStr) {
    var diff = dayNum(fromStr) - dayNum(b.start);
    if (diff <= 0) return b.start;
    return addDays(b.start, Math.ceil(diff / b.every) * b.every);
  }
  function perWeek(b) { return Math.round(b.minutes * 7 / b.every); }

  // ── saved data (read fresh each time, so synced changes are always picked up) ──
  function clean(b) {
    if (!b || typeof b !== "object") return null;
    var name = String(b.name || "").trim().slice(0, 60);
    if (!name) return null;
    var m = Math.round(parseFloat(b.minutes));
    if (!(m >= MIN)) m = MIN;
    if (m > MAX) m = MAX;
    var ev = parseInt(b.every, 10);
    if (!(ev >= 1 && ev <= 4)) ev = 4;
    var added = typeof b.added === "number" ? b.added : (Date.parse(b.added) || 0);
    return {
      id: String(b.id || newId()), name: name, minutes: m, every: ev,
      start: /^\d{4}-\d{2}-\d{2}$/.test(b.start || "") ? b.start : today(), added: added
    };
  }
  function parseStored(raw) {
    try {
      var o = JSON.parse(raw);
      var arr = o && Array.isArray(o.blocks) ? o.blocks : [];
      return arr.map(clean).filter(Boolean);
    } catch (e) { return []; }
  }
  function load() { return parseStored(localStorage.getItem(KEY)); }
  function pushSoon() {
    try { if (typeof queuePush === "function" && currentUser && encryptionKey) queuePush(); } catch (e) {}
  }
  function save(blocks) {
    try { localStorage.setItem(KEY, JSON.stringify({ blocks: blocks })); } catch (e) {}
    pushSoon();
  }
  function find(blocks, id) { return blocks.filter(function (b) { return b.id === id; })[0]; }
  function inGrace(b) { return Date.now() - b.added < GRACE_MS; }

  // ── the only ways a block can change ───────────────────────────────────────
  function moreOften(id) {
    var blocks = load(), b = find(blocks, id);
    if (!b || b.every <= 1) return;
    b.every -= 1;                                 // every 4th -> 3rd -> 2nd -> every day
    save(blocks);
  }
  function longer(id) {
    var blocks = load(), b = find(blocks, id);
    if (!b || b.minutes >= MAX) return;
    b.minutes = Math.min(MAX, b.minutes + STEP);
    save(blocks);
  }
  function remove(id) {
    var blocks = load(), b = find(blocks, id);
    if (!b || !inGrace(b)) return;                // only within the first 24 hours
    save(blocks.filter(function (x) { return x.id !== id; }));
  }
  function rename(id, name) {
    var blocks = load(), b = find(blocks, id);
    name = String(name || "").trim().slice(0, 60);
    if (!b || !inGrace(b) || !name) return;
    b.name = name;
    save(blocks);
  }

  // ── keeping the rule when two devices disagree (cloud sync) ─────────────────
  // If another device has an older copy, the result keeps the most frequent
  // schedule and the longest duration seen anywhere, and every block from both.
  function mergeBlocks(local, remote) {
    var out = local.map(function (b) { return Object.assign({}, b); });
    remote.forEach(function (r) {
      var l = find(out, r.id);
      if (!l) { out.push(Object.assign({}, r)); return; }
      l.minutes = Math.max(l.minutes, r.minutes);
      l.every = Math.min(l.every, r.every);
    });
    return out;
  }

  // ── the screen ─────────────────────────────────────────────────────────────
  var CSS =
    ".ex-block{border:0.5px solid var(--border);border-radius:var(--radius);padding:14px 16px;margin-bottom:10px;background:var(--bg)}" +
    ".ex-top{display:flex;align-items:center;justify-content:space-between;gap:8px}" +
    ".ex-title{font-size:15px;font-weight:600;color:var(--text)}" +
    "input.ex-rename{font-size:15px;font-weight:600}" +
    ".ex-badge{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--green-lt);color:var(--green-dk);white-space:nowrap}" +
    ".ex-sched{font-size:13px;color:var(--text);margin-top:4px}" +
    ".ex-meta{font-size:12px;color:var(--muted);margin-top:2px}" +
    ".ex-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;align-items:center}" +
    ".ex-btn{font-size:12px;padding:7px 12px;border-radius:var(--radius-sm);border:0.5px solid var(--border);background:var(--surface);color:var(--text);cursor:pointer}" +
    ".ex-btn:hover:not(:disabled){border-color:var(--green);color:var(--green)}" +
    ".ex-btn:disabled{opacity:.6;cursor:not-allowed;border-style:dashed}" +
    ".ex-link{background:none;border:none;color:var(--muted);font-size:12px;text-decoration:underline;cursor:pointer;padding:4px}" +
    ".ex-note{font-size:11px;color:var(--muted)}" +
    ".ex-day{display:grid;grid-template-columns:96px 1fr auto;gap:8px;padding:7px 0;border-top:0.5px solid var(--border);font-size:13px}" +
    ".ex-day:first-child{border-top:0}" +
    ".ex-dayname{font-weight:600}" +
    ".ex-rest,.ex-daytot{color:var(--muted)}" +
    ".ex-daytot{font-size:12px}" +
    ".ex-empty{font-size:13px;color:var(--muted);padding:6px 0 10px}" +
    ".ex-add{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;margin-top:14px;padding:10px 14px;border:none;border-radius:var(--radius-sm);background:var(--green);color:#fff;font-size:13px;font-weight:600;cursor:pointer}" +
    ".ex-msg{font-size:12px;min-height:1.5em;margin-top:8px}" +
    ".ex-err{color:var(--red)}.ex-ok{color:var(--green)}";

  function blockHtml(b, todayStr) {
    var due = dueOn(b, todayStr), started = b.start <= todayStr, grace = inGrace(b), id = h(b.id);
    var meta = started ? "About " + mins(perWeek(b)) + " a week. " + (due ? "Due today." : "Next: " + dayLabel(nextDue(b, todayStr)) + ".")
                       : "About " + mins(perWeek(b)) + " a week. Starts " + dayLabel(b.start) + ".";
    var freqBtn = b.every > 1
      ? '<button type="button" class="ex-btn" data-ex="freq" data-id="' + id + '">More often: ' + FREQ_WORDS[b.every - 1] + '</button>'
      : '<button type="button" class="ex-btn" disabled>Already every day</button>';
    var lenBtn = b.minutes < MAX
      ? '<button type="button" class="ex-btn" data-ex="len" data-id="' + id + '">Longer: ' + Math.min(MAX, b.minutes + STEP) + ' min</button>'
      : '<button type="button" class="ex-btn" disabled>At the maximum length</button>';
    var removeBit = grace
      ? '<button type="button" class="ex-link" data-ex="del" data-id="' + id + '">Remove</button>' +
        '<span class="ex-note">until ' + new Date(b.added + GRACE_MS).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }) + '</span>'
      : "";
    var title = grace
      ? '<input type="text" class="ex-rename" maxlength="60" value="' + h(b.name) + '" data-id="' + id + '" aria-label="Exercise name" />'
      : '<div class="ex-title">' + h(b.name) + '</div>';
    return '<div class="ex-block"><div class="ex-top">' + title + (due && started ? '<span class="ex-badge">Today</span>' : "") + '</div>' +
      '<div class="ex-sched">' + b.minutes + ' min, ' + FREQ_WORDS[b.every] + '</div>' +
      '<div class="ex-meta">' + h(meta) + '</div>' +
      '<div class="ex-actions">' + freqBtn + lenBtn + removeBit + '</div></div>';
  }

  function renderExercise() {
    var panel = document.getElementById("panel-blocks");
    if (!panel) return;
    var blocks = load(), t = today();

    var list = panel.querySelector("#ex-blocks");
    list.innerHTML = blocks.length
      ? blocks.map(function (b) { return blockHtml(b, t); }).join("")
      : '<p class="ex-empty">No blocks yet. Add your first one below.</p>';

    var total = blocks.reduce(function (s, b) { return s + perWeek(b); }, 0);
    var week = "", sum = 0;
    for (var i = 0; i < 7; i++) {
      var d = addDays(t, i), due = blocks.filter(function (b) { return dueOn(b, d); });
      var dayTotal = due.reduce(function (s, b) { return s + b.minutes; }, 0);
      sum += dayTotal;
      week += '<div class="ex-day"><span class="ex-dayname">' + (i === 0 ? "Today" : h(dayLabel(d))) + '</span>' +
        (due.length ? '<span>' + due.map(function (b) { return h(b.name) + " " + b.minutes + " min"; }).join(", ") + '</span><span class="ex-daytot">' + mins(dayTotal) + '</span>'
                    : '<span class="ex-rest">Rest day</span><span></span>') + '</div>';
    }
    panel.querySelector("#ex-week").innerHTML = blocks.length
      ? '<div class="section-label" style="margin-top:0;">Next 7 days: ' + mins(sum) + '</div>' + week +
        '<div class="ex-meta" style="margin-top:8px;">Your blocks add up to about ' + mins(total) + ' a week.</div>'
      : '<div class="section-label" style="margin-top:0;">Next 7 days</div><p class="ex-empty">Your week will show here once you add a block.</p>';

    var start = panel.querySelector("#ex-start");
    start.min = t;
    if (!start.value || start.value < t) start.value = t;
  }

  function say(text, ok) {
    var m = document.getElementById("ex-msg");
    if (!m) return;
    m.className = "ex-msg " + (ok ? "ex-ok" : "ex-err");
    m.textContent = text;
  }

  function addFromForm() {
    var name = document.getElementById("ex-name").value.trim();
    var m = parseFloat(document.getElementById("ex-mins").value);
    var every = parseInt(document.getElementById("ex-freq").value, 10);
    var start = document.getElementById("ex-start").value;
    if (!name) { say("Give the exercise a name first.", false); document.getElementById("ex-name").focus(); return; }
    if (!(m >= MIN && m <= MAX)) { say("Enter how many minutes each time, from " + MIN + " to " + MAX + ".", false); document.getElementById("ex-mins").focus(); return; }
    if (!(every >= 1 && every <= 4)) { say("Choose how often.", false); return; }
    if (!start || start < today()) { say("Choose today or a later day to start.", false); document.getElementById("ex-start").focus(); return; }
    m = Math.round(m);
    var ok = window.confirm("Add \"" + name + "\", " + m + " min, " + FREQ_WORDS[every] + "?\n\nFrom here a block can only grow: more often, or longer. You can remove it within 24 hours if you added it by mistake.");
    if (!ok) return;
    var blocks = load();
    blocks.push({ id: newId(), name: name.slice(0, 60), minutes: m, every: every, start: start, added: Date.now() });
    save(blocks);
    document.getElementById("ex-name").value = "";
    say("Block added.", true);
    renderExercise();
  }

  // ── the email (same style as the other tabs) ───────────────────────────────
  function buildExerciseText() {
    var blocks = load();
    if (!blocks.length) return null;
    var t = today(), total = 0;
    var lines = ["HEALTHCOBBER — EXERCISE BLOCKS", "=".repeat(40), ""];
    blocks.forEach(function (b, i) {
      total += perWeek(b);
      lines.push((i + 1) + ". " + b.name);
      lines.push("   " + b.minutes + " min, " + FREQ_WORDS[b.every] + " (about " + mins(perWeek(b)) + " a week)");
      lines.push("   Started: " + dayLabel(b.start) + ". " + (b.start > t ? "Not started yet." : (dueOn(b, t) ? "Due today." : "Next: " + dayLabel(nextDue(b, t)) + ".")));
      lines.push("");
    });
    lines.push("Your blocks add up to about " + mins(total) + " a week.", "");
    lines.push("-".repeat(40), "Generated by HealthCobber — for informational purposes only.",
      "Blocks only ever grow: more often, or longer.");
    return lines.join("\n");
  }
  function emailExercise() {
    var body = buildExerciseText();
    if (!body) { alert("You haven't added any exercise blocks yet."); return; }
    openMailto("HealthCobber — Exercise", body);
  }

  // ── build the tab and plug it in ───────────────────────────────────────────
  function build() {
    if (document.getElementById("panel-blocks")) return;

    var style = document.createElement("style");
    style.id = "ex-css";
    style.textContent = CSS;
    document.head.appendChild(style);

    var nav = document.createElement("nav");
    nav.className = "tabs sub-tabs";
    nav.setAttribute("data-section", "exercise");
    nav.setAttribute("aria-label", "Exercise sections");
    nav.hidden = true;
    nav.innerHTML = '<button class="nav-btn" onclick="switchTab(\'blocks\')" id="tab-blocks">' +
      '<i class="ti ti-stack-2" aria-hidden="true"></i>My blocks</button>';
    var sleepNav = document.querySelector('nav.sub-tabs[data-section="sleep"]');
    if (sleepNav) sleepNav.parentNode.insertBefore(nav, sleepNav.nextSibling);
    else document.querySelector("main.app").insertBefore(nav, document.querySelector(".panel"));

    var panel = document.createElement("section");
    panel.className = "panel";
    panel.id = "panel-blocks";
    panel.setAttribute("aria-label", "Exercise blocks");
    var freqOpts = [1, 2, 3, 4].map(function (n) { return '<option value="' + n + '"' + (n === 2 ? " selected" : "") + ">" + FREQ_OPTIONS[n] + "</option>"; }).join("");
    panel.innerHTML =
      '<div class="info-box" style="margin-bottom:14px;"><i class="ti ti-stack-2" style="font-size:14px;vertical-align:-2px;margin-right:4px;" aria-hidden="true"></i>' +
      'Build your exercise in <strong>blocks</strong>: one exercise, how long, and how often. A block only ever grows: you can do it <strong>more often</strong> or make it <strong>longer</strong>, never less. ' +
      'If you add one by mistake, you can remove it within 24 hours.</div>' +
      '<div class="card" id="ex-week"></div>' +
      '<div class="card"><div id="ex-blocks"></div>' +
      '<div class="section-label" style="margin-top:6px;">Add a block</div>' +
      '<div class="field"><label for="ex-name">Exercise</label><input type="text" id="ex-name" maxlength="60" placeholder="e.g. Walking, stretching, swimming" /></div>' +
      '<div class="grid-2" style="margin-top:12px;margin-bottom:12px;">' +
      '<div class="field"><label for="ex-mins">Minutes each time</label><input type="number" id="ex-mins" min="' + MIN + '" max="' + MAX + '" step="5" value="15" inputmode="numeric" /></div>' +
      '<div class="field"><label for="ex-freq">How often</label><select id="ex-freq" style="width:100%;">' + freqOpts + '</select></div></div>' +
      '<div class="field"><label for="ex-start">Start</label><input type="date" id="ex-start" /></div>' +
      '<button type="button" class="ex-add" data-ex="add"><i class="ti ti-plus" aria-hidden="true"></i>Add block</button>' +
      '<div class="ex-msg" id="ex-msg" role="status" aria-live="polite"></div></div>' +
      '<button class="btn-email" onclick="emailExercise()"><i class="ti ti-mail" aria-hidden="true"></i>Email this list</button>';

    var placeholder = document.getElementById("panel-exercise");
    if (placeholder) { placeholder.parentNode.insertBefore(panel, placeholder); placeholder.parentNode.removeChild(placeholder); }
    else document.querySelector("main.app").appendChild(panel);

    panel.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-ex]");
      if (!btn || btn.disabled) return;
      var act = btn.getAttribute("data-ex"), id = btn.getAttribute("data-id");
      if (act === "add") addFromForm();
      else if (act === "freq") { moreOften(id); renderExercise(); }
      else if (act === "len") { longer(id); renderExercise(); }
      else if (act === "del") {
        var b = find(load(), id);
        if (b && window.confirm("Remove \"" + b.name + "\"? You can only do this during its first 24 hours.")) { remove(id); renderExercise(); }
      }
    });
    panel.addEventListener("change", function (e) {
      if (e.target.classList.contains("ex-rename")) { rename(e.target.getAttribute("data-id"), e.target.value); renderExercise(); }
    });
    panel.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.target.id === "ex-name" || e.target.id === "ex-mins")) { e.preventDefault(); addFromForm(); }
    });

    // Register with the app's section and tab system
    SECTIONS.exercise.tabs = ["blocks"];
    SECTIONS.exercise.home = "blocks";
    TAB_SECTION.blocks = "exercise";

    var originalSwitchTab = switchTab;
    switchTab = function (t) {
      var result = originalSwitchTab.apply(this, arguments);
      if (t === "blocks") renderExercise();
      return result;
    };
  }

  // ── plug into saving, syncing and the Backup email ─────────────────────────
  function connect() {
    try { if (SYNC_KEYS.indexOf(KEY) < 0) SYNC_KEYS.push(KEY); } catch (e) {}

    try {
      var originalApply = applySnapshot;
      applySnapshot = function (snapshot) {
        try {
          if (snapshot && typeof snapshot[KEY] === "string") {
            var merged = mergeBlocks(load(), parseStored(snapshot[KEY]));
            snapshot = Object.assign({}, snapshot);
            snapshot[KEY] = JSON.stringify({ blocks: merged });
          }
        } catch (e) {}
        return originalApply(snapshot);
      };
    } catch (e) {}

    try {
      var originalPull = pullFromCloud;
      pullFromCloud = async function () {
        var result = await originalPull.apply(this, arguments);
        try { var p = document.getElementById("panel-blocks"); if (p && p.classList.contains("active")) renderExercise(); } catch (e) {}
        return result;
      };
    } catch (e) {}

    try {
      var originalMailto = openMailto;
      openMailto = function (subject, body) {
        try {
          if (typeof subject === "string" && subject.indexOf("Full Backup") > -1) {
            var extra = buildExerciseText();
            if (extra) body = body + "\n\n" + "=".repeat(40) + "\n\n" + extra;
          }
        } catch (e) {}
        return originalMailto(subject, body);
      };
    } catch (e) {}
  }

  window.renderExercise = renderExercise;
  window.emailExercise = emailExercise;
  window.buildExerciseText = buildExerciseText;

  build();
  connect();
})();
