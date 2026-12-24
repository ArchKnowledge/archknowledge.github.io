/* Turns the answers on a review page into text, and hands that to the GitHub form. Nothing is sent from here. */
(function () {
  'use strict';
  var LONGEST = 7000;  // GitHub refuses addresses of about 8,000 characters

  function compose(covers, situations, a) {
    var parts = covers.split(', ');
    if (parts.length > 2 && a.scores !== 'Yes' && a.scores !== 'Not with all of them') parts.length = 2;  // scores not judged
    var out = ['Verdict: ' + a.verdict, 'Covers: ' + parts.join(', '), 'Experience: ' + (a.experience || 'not given'), '', 'Would I give this advice?'];
    situations.forEach(function (s, i) {
      out.push((i + 1) + '. ' + s + ': ' + (a['s' + i] || 'skipped') + (a['r' + i] ? '. ' + a['r' + i] : ''));
    });
    [['About the questions', a.questions], ['Scores', a.scores], ['About the scores', a.score_remarks], ['About the sources', a.sources], ['What else should change', a.remarks]]
      .forEach(function (x) { if (x[1]) out.push('', x[0] + ': ' + x[1]); });
    return out.join('\n');
  }

  function address(url, object, text) {
    var start = url + '&title=' + encodeURIComponent('[Review] ' + object) + '&object=' + encodeURIComponent(object), full = start + '&review=' + encodeURIComponent(text);
    return full.length <= LONGEST ? { href: full, filled: true } : { href: start, filled: false };
  }

  if (typeof module !== 'undefined') { module.exports = { compose: compose, address: address }; return; }

  var $ = function (id) { return document.getElementById(id); }, form = $('review'), cases = Array.from(form.querySelectorAll('fieldset')), sent = false;
  var answers = function () {
    var a = {};
    new FormData(form).forEach(function (v, k) { a[k] = v.trim(); });
    return a;
  };
  function update() {
    var a = answers(), open = cases.some(function (_, i) { return !a['s' + i]; });
    if (!open) { $('findings-text').hidden = false; $('findings-wait').hidden = true; }  // once shown, it stays
    cases.forEach(function (f, i) { f.querySelector('.more').hidden = a['s' + i] !== 'No' && a['s' + i] !== 'It depends'; });
    $('make').disabled = !a.verdict;
    $('make-wait').hidden = Boolean(a.verdict);
  }
  function link() {
    var to = address(form.dataset.url, form.dataset.object, $('text').value);
    $('send').href = to.href;
    $('too-long').hidden = to.filled;
  }
  form.reset();  // a browser may keep answers after a reload, but not what they opened
  $('findings-text').hidden = true;
  $('findings-wait').hidden = false;
  update();
  form.addEventListener('input', function () { sent = false; $('result').hidden = true; update(); });
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    $('text').value = compose(form.dataset.covers, cases.map(function (f) { return f.dataset.advice; }), answers());
    link();
    $('copied').textContent = '';
    $('missing').hidden = true;
    $('result').hidden = false;
    $('result').focus();
  });
  $('text').addEventListener('input', link);
  function copy(copied) {
    var done = function () { sent = true; $('copied').textContent = copied; }, failed = function () { $('text').select(); $('copied').textContent = 'Copy the selected text yourself.'; };
    if (navigator.clipboard) navigator.clipboard.writeText($('text').value).then(done, failed); else failed();
  }
  // some apps open GitHub without the filled-in text, and the review would be lost: always hand it over on the clipboard too
  $('send').addEventListener('click', function () { $('missing').hidden = false; copy('Copied. Is the text missing on GitHub? Paste it there.'); });
  $('copy').addEventListener('click', function () { copy('Copied.'); });
  window.addEventListener('beforeunload', function (e) { if (!sent && Object.keys(answers()).some(function (k) { return answers()[k]; })) e.preventDefault(); });
})();
