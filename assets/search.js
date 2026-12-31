// Search in the browser, with the same ranking as 00-system/validation/search.py: the build puts the weight of every
// word in search-words.json, and this script adds them up for the words that were asked. No dependencies.
(function () {
  'use strict';

  function words(text) {
    return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/g) || [];
  }
  function stem(word, endings) {
    if (word.length >= 9 && word.slice(-4) === 'ical') return word.slice(0, -4);
    var end = endings.find(function (s) { return word.length - s.length >= 3 && word.slice(-s.length) === s; });
    return end ? word.slice(0, -end.length) : word;
  }
  // Not more than a few decisions among the first results, so that other topics are seen too.
  function roomy(found, table) {
    var late = found.filter(function (f) { return f.e.k === table.decision && f.p < Number.MAX_VALUE; }).slice(table.most_decisions);
    var rest = found.filter(function (f) { return late.indexOf(f) < 0; }), first = rest.slice(0, table.first);
    return first.concat(found.filter(function (f) { return first.indexOf(f) < 0; }));
  }
  // The entries that fit, the best first, and the words that no topic has. The last word may be unfinished.
  function find(query, entries, table) {
    var has = Object.prototype.hasOwnProperty, get = function (o, k) { return has.call(o, k) ? o[k] : undefined; };
    var all = Array.from(new Set(words(query))), asked = all.filter(function (w) { return table.stopwords.indexOf(w) < 0; });
    if (!asked.length) asked = all;
    var stems = asked.map(function (w) { return stem(w, table.endings); }), points = new Map(), matched = new Map(), unknown = [];
    asked.forEach(function (w, n) {
      var hits = new Map(), add = function (s, counts) {
        var list = get(table.weights, s) || [];
        for (var i = 0; i < list.length; i += 2) {
          var value = list[i + 1] * counts, old = hits.get(list[i]);
          if (!old || value > old[0]) hits.set(list[i], [value, counts]);
        }
      };
      add(stems[n], 1);
      (get(table.everyday, stems[n]) || []).forEach(function (s) { add(s, table.everyday_counts); });
      if (!hits.size && n === asked.length - 1 && w.length > 1) {
        Object.keys(table.weights).forEach(function (s) { if (s.indexOf(w) === 0) add(s, table.everyday_counts); });
      }
      if (!hits.size) unknown.push(w);
      hits.forEach(function (h, i) { points.set(i, (points.get(i) || 0) + h[0]); matched.set(i, (matched.get(i) || 0) + h[1]); });
    });
    var exact = query.trim().toLowerCase(), found = [];
    entries.forEach(function (e, i) {
      var title = words(e.t).map(function (w) { return stem(w, table.endings); }), whole = title.every(function (s) { return stems.indexOf(s) >= 0; });
      var p = (points.get(i) || 0) * (matched.get(i) || 0) / asked.length;
      if (exact && (exact === e.t.toLowerCase() || exact === e.id.toLowerCase())) p = e.id ? Infinity : Number.MAX_VALUE;  // a topic before the domain or page of the same name
      else if (e.h) p = 0;  // repeats another topic: only when its name or number was asked for
      else if (whole && (p || !e.id)) p = e.id ? p * 1.5 : table.page_points;
      if (p) found.push({ e: e, p: p });
    });
    found.sort(function (a, b) { return a.p === b.p ? (a.e.t < b.e.t ? -1 : 1) : b.p - a.p; });
    if (table.most_decisions) found = roomy(found, table);
    return { found: found.map(function (f) { return f.e; }), unknown: found.length && found[0].p >= Number.MAX_VALUE ? [] : unknown, stems: stems };
  }

  if (typeof module !== 'undefined') { module.exports = { find: find }; return; }

  var MOST = 20, $ = function (id) { return document.getElementById(id); };
  var input = $('q'), list = $('search-results'), status = $('search-status'), missing = $('search-missing');
  if (!input || !list) return;
  var index = null, table = null;

  function mark(text, stems) {
    var p = document.createElement('span');
    text.split(/([\p{L}\p{M}\p{N}]+)/u).forEach(function (part) {
      var w = words(part)[0], hit = w && stems.indexOf(stem(w, table.endings)) >= 0;
      p.appendChild(hit ? Object.assign(document.createElement('mark'), { textContent: part }) : document.createTextNode(part));
    });
    return p;
  }
  function run(q) {
    list.textContent = '';
    missing.hidden = true;
    if (!words(q).length) { status.textContent = ''; return; }
    var r = find(q, index, table), n = r.found.length;
    status.textContent = (n > MOST ? 'The ' + MOST + ' best results' : n ? n + (n === 1 ? ' result' : ' results') : 'No results')
      + (n && r.unknown.length ? '. No topic mentions: ' + r.unknown.join(', ') + '. Your question may not be covered.' : '');
    missing.hidden = n > 0;
    r.found.slice(0, MOST).forEach(function (e) {
      var li = document.createElement('li'), a = document.createElement('a'), meta = document.createElement('span'), text = mark(e.s, r.stems);
      a.href = e.u;
      a.appendChild(mark(e.t, r.stems));
      meta.className = 'result-meta';
      meta.textContent = [e.k, e.k === 'Domain' ? '' : e.d, e.id].filter(Boolean).join(' · ');
      text.className = 'result-snippet';
      li.append(a, meta, text);
      list.appendChild(li);
    });
  }
  var timer;
  input.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var url = new URL(window.location.href);
      if (input.value) url.searchParams.set('q', input.value); else url.searchParams.delete('q');
      history.replaceState(null, '', url);
      if (index) run(input.value);
    }, 120);
  });
  document.querySelector('.search-form').addEventListener('submit', function (ev) { ev.preventDefault(); if (index) run(input.value); });
  input.value = new URLSearchParams(window.location.search).get('q') || '';
  status.textContent = 'Loading index…';
  Promise.all(['search-index.json', 'search-words.json'].map(function (f) {
    return fetch(f).then(function (r) { if (!r.ok) throw new Error(f); return r.json(); });
  })).then(function (data) {
    index = data[0];
    table = data[1];
    run(input.value);
    input.focus();
  }).catch(function () {
    status.textContent = 'The search index could not be loaded. Browse by domain on Explore instead.';
  });
})();
