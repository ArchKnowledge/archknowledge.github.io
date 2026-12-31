/* Decision machine in the browser: asks the questions of one decision tree and shows the advice.
   `explore` and `combine` do the same as the functions with those names in
   00-system/validation/decision_engine.py, and `turningPoints` as `turning_points` in advisor.py; a test compares them for every combination of answers.
   `compare` does the same as `fitting`, `score` and `first_place`, and `disagreements` as `score_conflicts`; a test compares those too.
   The answers live in the part of the address after '#', which a browser does not send to the server. */
(function () {
  'use strict';
  var UNKNOWN = 'unknown';

  function holds(test, value) {
    if ('equals' in test) return value === test.equals;
    if ('not_equals' in test) return value !== test.not_equals;
    if ('in' in test) return test['in'].indexOf(value) >= 0;
    if ('at_least' in test) return value >= test.at_least;
    return value <= test.at_most;
  }

  function key(value) { return value === true ? 'yes' : value === false ? 'no' : String(value); }

  // Every route the facts allow: one, or more where a fact is unknown.
  function explore(logic, facts) {
    function walk(id, facts, assumed, path, found) {
      while (id) {
        var node = logic.nodes[id], value = facts[node.fact];
        if (value === undefined) return [{ path: path, outcomes: found, stop: id }];
        if (value === UNKNOWN) {
          var routes = new Map();
          logic.facts[node.fact].candidates.forEach(function (candidate) {
            var next = Object.assign({}, facts), with_ = assumed.concat(node.fact);
            next[node.fact] = candidate;
            walk(id, next, with_, path, found).forEach(function (r) {
              var k = JSON.stringify(r.path.map(function (s) { return [s.node, s.answer]; }));
              if (!routes.has(k)) routes.set(k, r);
            });
          });
          return Array.from(routes.values());
        }
        var answer = key(node.test ? holds(node.test, value) : value), target = node.answers[answer];
        path = path.concat({ node: id, fact: node.fact, question: node.question, answer: target.label, assumed: assumed.indexOf(node.fact) >= 0 });
        id = target.next || null;
        if (target.outcome) {
          found = found.concat({ id: target.outcome, steps: path.length });
          id = logic.outcomes[target.outcome].next || null;
        }
      }
      return [{ path: path, outcomes: found, stop: null }];
    }
    return walk(logic.start, facts, [], [], []);
  }

  // What the routes have in common; `only_if` is empty when an outcome holds whatever the unknown facts are.
  function combine(routes) {
    var outcomes = new Map(), stops = [];
    routes.forEach(function (r) {
      r.outcomes.forEach(function (o) {
        if (!outcomes.has(o.id)) outcomes.set(o.id, { id: o.id, routes: 0, only_if: [] });
        var known = outcomes.get(o.id);
        known.routes += 1;
        var needs = r.path.slice(0, o.steps).filter(function (s) { return s.assumed; })
          .map(function (s) { return { fact: s.fact, question: s.question, answer: s.answer }; });
        if (!known.only_if.some(function (n) { return JSON.stringify(n) === JSON.stringify(needs); })) known.only_if.push(needs);
      });
      if (r.stop && stops.indexOf(r.stop) < 0) stops.push(r.stop);
    });
    return {
      outcomes: Array.from(outcomes.values()).map(function (o) {
        return { id: o.id, only_if: o.routes === routes.length ? [] : o.only_if };
      }),
      stops: stops
    };
  }

  // The answers that the visitor gave and that every route shares, by question of the tree.
  function steps(routes) {
    var known = new Map();
    routes.forEach(function (r) { r.path.forEach(function (s) { if (!s.assumed && !known.has(s.node)) known.set(s.node, s); }); });
    return known;
  }

  // For every answer that was used: the outcomes, or the next question, when only that answer is different.
  function turningPoints(logic, facts) {
    var routes = explore(logic, facts), now = combine(routes), before = steps(routes), found = [], seen = {}, asked = {};
    if (now.stops.length) return found;
    function ids(r) { return r.outcomes.map(function (o) { return o.id; }); }
    var same = ids(now).sort().join();
    before.forEach(function (step) {
      if (asked[step.fact]) return;
      asked[step.fact] = true;
      logic.facts[step.fact].candidates.forEach(function (candidate) {
        var other = Object.assign({}, facts);
        other[step.fact] = candidate;
        var newRoutes = explore(logic, other), then = combine(newRoutes);
        var turn = Array.from(steps(newRoutes).values()).find(function (s) { return s.fact === step.fact && before.has(s.node) && before.get(s.node).answer !== s.answer; });
        if (!turn || (!then.stops.length && ids(then).sort().join() === same)) return;
        var point = { node: turn.node, fact: step.fact, other_answer: turn.answer, outcomes: ids(then), stops: then.stops, together: newRoutes.length === 1 }, k = JSON.stringify(point);
        if (!seen[k]) { seen[k] = true; found.push(point); }
      });
    });
    return found;
  }

  // The options that have a place in this situation, best score first, with the visitor's weights. It knows no other answers.
  function compare(model, facts, weights) {
    var options = model.options.filter(function (o) {
      return (o.only_when || []).every(function (c) { var v = facts[c.fact]; return v === UNKNOWN || (v !== undefined && holds(c, v)); });
    });
    function ranking(w) {
      var total = model.criteria.reduce(function (n, c) { return n + w[c.id]; }, 0) || 1;
      return options.map(function (o) {
        var sum = model.criteria.reduce(function (n, c) { return n + w[c.id] * o.scores[c.id]; }, 0);
        return { option: o, score: Math.round(1000 * sum / (total * model.scale.max)) / 10 };
      }).sort(function (a, b) { return b.score - a.score; });
    }
    function first(w) {
      var list = ranking(w);
      return list.filter(function (x) { return x.score === list[0].score; }).map(function (x) { return x.option.label; }).sort();
    }
    var now = first(weights), changes = [];
    model.criteria.forEach(function (c) {
      var twice = Object.assign({}, weights);
      twice[c.id] = 2 * weights[c.id];
      var then = first(twice);
      if (then.join('|') !== now.join('|')) changes.push({ criterion: c.name, options: then });
    });
    return { ranking: ranking(weights), first: now, changes: changes };
  }

  // Where another option scores higher than the first option of an outcome. `outcomes`: [{id, options: [title]}]
  function disagreements(outcomes, ranking) {
    return outcomes.map(function (o) {
      if (!o.options.length) return null;
      var mine = ranking.find(function (x) { return x.option.outcome === o.id; }) ||
        ranking.find(function (x) { return !x.option.outcome && x.option.label.toLowerCase() === o.options[0].toLowerCase(); });
      var higher = mine ? ranking.filter(function (x) { return x.score > mine.score; }) : [];
      return higher.length ? { outcome: o.id, first: mine.option.label, higher: higher.map(function (x) { return x.option.label; }) } : null;
    }).filter(Boolean);
  }

  // ------------------------------------------------------------------ words
  function names(list) { return list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1]; }
  function sayValue(logic, fact, value) {
    var spec = logic.facts[fact];
    if (value === UNKNOWN) return 'I don’t know';
    if (spec.type === 'number') return value + ' ' + spec.unit;
    return spec.type === 'choice' ? spec.values[value] : value ? 'Yes' : 'No';
  }
  // 'no', or for a limit in the tree: 'less than 2 minutes'
  function sayOther(logic, point) {
    var test = logic.nodes[point.node].test, spec = logic.facts[point.fact], yes = point.other_answer === 'yes';
    if (!test) return point.other_answer;
    if ('at_least' in test) return (yes ? 'at least ' : 'less than ') + test.at_least + ' ' + spec.unit;
    if ('at_most' in test) return (yes ? 'at most ' : 'more than ') + test.at_most + ' ' + spec.unit;
    var op = Object.keys(test)[0], values = [].concat(test[op]).map(function (v) { return sayValue(logic, point.fact, v); }).join(' or ');
    return (yes === (op !== 'not_equals') ? '' : 'not ') + values;
  }
  function sayThen(logic, point) {
    return point.outcomes.map(function (o) { return logic.outcomes[o].label; })
      .concat(point.stops.map(function (n) { return 'one more question, “' + logic.facts[logic.nodes[n].fact].question + '”'; })).join(point.together ? '; and ' : '; or ');
  }

  // A draft decision record as Markdown. The decision stays open. `chosen`: {criterion: 0, 1 or 2}; `page`: {date, address, root}
  function record(logic, given, chosen, page) {
    var facts = Object.fromEntries(given), outcomes = combine(explore(logic, facts)).outcomes, model = logic.comparison, lines = [];
    function add() { lines.push.apply(lines, arguments); }
    function ref(o) { return o.href ? '[' + o.title + '](' + new URL(o.href, page.root).href + ')' : o.title; }
    add('# ' + logic.decision.title, '', '**Status:** open. This is a draft from ' + page.date + '; nobody has decided yet.', '', '## Situation', '', '_To fill in: the system, the data and the reason to decide now._', '');
    given.forEach(function (p) { add('- ' + logic.facts[p[0]].question + ' **' + sayValue(logic, p[0], p[1]) + '**'); });
    add('', '## Advice', '');
    outcomes.forEach(function (found) {
      var o = logic.outcomes[found.id];
      add('### ' + o.label, '');
      found.only_if.forEach(function (needs, i) { add((i ? 'Or if: ' : 'Only if: ') + needs.map(function (s) { return s.question + ' **' + s.answer + '**'; }).join('; ') + '.', ''); });
      o.options.forEach(function (x, i) {
        add((i + 1) + '. **' + ref(x) + '**' + (x.summary ? ': ' + x.summary : ''));
        (x.disadvantages || []).forEach(function (t) { add('   - Downside: ' + t); });
        (x.risks || []).forEach(function (t) { add('   - Risk: ' + t); });
      });
      if (o.options.length) add('');
      o.avoid.forEach(function (x) { add('Avoid: ' + ref(x) + '.', ''); });
    });
    var points = turningPoints(logic, facts);
    if (points.length) {
      add('## Look at this again if', '');
      points.forEach(function (p) { add('- the answer to “' + logic.facts[p.fact].question + '” becomes ' + sayOther(logic, p) + '. The advice is then: ' + sayThen(logic, p) + '.'); });
      add('');
    }
    var weights = {};
    if (model) model.criteria.forEach(function (c) { weights[c.id] = c.weight * chosen[c.id]; });
    if (model && model.criteria.some(function (c) { return weights[c.id]; })) {
      var r = compare(model, facts, weights), rank = 0;
      add('## Comparison', '', 'What counts: ' + model.criteria.map(function (c) { return c.name + ' (' + ['not', 'normally', 'double'][chosen[c.id]] + ')'; }).join('; ') + '.', '');
      r.ranking.forEach(function (x, i) {
        if (!i || x.score !== r.ranking[i - 1].score) rank = i + 1;
        add('- Place ' + rank + ': ' + ref({ title: x.option.label, href: x.option.href }));
      });
      add('', 'The scores behind this order are general judgements. They do not look at the situation, so they do not change the advice.', '');
    }
    add('## Decision', '', '**Open.** ' + logic.decided_by + ' takes the decision.', '', '_To fill in: the chosen option, the reason (also when it differs from the advice), who decided and when._', '',
      '## Consequences', '', '_To fill in: what the chosen option means here. The downsides and risks above are a start._', '',
      '## Where the advice comes from', '', '- ' + logic.tree.title + ' ' + logic.tree.id + ', version ' + logic.tree.version + (model ? '; ' + model.model.title + ' ' + model.model.id + ', version ' + model.model.version : ''),
      '- ' + (logic.draft ? 'It is draft knowledge that no architect has approved.' : 'It is approved knowledge.'), '- The same answers again: <' + page.address + '>', '');
    return lines.join('\n');
  }

  if (typeof module !== 'undefined') { module.exports = { explore: explore, combine: combine, turningPoints: turningPoints, compare: compare, disagreements: disagreements, record: record }; return; }

  // ------------------------------------------------------------------ page
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      if (k === 'onclick') e.addEventListener('click', attrs[k]); else e.setAttribute(k, attrs[k]);
    });
    [].concat(children || []).forEach(function (c) { if (c) e.append(c); });
    return e;
  }

  document.addEventListener('DOMContentLoaded', function () {
    var machine = document.getElementById('machine');
    var logic = JSON.parse(document.getElementById('decision-data').textContent);
    var root = document.querySelector('meta[name="akg-root"]').content;
    var moved = false;   // move the focus only after the visitor did something
    var onWeights;       // what to do when the visitor changes what matters
    var WEIGHT = 'weight.';   // in the address: weight.<criterion>=0 or 2

    function read(fact, text) {
      var spec = logic.facts[fact];
      if (!spec) return undefined;
      if (text === UNKNOWN) return UNKNOWN;
      if (spec.type === 'boolean') return text === 'yes' ? true : text === 'no' ? false : undefined;
      if (spec.type === 'choice') return spec.answers.indexOf(text) >= 0 ? text : undefined;
      var n = text.trim() === '' ? NaN : Number(text);
      return isFinite(n) && !(n < spec.min) && !(n > spec.max) ? n : undefined;
    }
    function answers() {   // [[fact, value]] in the order they were given
      return Array.from(new URLSearchParams(location.hash.slice(1))).map(function (p) { return [p[0], read(p[0], p[1])]; })
        .filter(function (p) { return p[1] !== undefined; });
    }
    function write(list, weights) {
      return new URLSearchParams(list.map(function (p) { return [p[0], key(p[1])]; })
        .concat(Object.keys(weights).filter(function (c) { return weights[c] !== 1; }).map(function (c) { return [WEIGHT + c, weights[c]]; }))).toString();
    }
    function chosenWeights() {   // {criterion: 0, 1 or 2}; 1 when the visitor chose nothing
      var given = new URLSearchParams(location.hash.slice(1)), found = {};
      (logic.comparison ? logic.comparison.criteria : []).forEach(function (c) {
        var text = given.get(WEIGHT + c.id);
        found[c.id] = text === '0' || text === '2' ? Number(text) : 1;
      });
      return found;
    }
    function say(fact, value) { return sayValue(logic, fact, value); }
    function go(list, startAgain) {
      moved = true;
      var next = write(list, startAgain ? {} : chosenWeights());
      if (next === location.hash.slice(1)) render(); else location.hash = next;
    }
    function turns(points) {
      return points.length ? el('ul', { 'class': 'turns muted' }, points.map(function (p) {
        return el('li', {}, 'If ' + sayOther(logic, p) + ': ' + sayThen(logic, p));
      })) : null;
    }
    function link(o) { return o.href ? el('a', { href: root + o.href }, o.title) : document.createTextNode(o.title); }
    function points(title, items) {
      return items && items.length ? [el('p', { 'class': 'points-title' }, title), el('ul', {}, items.map(function (t) { return el('li', {}, t.title ? link(t) : t); }))] : [];
    }

    function askFor(fact, given) {
      var spec = logic.facts[fact];
      function answer(value) { return function () { go(given.concat([[fact, value]])); }; }
      var head = el('h2', { id: 'question', tabindex: '-1' }, spec.question), controls;
      if (spec.type === 'number') {
        var limits = [spec.min !== undefined ? 'from ' + spec.min : '', spec.max !== undefined ? 'to ' + spec.max : ''].filter(Boolean).join(' ');
        var input = el('input', { id: 'number', type: 'number', step: 'any', required: '', inputmode: 'decimal' });
        ['min', 'max'].forEach(function (k) { if (spec[k] !== undefined) input.setAttribute(k, spec[k]); });
        controls = el('form', { 'class': 'answers' }, [el('label', { 'for': 'number' }, 'Number of ' + spec.unit + (limits ? ' (' + limits + ')' : '')), input,
          el('button', { 'class': 'btn btn-primary', type: 'submit' }, 'Next')]);
        controls.addEventListener('submit', function (ev) { ev.preventDefault(); answer(Number(input.value))(); });
      } else {
        controls = el('div', { 'class': 'answers', role: 'group', 'aria-labelledby': 'question' }, spec.answers.map(function (a) {
          var value = read(fact, a);
          return el('button', { 'class': 'btn btn-primary', type: 'button', onclick: answer(value) }, say(fact, value));
        }));
      }
      controls.append(el('button', { 'class': 'btn btn-secondary', type: 'button', onclick: answer(UNKNOWN) }, 'I don’t know'));
      return el('section', { 'class': 'question', 'aria-labelledby': 'question' }, [el('p', { 'class': 'eyebrow' }, 'Question ' + (given.length + 1)), head, controls]);
    }

    function option(o) {
      return el('li', {}, [el('h4', {}, link(o)), el('p', { 'class': 'muted' }, o.trust), o.summary ? el('p', {}, o.summary) : null]
        .concat(points('Downsides', o.disadvantages), points('Risks', o.risks), points('Example products, not a recommendation', o.example_products)));
    }
    function advice(outcome, i, all) {
      var o = logic.outcomes[outcome.id], parts = [el('h3', {}, o.label)];
      outcome.only_if.forEach(function (needs, i) {
        parts.push(el('div', { 'class': 'only-if' }, [el('p', {}, i ? 'Or if:' : 'Only if:'),
          el('ul', {}, needs.map(function (s) { return el('li', {}, [s.question + ' ', el('strong', {}, s.answer)]); }))]));
      });
      if (o.options.length) parts.push(el('ol', { 'class': 'options' }, o.options.map(option)));
      o.avoid.forEach(function (a) {
        // one warning is enough, unless the first holds only under a condition
        if (all.slice(0, i).some(function (x) { return !x.only_if.length && logic.outcomes[x.id].avoid.some(function (b) { return b.title === a.title; }); })) return;
        parts.push(el('div', { 'class': 'notice' }, [el('p', {}, ['Avoid: ', link(a)])].concat(points('Leads to', a.consequences), points('Instead', a.remediation))));
      });
      return el('section', { 'class': 'outcome' }, parts);
    }

    // What matters to the visitor, and how the options compare then. The tree keeps the last word.
    function comparison(given, outcomes) {
      var model = logic.comparison, facts = Object.fromEntries(given), results = el('div', {});
      var advised = outcomes.map(function (o) { return { id: o.id, options: logic.outcomes[o.id].options.map(function (x) { return x.title; }) }; });
      function isAdvised(o) {
        return advised.some(function (a) { return o.outcome ? o.outcome === a.id : a.options.length && a.options[0].toLowerCase() === o.label.toLowerCase(); });
      }
      function show() {
        var chosen = chosenWeights(), weights = {}, own = false;
        model.criteria.forEach(function (c) { weights[c.id] = c.weight * chosen[c.id]; own = own || chosen[c.id] !== 1; });
        if (!model.criteria.some(function (c) { return weights[c.id]; })) {
          return results.replaceChildren(el('p', { role: 'status' }, 'Choose at least one thing that matters.'));
        }
        var r = compare(model, facts, weights), rank = 0;
        var open = Array.from(results.querySelectorAll('details[open]')).map(function (d) { return d.getAttribute('data-option'); });
        var first = names(r.first) + (r.first.length > 1 ? ' share the first place.' : ' comes first.');
        var parts = [el('p', { role: 'status' }, el('strong', {}, (own ? 'With what matters to you: ' : 'When everything counts the same: ') + first)),
          r.changes.length ? el('ul', { 'class': 'muted turns' }, r.changes.map(function (c) {
            return el('li', {}, 'If “' + c.criterion + '” counts twice as much as now: ' + names(c.options) + (c.options.length > 1 ? ' share the first place.' : ' comes first.'));
          })) : el('p', { 'class': 'muted' }, 'That stays the same when any one of these things counts twice as much as now.')];
        if (own) disagreements(advised, r.ranking).forEach(function (d) {
          parts.push(el('div', { 'class': 'notice' }, el('p', {}, names(d.higher) + (d.higher.length > 1 ? ' score' : ' scores') + ' higher than the advice, ' + d.first +
            '. The advice looks at your situation, and this comparison does not, so the advice stays the same. Do look at the reasons for the difference.')));
        });
        parts.push(el('ol', { 'class': 'ranking' }, r.ranking.map(function (x, i) {
          if (!i || x.score !== r.ranking[i - 1].score) rank = i + 1;
          var o = x.option, why = el('details', { 'data-option': o.label }, [el('summary', {}, 'Scores and reasons'), el('ul', {}, model.criteria.map(function (c) {
            return el('li', { 'class': weights[c.id] ? '' : 'muted' }, [c.name + ': ', el('strong', {}, o.scores[c.id] + ' of ' + model.scale.max), '. ' + o.because[c.id] + (weights[c.id] ? '' : ' (does not count)')]);
          }))]);
          why.open = open.indexOf(o.label) >= 0;
          var bar = el('span', { 'class': 'bar', 'aria-hidden': 'true' }, el('span', {}));
          bar.firstChild.style.width = x.score + '%';
          return el('li', {}, [el('p', {}, [el('span', { 'class': 'place' }, rank + '. '), link({ title: o.label, href: o.href }), isAdvised(o) ? el('span', { 'class': 'badge' }, 'the advice') : null]), bar, why]);
        })));
        var left = model.options.filter(function (o) { return !r.ranking.some(function (x) { return x.option === o; }); });
        if (left.length) parts.push(el('p', { 'class': 'muted' }, 'Left out, because it does not fit your answers: ' + left.map(function (o) { return o.label + ' (only if: ' + o.only_when_text + ')'; }).join('; ') + '.'));
        results.replaceChildren.apply(results, parts);
      }
      var form = el('div', { 'class': 'weights' }, model.criteria.map(function (c) {
        var pick = el('select', { id: WEIGHT + c.id }, [[1, 'Counts normally'], [2, 'Counts double'], [0, 'Does not count']].map(function (p) { return el('option', { value: p[0] }, p[1]); }));
        pick.value = String(chosenWeights()[c.id]);
        pick.addEventListener('change', function () {
          var next = chosenWeights();
          next[c.id] = Number(pick.value);
          history.replaceState(null, '', '#' + write(given, next));   // no jump and no new step in the history
          show();
          onWeights();
        });
        return el('div', {}, [el('label', { 'for': WEIGHT + c.id }, c.name), pick]);
      }));
      show();
      return el('section', { 'class': 'compare', 'aria-labelledby': 'compare' }, [el('h2', { id: 'compare' }, 'What matters most to you?'),
        el('p', {}, 'Compare the options in general. Say what counts more or less for you, and see whether the order changes.'), form, results,
        el('p', { 'class': 'muted' }, ['The scores, from ' + model.scale.min + ' (worst) to ' + model.scale.max + ' (best), are our own judgement and not measurements. From ', link(model.model), ', version ' + model.model.version + '.'])]);
    }

    // The advice as a text that the visitor can keep. It is made here, in the browser.
    function takeAway(given) {
      var text = el('pre', { tabindex: '0', 'aria-label': 'The draft as text' }), said = el('p', { role: 'status', 'class': 'muted' });
      function make() {
        return record(logic, given, chosenWeights(), { date: new Date().toLocaleDateString('en-CA'), address: location.href, root: new URL(root || './', location.href).href });
      }
      var shown = el('details', {}, [el('summary', {}, 'Show the text'), text]);
      shown.addEventListener('toggle', function () { if (shown.open) text.textContent = make(); });
      onWeights = function () { said.textContent = ''; if (shown.open) text.textContent = make(); };
      function copy() {
        Promise.resolve().then(function () { return navigator.clipboard.writeText(make()); })
          .then(function () { said.textContent = 'Copied.'; }, function () { shown.open = true; said.textContent = 'Your browser does not allow copying. Select the text below.'; });
      }
      function save() {
        var a = el('a', { href: URL.createObjectURL(new Blob([make()], { type: 'text/markdown' })), download: logic.decision.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.md' });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
      }
      return el('section', { 'class': 'take-away', 'aria-labelledby': 'take-away' }, [el('h2', { id: 'take-away' }, 'Take it with you'),
        el('p', {}, 'A draft for your own decision record: your answers, the advice with its downsides, and what would change it. The decision itself stays open, for you to fill in.'),
        el('div', { 'class': 'answers' }, [el('button', { type: 'button', 'class': 'btn btn-secondary', onclick: copy }, 'Copy the text'),
          el('button', { type: 'button', 'class': 'btn btn-secondary', onclick: save }, 'Download as a file')]), said, shown]);
    }

    function render() {
      onWeights = function () {};
      var given = answers(), result = combine(explore(logic, Object.fromEntries(given)));
      var parts = [];
      if (result.stops.length) parts.push(askFor(logic.nodes[result.stops[0]].fact, given));
      else {
        var depends = result.outcomes.some(function (o) { return o.only_if.length; });
        parts.push(el('section', { 'class': 'advice', 'aria-labelledby': 'advice' }, [
          el('p', { 'class': 'eyebrow' }, 'Advice'),
          el('h2', { id: 'advice', tabindex: '-1' }, depends ? 'It depends on what you do not know yet' : 'What fits your situation')]
          .concat(result.outcomes.map(advice), el('p', { 'class': 'muted' }, (logic.draft ? 'This is advice from draft knowledge that no architect has approved. ' : 'This is advice. ') + logic.decided_by + ' takes the decision.'))));
        if (logic.comparison) parts.push(comparison(given, result.outcomes));
        parts.push(takeAway(given));
      }
      if (given.length) {
        var points_ = turningPoints(logic, Object.fromEntries(given));
        parts.push(el('section', { 'class': 'given', 'aria-labelledby': 'given' }, [el('h2', { id: 'given' }, 'Your answers'),
          points_.length ? el('p', { 'class': 'muted' }, 'Under an answer you see what the advice would be if only that answer were different.') : null,
          el('ol', {}, given.map(function (p, i) {
            var q = logic.facts[p[0]].question;
            return el('li', {}, [el('span', {}, q), ' ', el('strong', {}, say(p[0], p[1])), ' ',
              el('button', { type: 'button', 'class': 'link-button', 'aria-label': 'Change the answer to: ' + q, onclick: function () { go(given.slice(0, i)); } }, 'Change'),
              turns(points_.filter(function (t) { return t.fact === p[0]; }))]);
          })),
          el('button', { type: 'button', 'class': 'btn btn-secondary', onclick: function () { go([], true); } }, 'Start again')]));
      }
      machine.replaceChildren.apply(machine, parts);
      if (moved) { var h = document.getElementById(result.stops.length ? 'question' : 'advice'); h.focus({ preventScroll: true }); machine.scrollIntoView({ block: 'start' }); }
    }

    window.addEventListener('hashchange', function () { moved = true; render(); });
    document.getElementById('whole-tree').open = false;
    machine.hidden = false;
    render();
  });
})();
