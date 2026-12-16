(function () {
  "use strict";

  var LIB = (window.AUDIBLE_LIBRARY && window.AUDIBLE_LIBRARY.titles) || [];
  var META = (window.AUDIBLE_LIBRARY && window.AUDIBLE_LIBRARY.meta) || {};
  var KEY = "audible-library-choices-v1";

  // ---------- choices (keyed by ASIN so library updates never wipe them) ----------
  var storageOK = true;
  var choices = {}; // asin -> { r: "recommend"|"not", h: true, m: true, rd: true (marked Read in app), ni: true (not interested now) }
  var queueOrder = []; // Up Next: ASINs in her chosen order (may include titles not currently queued)

  function getLS() {
    try { return window.localStorage; } catch (e) { return null; }
  }
  function cleanChoice(c) {
    if (!c || typeof c !== "object") return null;
    var o = {};
    if (c.r === "recommend" || c.r === "not") o.r = c.r;
    if (c.h === true) o.h = true;
    if (c.m === true) o.m = true;
    if (c.rd === true) o.rd = true;
    if (c.ni === true) o.ni = true;
    return (o.r || o.h || o.m || o.rd || o.ni) ? o : null;
  }
  function cleanOrder(arr) {
    var out = [], seen = {};
    if (!Array.isArray(arr)) return out;
    arr.forEach(function (a) {
      if (typeof a === "string" && /^[A-Za-z0-9]{6,20}$/.test(a) && !seen[a]) { seen[a] = true; out.push(a); }
    });
    return out;
  }
  function cleanChoices(obj) {
    var out = {};
    if (!obj || typeof obj !== "object") return out;
    Object.keys(obj).forEach(function (a) {
      var c = cleanChoice(obj[a]);
      if (c && /^[A-Za-z0-9]{6,20}$/.test(a)) out[a] = c;
    });
    return out;
  }
  function loadChoices() {
    var ls = getLS();
    if (!ls) { storageOK = false; return; }
    try {
      var raw = ls.getItem(KEY);
      if (raw) {
        var data = JSON.parse(raw);
        choices = cleanChoices(data && data.choices ? data.choices : data);
        queueOrder = cleanOrder(data && data.queueOrder);
      }
    } catch (e) { storageOK = false; }
  }
  function saveChoices() {
    var ls = getLS();
    if (!ls) { storageOK = false; return false; }
    try {
      ls.setItem(KEY, JSON.stringify({ app: "audible-library", version: 1, savedAt: new Date().toISOString(), choices: choices, queueOrder: queueOrder }));
      storageOK = true;
      return true;
    } catch (e) { storageOK = false; return false; }
  }
  function choice(asin) { return choices[asin] || {}; }
  function setChoice(asin, field, value) {
    var c = Object.assign({}, choices[asin] || {});
    if (field === "r") { if (value) c.r = value; else delete c.r; }
    else { if (value) c[field] = true; else delete c[field]; }
    var cc = cleanChoice(c);
    if (cc) choices[asin] = cc; else delete choices[asin];
    var ok = saveChoices();
    refreshStatuses();
    if (!ok) toast("Couldn't save on this device. Use Export in Settings to keep a copy.");
  }

  // ---------- helpers ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }
  function norm(s) {
    return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'");
  }
  function statusKey(b) {
    if (b.status === "finished") return "read";
    if (choice(b.asin).rd) return "read";
    return b.status === "in_progress" ? "in_progress" : "unread";
  }
  function refreshStatuses() { LIB.forEach(function (b) { b._st = statusKey(b); }); }
  function statusLabel(b) {
    var k = statusKey(b);
    if (k === "read") return (b.status !== "finished" && choice(b.asin).rd) ? "Read (marked by you)" : "Read";
    if (k === "in_progress") return "In progress" + (b.timeLeft ? " · " + b.timeLeft : "");
    return "Unread";
  }
  function fmtLen(b) { return b.lengthText || "Length unknown"; }
  function sortTitleKey(t) { return norm(t).replace(/^(the|a|an)\s+/, "").replace(/^[^a-z0-9]+/, ""); }
  function authorKey(b) {
    var a = (b.authors && b.authors[0]) || "";
    var parts = a.trim().split(/\s+/);
    var last = parts.length ? parts[parts.length - 1] : "";
    if (/^(jr\.?|sr\.?|ii|iii|iv)$/i.test(last) && parts.length > 1) last = parts[parts.length - 2];
    return norm(last + " " + a);
  }
  var collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

  // Precompute search text
  LIB.forEach(function (b) {
    b._search = norm([b.title, (b.authors || []).join(" "), (b.narrators || []).join(" "), b.series || "", b.description || "", b.genre || "", (b.genres || []).join(" ")].join(" \n "));
    b._st = statusKey(b);
  });
  LIB.forEach(function (b) { b._ta = norm(b.title + " " + (b.authors || []).join(" ") + " " + (b.narrators || []).join(" ") + " " + (b.description || "")); });
  var BY_ASIN = {};
  LIB.forEach(function (b) { BY_ASIN[b.asin] = b; });

  // ---------- view state (per tab) ----------
  var views = {
    mine: { q: "", sort: "added", status: "all", length: "all", genre: "all", rating: "all", showHidden: false },
    marks: { q: "", sort: "added", status: "all", length: "all", genre: "all", rating: "all", showHidden: false }
  };
  views.upnext = views.mine;
  var tab = "mine";
  try {
    var savedTab = sessionStorage.getItem("audible-library-tab");
    if (savedTab === "marks" || savedTab === "upnext") tab = savedTab;
  } catch (e) { /* ignore */ }

  function inTab(b, t) {
    var m = !!choice(b.asin).m;
    return t === "marks" ? m : !m;
  }
  function lengthMatch(b, f) {
    var m = b.lengthMinutes;
    if (f === "all") return true;
    if (f === "unknown") return !m;
    if (!m) return false;
    if (f === "lt3") return m < 180;
    if (f === "3to6") return m >= 180 && m < 360;
    if (f === "6to10") return m >= 360 && m < 600;
    if (f === "10to15") return m >= 600 && m < 900;
    if (f === "gte15") return m >= 900;
    return true;
  }
  function ratingMatch(b, f) {
    if (f === "all") return true;
    var r = choice(b.asin).r;
    if (f === "none") return !r;
    return r === f;
  }
  function genreMatch(b, f) {
    if (f === "all") return true;
    if (f === "__none") return !b.genre && !(b.genres && b.genres.length);
    if (b.genre === f) return true;
    return !!(b.genres && b.genres.indexOf(f) >= 0);
  }
  function searchMatch(b, q) {
    var words = norm(q).split(/\s+/).filter(Boolean);
    for (var i = 0; i < words.length; i++) if (b._search.indexOf(words[i]) < 0) return false;
    return true;
  }
  var STATUS_ORDER = { in_progress: 0, unread: 1, read: 2 };
  function sortList(arr, s) {
    var byTitle = function (a, b) { return collator.compare(sortTitleKey(a.title), sortTitleKey(b.title)); };
    arr.sort(function (a, b) {
      var d = 0;
      if (s === "added") d = a.order - b.order;
      else if (s === "added_old") d = b.order - a.order;
      else if (s === "title") d = byTitle(a, b);
      else if (s === "author") { d = collator.compare(authorKey(a), authorKey(b)); if (!d) d = byTitle(a, b); }
      else if (s === "length_asc" || s === "length_desc") {
        var am = a.lengthMinutes, bm = b.lengthMinutes;
        if (!am && !bm) d = 0; else if (!am) return 1; else if (!bm) return -1;
        else d = s === "length_asc" ? am - bm : bm - am;
      } else if (s === "status") { d = STATUS_ORDER[a._st] - STATUS_ORDER[b._st]; }
      if (!d && s !== "added" && s !== "added_old") d = byTitle(a, b);
      return d || (a.order - b.order);
    });
    return arr;
  }

  function computeList() {
    var v = views[tab];
    var base = LIB.filter(function (b) { return inTab(b, tab); });
    var hiddenInTab = base.filter(function (b) { return choice(b.asin).h; }).length;
    var out = base.filter(function (b) {
      var c = choice(b.asin);
      if (c.h && !v.showHidden) return false;
      if (v.status !== "all" && b._st !== v.status) return false;
      if (!lengthMatch(b, v.length)) return false;
      if (!genreMatch(b, v.genre)) return false;
      if (!ratingMatch(b, v.rating)) return false;
      if (v.q && !searchMatch(b, v.q)) return false;
      return true;
    });
    sortList(out, v.sort);
    return { base: base, hiddenInTab: hiddenInTab, rows: out };
  }

  // ---------- Up Next queue ----------
  function queueEligible(b) {
    var c = choice(b.asin);
    return b._st === "unread" && !c.h && !c.m && !c.ni;
  }
  // Queue = her saved order (eligible titles only), with any title not yet placed
  // (newly added, restored, unhidden, moved back from Mark's) inserted by date added.
  function buildQueue() {
    var elig = {};
    LIB.forEach(function (b) { if (queueEligible(b)) elig[b.asin] = b; });
    var placed = {};
    var seq = [];
    queueOrder.forEach(function (a) { if (elig[a] && !placed[a]) { placed[a] = true; seq.push(a); } });
    var newcomers = LIB.filter(function (b) { return elig[b.asin] && !placed[b.asin]; }).sort(function (a, b) { return a.order - b.order; });
    newcomers.forEach(function (nb) {
      var idx = -1;
      for (var i = 0; i < seq.length; i++) {
        if (BY_ASIN[seq[i]].order > nb.order) { idx = i; break; }
      }
      if (idx < 0) seq.push(nb.asin); else seq.splice(idx, 0, nb.asin);
    });
    return seq;
  }
  function notInterestedList() {
    return LIB.filter(function (b) { return choice(b.asin).ni; }).sort(function (a, b) { return a.order - b.order; });
  }
  function moveInQueue(asin, how) {
    var seq = buildQueue();
    var i = seq.indexOf(asin);
    if (i < 0) return;
    seq.splice(i, 1);
    var j = how === "top" ? 0 : (how === "up" ? Math.max(0, i - 1) : Math.min(seq.length, i + 1));
    seq.splice(j, 0, asin);
    // keep stored positions of titles that are temporarily out of the queue
    var rest = queueOrder.filter(function (a) { return seq.indexOf(a) < 0; });
    queueOrder = seq.concat(rest);
    saveChoices();
    renderAll();
  }

  // ---------- rendering ----------
  function coverImg(b, cls) {
    if (!b.cover) return '<span class="cover fallback ' + (cls || "") + '">No cover</span>';
    var src = b.cover.replace(/\._SL\d+_\./, "._SL300_.");
    return '<img class="cover ' + (cls || "") + '" src="' + esc(src) + '" alt="" loading="lazy" decoding="async" width="64" height="64">';
  }
  function ratingTag(b) {
    var r = choice(b.asin).r;
    if (r === "recommend") return '<span class="tag rec">Would Recommend</span>';
    if (r === "not") return '<span class="tag not">Would Not Recommend</span>';
    return "";
  }
  function renderCounts() {
    var mine = 0, marks = 0, hidden = 0, read = 0, prog = 0, unread = 0;
    LIB.forEach(function (b) {
      var c = choice(b.asin);
      if (c.m) marks++; else mine++;
      if (c.h) hidden++;
      if (b._st === "read") read++; else if (b._st === "in_progress") prog++; else unread++;
    });
    $("counts").textContent = LIB.length + " titles · " + read + " read · " + prog + " in progress · " + unread + " unread · " + hidden + " hidden";
    $("tab-mine-count").textContent = "(" + mine + ")";
    $("tab-marks-count").textContent = "(" + marks + ")";
    $("tab-upnext-count").textContent = "(" + buildQueue().length + ")";
  }
  function renderControls() {
    var v = views[tab];
      $("sort").value = v.sort;
    $("f-status").value = v.status;
    $("f-length").value = v.length;
    $("f-genre").value = v.genre;
    $("f-rating").value = v.rating;
    $("show-hidden").checked = v.showHidden;
    $("tab-mine").setAttribute("aria-selected", tab === "mine" ? "true" : "false");
    $("tab-marks").setAttribute("aria-selected", tab === "marks" ? "true" : "false");
    $("tab-upnext").setAttribute("aria-selected", tab === "upnext" ? "true" : "false");
    var q = tab === "upnext";
    document.querySelector(".controls").hidden = q;
    $("list").hidden = q;
    if (q) $("empty").hidden = true;
    $("upnext").hidden = !q;
  }
  function renderQueue() {
    var seq = buildQueue();
    var html = seq.map(function (a, i) {
      var b = BY_ASIN[a];
      var c = choice(b.asin);
      return '<li class="q-item" data-asin="' + esc(a) + '">' +
        '<span class="q-pos" aria-label="Position ' + (i + 1) + '">' + (i + 1) + "</span>" +
        '<div class="q-main">' +
        '<button type="button" class="q-open" data-asin="' + esc(a) + '">' + coverImg(b) +
        '<span class="meta"><span class="t-title">' + esc(b.title) + "</span>" +
        '<span class="t-author">' + esc((b.authors || []).join(", ")) + "</span>" +
        '<span class="t-line"><span>' + esc(fmtLen(b)) + '</span><span class="st-unread">Unread</span>' + ratingTag(b) + "</span></span></button>" +
        '<div class="q-btns">' +
        '<button type="button" class="q-btn move" data-move="top" data-asin="' + esc(a) + '" aria-label="Move to top: ' + esc(b.title) + '"' + (i === 0 ? " disabled" : "") + '>Top</button>' +
        '<button type="button" class="q-btn move" data-move="up" data-asin="' + esc(a) + '" aria-label="Move up: ' + esc(b.title) + '"' + (i === 0 ? " disabled" : "") + '>Up</button>' +
        '<button type="button" class="q-btn move" data-move="down" data-asin="' + esc(a) + '" aria-label="Move down: ' + esc(b.title) + '"' + (i === seq.length - 1 ? " disabled" : "") + '>Down</button>' +
        '<button type="button" class="q-btn read" data-q="read" data-asin="' + esc(a) + '">Mark as Read</button>' +
        '<button type="button" class="q-btn" data-q="ni" data-asin="' + esc(a) + '">Not Interested Now</button>' +
        '<button type="button" class="q-btn" data-q="marks" data-asin="' + esc(a) + '">Move to Mark\'s Books</button>' +
        '<button type="button" class="q-btn" data-q="hide" data-asin="' + esc(a) + '">Hide</button>' +
        "</div></div></li>";
    }).join("");
    $("queue-list").innerHTML = html;
    $("queue-empty").hidden = seq.length > 0;
    $("queue-empty").textContent = "Nothing in your queue right now.";
    var byDate = seq.every(function (a, i) { return i === 0 || BY_ASIN[seq[i - 1]].order < BY_ASIN[a].order; });
    $("queue-reset").hidden = byDate || queueOrder.length === 0;
    var ni = notInterestedList();
    $("ni-section").hidden = ni.length === 0;
    $("ni-count").textContent = "(" + ni.length + ")";
    $("ni-list").innerHTML = ni.map(function (b) {
      return '<li class="ni-item" data-asin="' + esc(b.asin) + '">' +
        '<button type="button" class="ni-open" data-asin="' + esc(b.asin) + '">' + coverImg(b) +
        '<span class="meta"><span class="t-title">' + esc(b.title) + '</span><span class="t-author">' + esc((b.authors || []).join(", ")) + "</span>" +
        '<span class="t-line"><span class="st-' + b._st + '">' + esc(statusLabel(b)) + "</span>" + (choice(b.asin).h ? '<span class="tag">Hidden</span>' : "") + (choice(b.asin).m ? '<span class="tag">Mark\'s</span>' : "") + "</span></span></button>" +
        '<button type="button" class="q-btn" data-q="restore" data-asin="' + esc(b.asin) + '">Restore</button></li>';
    }).join("");
  }
  function renderAllQueueAware() { renderCounts(); renderControls(); if (tab === "upnext") renderQueue(); else renderList(); }
  function renderList() {
    var v = views[tab];
    var res = computeList();
    var list = $("list");
    var html = res.rows.map(function (b) {
      var c = choice(b.asin);
      var extra = "";
      if (c.h) extra += '<span class="tag">Hidden</span>';
      if (tab === "mine" && c.m) extra += '<span class="tag">Mark\'s</span>';
      return '<li><button type="button" class="item' + (c.h ? " is-hidden" : "") + '" data-asin="' + esc(b.asin) + '">' +
        coverImg(b) +
        '<span class="meta"><span class="t-title">' + esc(b.title) + "</span>" +
        '<span class="t-author">' + esc((b.authors || []).join(", ")) + "</span>" +
        '<span class="t-line"><span>' + esc(fmtLen(b)) + '</span><span class="st-' + b._st + '">' + esc(statusLabel(b)) + "</span>" +
        ratingTag(b) + extra + "</span></span></button></li>";
    }).join("");
    list.innerHTML = html;
    var visibleBase = res.base.length - (v.showHidden ? 0 : res.hiddenInTab);
    var label = res.rows.length === visibleBase
      ? "Showing " + res.rows.length + (res.rows.length === 1 ? " title" : " titles")
      : "Showing " + res.rows.length + " of " + visibleBase + " titles";
    if (!v.showHidden && res.hiddenInTab) label += " · " + res.hiddenInTab + " hidden not shown";
    $("results").textContent = label;
    var filtered = !!(v.q || v.status !== "all" || v.length !== "all" || v.genre !== "all" || v.rating !== "all");
    $("reset-filters").hidden = !filtered;
    var empty = $("empty");
    if (res.rows.length === 0) {
      empty.hidden = false;
      if (tab === "marks" && res.base.length === 0) empty.textContent = "No books on Mark's tab yet. Open a title and tap “Move to Mark's Books”.";
      else if (filtered) empty.textContent = "No titles match. Try different words or clear the filters.";
      else empty.textContent = "No titles to show.";
    } else empty.hidden = true;
  }
  function renderAll() { renderAllWithSearch(); }

  // ---------- details pop-up ----------
  var openAsin = null;
  var lastFocus = null;
  function fmtDate(d) {
    if (!d) return "";
    var m = /^(\d{2})-(\d{2})-(\d{2})$/.exec(d);
    if (!m) return d;
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var yy = Number(m[3]);
    var year = yy > 50 ? 1900 + yy : 2000 + yy;
    return months[Number(m[1]) - 1] + " " + Number(m[2]) + ", " + year;
  }
  function detailHTML(b) {
    var c = choice(b.asin);
    var props = [];
    function add(k, val) { if (val) props.push("<dt>" + esc(k) + "</dt><dd>" + esc(val) + "</dd>"); }
    add("Narrated by", (b.narrators || []).join(", "));
    add("Series", b.series);
    add("Length", b.lengthText);
    add("Status", statusLabel(b));
    add("Genre", b.genre);
    if (b.genres && b.genres.length) add("Topics", b.genres.join(", "));
    add("Release date", fmtDate(b.releaseDate));
    if (b.kind && b.kind !== "audiobook") add("Type", b.kind.charAt(0).toUpperCase() + b.kind.slice(1));
    var desc = b.description || "No description available.";
    var descNote = b.descriptionFull ? "" : '<p class="note">Short description from the library list; the full publisher summary wasn\'t available.</p>';
    var r = c.r || "";
    return '<div class="d-head">' + coverImg(b) +
      '<div><h2 class="d-title" id="d-title">' + esc(b.title) + '</h2><p class="d-sub">' + esc((b.authors || []).join(", ")) + "</p></div></div>" +
      '<dl class="props">' + props.join("") + "</dl>" +
      '<div class="group"><h3>My rating</h3><div class="seg" role="group" aria-label="My rating">' +
      '<button type="button" data-rate="recommend" aria-pressed="' + (r === "recommend") + '">Would Recommend</button>' +
      '<button type="button" data-rate="not" aria-pressed="' + (r === "not") + '">Would Not Recommend</button>' +
      '<button type="button" data-rate="" aria-pressed="' + (!r) + '">No rating</button>' +
      "</div></div>" +
      (function () {
        var chips = [];
        if (c.h) chips.push('<span class="tag">Hidden</span>');
        if (c.m) chips.push('<span class="tag marks">In Mark\'s Books</span>');
        if (c.ni) chips.push('<span class="tag ni">Not interested now</span>');
        return chips.length ? '<div class="t-line d-flags">' + chips.join("") + "</div>" : "";
      })() +
      '<div class="group"><h3>Organize</h3><div class="seg">' +
      (b._st !== "read" ? '<button type="button" id="d-read">Mark as Read</button>' : "") +
      (!c.ni ? '<button type="button" id="d-ni">Not Interested Now</button>' : "") +
      (!c.m ? '<button type="button" id="d-marks">Move to Mark\'s Books</button>' : "") +
      '<button type="button" id="d-hide" aria-pressed="' + (!!c.h) + '">' + (c.h ? "Unhide this title" : "Hide this title") + "</button>" +
      (c.m ? '<button type="button" id="d-marks">Move back to My Library</button>' : "") +
      (c.rd && b.status !== "finished" ? '<button type="button" id="d-unread">Undo Mark as Read</button>' : "") +
      (c.ni ? '<button type="button" id="d-restore">Restore to Up Next</button>' : "") +
      "</div></div>" +
      '<div class="desc"><h3>Description</h3>' + descNote + esc(desc).split(/\n{2,}/).map(function (p) { return "<p>" + p.replace(/\n/g, "<br>") + "</p>"; }).join("") + "</div>" +
      (b.url ? '<a class="audible-link" href="' + esc(b.url) + '" target="_blank" rel="noopener noreferrer">View on Audible ↗</a>' : "");
  }
  function openDetail(asin) {
    var b = BY_ASIN[asin];
    if (!b) return;
    openAsin = asin;
    lastFocus = document.activeElement;
    $("sheet-body").innerHTML = detailHTML(b);
    $("sheet-body").scrollTop = 0;
    $("overlay").hidden = false;
    document.body.style.overflow = "hidden";
    $("d-close").focus();
  }
  function refreshDetail() {
    if (!openAsin) return;
    var top = $("sheet-body").scrollTop;
    $("sheet-body").innerHTML = detailHTML(BY_ASIN[openAsin]);
    $("sheet-body").scrollTop = top;
  }
  function closeDetail() {
    $("overlay").hidden = true;
    openAsin = null;
    document.body.style.overflow = "";
    if (lastFocus && lastFocus.focus && document.contains(lastFocus)) lastFocus.focus();
  }

  // ---------- settings / backup ----------
  function backupText() {
    return JSON.stringify({ app: "audible-library", version: 2, exportedAt: new Date().toISOString(), choices: choices, queueOrder: queueOrder });
  }
  function openSettings() {
    $("storage-note").textContent = storageOK
      ? "Your choices are saved on this device and stay after you close or reload the app."
      : "This browser isn't allowing saved storage, so choices may be lost when the app closes. Export a backup to keep them.";
    var n = Object.keys(choices).length;
    $("data-note").textContent = "Library snapshot from " + (META.snapshot || "December 2026") + ": " + LIB.length + " titles. " + n + " title" + (n === 1 ? " has" : "s have") + " a rating, hidden mark, Mark's Books placement, Read mark, or Not interested mark on this device. Updating the library list later keeps these choices, because each one is tied to the book's Audible ID.";
    $("io-msg").textContent = "";
    $("settings-overlay").hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeSettings() {
    $("settings-overlay").hidden = true;
    document.body.style.overflow = "";
  }
  function parseBackup(text) {
    var t = String(text || "").trim();
    if (!t) throw new Error("Nothing to import. Paste the backup text or choose a backup file.");
    var data;
    try { data = JSON.parse(t); } catch (e) { throw new Error("That doesn't look like backup text. Copy the whole backup and try again."); }
    if (!data || typeof data !== "object") throw new Error("That doesn't look like a backup.");
    var src = data.choices && typeof data.choices === "object" ? data.choices : (data.app ? {} : data);
    if (data.app && data.app !== "audible-library") throw new Error("That backup is from a different app.");
    return { choices: cleanChoices(src), queueOrder: cleanOrder(data.queueOrder) };
  }
  function doImport(text) {
    try {
      var parsedBackup = parseBackup(text);
      var incoming = parsedBackup.choices;
      var n = Object.keys(incoming).length;
      var cur = Object.keys(choices).length;
      if (cur > 0 && !window.confirm("Replace the " + cur + " saved choice" + (cur === 1 ? "" : "s") + " on this device with the " + n + " in this backup?")) {
        $("io-msg").textContent = "Import cancelled. Nothing changed.";
        return;
      }
      choices = incoming;
      queueOrder = parsedBackup.queueOrder;
      saveChoices();
      refreshStatuses();
      renderAll();
      $("io-msg").textContent = "Imported " + n + " choice" + (n === 1 ? "" : "s") + ".";
    } catch (e) {
      $("io-msg").textContent = e.message || "Couldn't import that backup.";
    }
  }

  var toastTimer = null;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2600);
  }

  // ---------- genre options ----------
  function fillGenres() {
    var set = {};
    var none = false;
    LIB.forEach(function (b) {
      if (b.genre) set[b.genre] = (set[b.genre] || 0) + 1;
      else if (!(b.genres && b.genres.length)) none = true;
    });
    var names = Object.keys(set).sort(function (a, b) { return collator.compare(a, b); });
    var sel = $("f-genre");
    names.forEach(function (n) {
      var o = document.createElement("option");
      o.value = n; o.textContent = n + " (" + set[n] + ")";
      sel.appendChild(o);
    });
    if (none) {
      var o2 = document.createElement("option");
      o2.value = "__none"; o2.textContent = "No genre listed";
      sel.appendChild(o2);
    }
  }

  // ---------- confirmation dialog (in-app, not browser confirm) ----------
  var confirmCallback = null;
  var confirmReturnFocus = null;
  function askConfirm(message, okLabel, onOk) {
    confirmCallback = onOk;
    confirmReturnFocus = document.activeElement;
    $("confirm-text").textContent = message;
    $("confirm-ok").textContent = okLabel;
    $("confirm-overlay").hidden = false;
    $("confirm-cancel").focus();
  }
  function closeConfirm() {
    $("confirm-overlay").hidden = true;
    confirmCallback = null;
    if (confirmReturnFocus && confirmReturnFocus.focus && document.contains(confirmReturnFocus)) confirmReturnFocus.focus();
    confirmReturnFocus = null;
  }
  function shortTitle(b) { return b ? b.title : ""; }

  // Perform one of the four actions after confirmation.
  // fromDetail: action came from the details pop-up.
  function performAction(act, asin, fromDetail) {
    if (act === "read") { setChoice(asin, "rd", true); toast("Marked as Read."); }
    else if (act === "ni") { setChoice(asin, "ni", true); toast("Moved to Not interested now."); }
    else if (act === "hide") { setChoice(asin, "h", true); toast("Hidden. Turn on “Show hidden titles” to see it again."); }
    else if (act === "marks") { setChoice(asin, "m", true); toast("Moved to Mark's Books."); }
    if (fromDetail && act === "marks") closeDetail();
    else if (fromDetail) refreshDetail();
    renderAll();
  }
  function requestAction(act, asin, fromDetail) {
    var b = BY_ASIN[asin];
    if (!b) return;
    var t = shortTitle(b);
    var msg, ok;
    if (act === "read") { msg = "Mark '" + t + "' as Read?"; ok = "Mark as Read"; }
    else if (act === "ni") { msg = "Move '" + t + "' to Not Interested Now?"; ok = "Not Interested Now"; }
    else if (act === "hide") { msg = "Hide '" + t + "'?"; ok = "Hide"; }
    else if (act === "marks") { msg = "Move '" + t + "' to Mark's Books?"; ok = "Move to Mark's Books"; }
    else return;
    askConfirm(msg, ok, function () { performAction(act, asin, fromDetail); });
  }

  // ---------- global search (all titles, any tab) ----------
  var globalQ = "";
  function globalMatch(b, q) {
    var words = norm(q).split(/\s+/).filter(Boolean);
    var hay = b._ta;
    for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
    return words.length > 0;
  }
  function flagTags(b) {
    var c = choice(b.asin);
    var out = "";
    if (c.h) out += '<span class="tag">Hidden</span>';
    if (c.m) out += '<span class="tag marks">Mark\'s Books</span>';
    if (c.ni) out += '<span class="tag ni">Not interested now</span>';
    return out;
  }
  function renderSearch() {
    var active = globalQ.trim().length > 0;
    $("search-results").hidden = !active;
    $("global-clear").hidden = !globalQ;
    var q = tab === "upnext";
    if (active) {
      document.querySelector(".controls").hidden = true;
      $("list").hidden = true;
      $("empty").hidden = true;
      $("upnext").hidden = true;
      var rows = LIB.filter(function (b) { return globalMatch(b, globalQ); }).sort(function (a, b) { return a.order - b.order; });
      $("search-list").innerHTML = rows.map(function (b) {
        var c = choice(b.asin);
        return '<li><button type="button" class="item' + (c.h ? " is-hidden" : "") + '" data-asin="' + esc(b.asin) + '">' +
          coverImg(b) +
          '<span class="meta"><span class="t-title">' + esc(b.title) + "</span>" +
          '<span class="t-author">' + esc((b.authors || []).join(", ")) + "</span>" +
          '<span class="t-line"><span>' + esc(fmtLen(b)) + '</span><span class="st-' + b._st + '">' + esc(statusLabel(b)) + "</span>" +
          ratingTag(b) + flagTags(b) + "</span></span></button></li>";
      }).join("");
      $("search-summary").textContent = rows.length === 0 ? "" : rows.length + (rows.length === 1 ? " match" : " matches") + " in all " + LIB.length + " titles, newest added first. Tap a book to see its details and actions.";
      $("search-empty").hidden = rows.length > 0;
      $("search-empty").textContent = "No books match “" + globalQ.trim() + "”.";
    } else {
      $("search-list").innerHTML = "";
      document.querySelector(".controls").hidden = q;
      $("list").hidden = q;
      $("upnext").hidden = !q;
    }
  }
  function renderAllWithSearch() { renderAllQueueAware(); renderSearch(); }

  // ---------- events ----------
  function bind() {
    $("queue-list").addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("button") : null;
      if (!t) return;
      var a = t.getAttribute("data-asin");
      if (t.classList.contains("q-open")) { openDetail(a); return; }
      if (t.hasAttribute("data-move")) { moveInQueue(a, t.getAttribute("data-move")); return; }
      var act = t.getAttribute("data-q");
      if (act === "read" || act === "ni" || act === "hide" || act === "marks") requestAction(act, a, false);
    });
    $("ni-list").addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("button") : null;
      if (!t) return;
      var a = t.getAttribute("data-asin");
      if (t.getAttribute("data-q") === "restore") { setChoice(a, "ni", false); renderAll(); toast("Restored."); }
      else if (t.classList.contains("ni-open")) openDetail(a);
    });
    $("queue-reset").addEventListener("click", function () {
      queueOrder = [];
      saveChoices();
      renderAll();
      toast("Queue reset to newest-added order.");
    });
    $("search-list").addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest(".item") : null;
      if (btn) openDetail(btn.getAttribute("data-asin"));
    });
    $("global-search").addEventListener("input", function (e) {
      globalQ = e.target.value;
      renderAll();
    });
    $("global-search").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("global-search").blur(); } });
    $("global-clear").addEventListener("click", function () { globalQ = ""; $("global-search").value = ""; renderAll(); $("global-search").focus(); });
    $("confirm-cancel").addEventListener("click", function () { closeConfirm(); });
    $("confirm-overlay").addEventListener("click", function (e) { if (e.target === $("confirm-overlay")) closeConfirm(); });
    $("confirm-ok").addEventListener("click", function () {
      var cb = confirmCallback;
      closeConfirm();
      if (cb) cb();
    });
    $("list").addEventListener("click", function (e) {
      var btn = e.target.closest ? e.target.closest(".item") : null;
      if (btn) openDetail(btn.getAttribute("data-asin"));
    });
    $("list").addEventListener("error", function (e) {
      var img = e.target;
      if (img && img.tagName === "IMG" && img.classList.contains("cover")) {
        var span = document.createElement("span");
        span.className = "cover fallback";
        span.textContent = "No cover";
        img.replaceWith(span);
      }
    }, true);
    Array.prototype.forEach.call(document.querySelectorAll(".tabs button"), function (btn) {
      btn.addEventListener("click", function () {
        tab = btn.getAttribute("data-tab");
        try { sessionStorage.setItem("audible-library-tab", tab); } catch (e) { /* ignore */ }
        renderAll();
        window.scrollTo(0, 0);
      });
    });
    [["sort", "sort"], ["f-status", "status"], ["f-length", "length"], ["f-genre", "genre"], ["f-rating", "rating"]].forEach(function (pair) {
      $(pair[0]).addEventListener("change", function (e) { views[tab][pair[1]] = e.target.value; renderList(); });
    });
    $("show-hidden").addEventListener("change", function (e) { views[tab].showHidden = e.target.checked; renderList(); });
    $("reset-filters").addEventListener("click", function () {
      var v = views[tab];
      v.q = ""; v.status = "all"; v.length = "all"; v.genre = "all"; v.rating = "all";
      renderControls(); renderList();
    });

    $("d-close").addEventListener("click", closeDetail);
    $("overlay").addEventListener("click", function (e) { if (e.target === $("overlay")) closeDetail(); });
    $("sheet-body").addEventListener("click", function (e) {
      if (!openAsin) return;
      var t = e.target.closest ? e.target.closest("button") : null;
      if (!t) return;
      if (t.hasAttribute("data-rate")) {
        setChoice(openAsin, "r", t.getAttribute("data-rate") || null);
        refreshDetail(); renderList();
      } else if (t.id === "d-read") {
        requestAction("read", openAsin, true);
      } else if (t.id === "d-ni") {
        requestAction("ni", openAsin, true);
      } else if (t.id === "d-hide") {
        var h = !choice(openAsin).h;
        if (h) { requestAction("hide", openAsin, true); return; }
        setChoice(openAsin, "h", h);
        refreshDetail(); renderCounts(); renderList();
        toast(h ? "Hidden. Turn on “Show hidden titles” to see it again." : "Unhidden.");
      } else if (t.id === "d-unread") {
        setChoice(openAsin, "rd", false);
        refreshDetail(); renderAll();
        toast("Mark as Read undone.");
      } else if (t.id === "d-restore") {
        setChoice(openAsin, "ni", false);
        refreshDetail(); renderAll();
        toast("Restored to Up Next.");
      } else if (t.id === "d-marks") {
        var m = !choice(openAsin).m;
        if (m) { requestAction("marks", openAsin, true); return; }
        setChoice(openAsin, "m", m);
        renderAll();
        closeDetail();
        toast(m ? "Moved to Mark's Books." : "Moved back to My Library.");
      }
    });

    $("settings-btn").addEventListener("click", openSettings);
    $("s-close").addEventListener("click", closeSettings);
    $("settings-overlay").addEventListener("click", function (e) { if (e.target === $("settings-overlay")) closeSettings(); });
    $("export-copy").addEventListener("click", function () {
      var text = backupText();
      var ta = $("export-text");
      ta.value = text;
      var done = function () { $("io-msg").textContent = "Backup copied. Paste it somewhere safe, or into Import on your other device."; };
      var fallback = function () {
        ta.focus(); ta.select(); ta.setSelectionRange(0, text.length);
        var ok = false;
        try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
        $("io-msg").textContent = ok ? "Backup copied." : "Backup is in the box above. Press and hold it to copy.";
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
      else fallback();
    });
    $("export-file").addEventListener("click", function () {
      var text = backupText();
      $("export-text").value = text;
      try {
        var blob = new Blob([text], { type: "application/json" });
        var url = URL.createObjectURL(blob);
        var a = document.createElement("a");
        var d = new Date();
        var stamp = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
        a.href = url; a.download = "audible-library-backup-" + stamp + ".json";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        $("io-msg").textContent = "Backup file downloaded.";
      } catch (e) {
        $("io-msg").textContent = "Couldn't download a file here. Use Copy backup text instead.";
      }
    });
    $("import-btn").addEventListener("click", function () { doImport($("import-text").value); });
    $("import-file").addEventListener("change", function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { $("import-text").value = String(reader.result || ""); doImport(String(reader.result || "")); };
      reader.onerror = function () { $("io-msg").textContent = "Couldn't read that file."; };
      reader.readAsText(f);
      e.target.value = "";
    });
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (!$("confirm-overlay").hidden) closeConfirm();
      else if (!$("overlay").hidden) closeDetail();
      else if (!$("settings-overlay").hidden) closeSettings();
    });
    window.addEventListener("storage", function (e) {
      if (e.key === KEY) { loadChoices(); renderAll(); refreshDetail(); }
    });
  }

  loadChoices();
  refreshStatuses();
  fillGenres();
  bind();
  renderAll();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(function () { /* offline support optional */ }); });
  }
})();
