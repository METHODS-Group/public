// Renders the Secret Santa page (secret-santa-2026/) from data/schedule.json and data/signups.json,
// and shows a Santa their match when they open the private link from the draw (#santa=<token>;
// see assets/santa-core.js and draw.html). Joining, editing, and leaving open pre-filled GitHub
// issue forms; the Record sign-up workflow (scripts/process.js) validates them and commits
// data/signups.json.
(function () {
  'use strict';

  // Local-testing fallback. On GitHub Pages the owner and repo come from the URL.
  var CONFIG = { owner: 'METHODS-Group', repo: 'public' };

  function repoInfo() {
    var host = location.hostname;
    if (/\.github\.io$/i.test(host)) {
      var owner = host.split('.')[0];
      var seg = location.pathname.split('/').filter(Boolean)[0];
      if (owner && seg) return { owner: owner, repo: seg };
    }
    return CONFIG;
  }

  var repo = repoInfo();
  var issuesBase = 'https://github.com/' + repo.owner + '/' + repo.repo + '/issues';
  var PREFIX = { santa: 'Santa: ', 'santa-update': 'Santa update: ', cancel: 'Cancel: ' };

  // A pre-filled issue form. The edit form is filled with the current entry.
  function issueUrl(template, slot, claim) {
    var q = '?template=' + template + '.yml' +
      '&title=' + encodeURIComponent(PREFIX[template] + slot.label) +
      '&slot=' + encodeURIComponent(slot.id);
    if (claim) {
      q += '&name=' + encodeURIComponent(claim.name || '') +
        '&hints=' + encodeURIComponent(claim.hints || '');
    }
    return issuesBase + '/new' + q;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function link(cls, text, href) {
    var a = el('a', 'btn ' + cls, text);
    a.href = href; a.target = '_blank'; a.rel = 'noopener';
    return a;
  }
  function time(iso) {
    var t = Date.parse(iso);
    return isNaN(t) ? null : t;
  }
  function firstName(name) {
    return String(name || '').trim().split(/\s+/)[0] || String(name || '');
  }
  // End a sentence with a period unless it already ends with one ("170 Hope St.").
  function stop(s) {
    s = String(s || '').trim();
    return /[.!?]$/.test(s) ? s : s + '.';
  }
  // "in 4 days", "in 5 hours", "in 20 minutes".
  function fromNow(ms) {
    var min = Math.max(1, Math.round(ms / 60000));
    if (min < 60) return 'in ' + min + (min === 1 ? ' minute' : ' minutes');
    var h = Math.round(min / 60);
    if (h < 36) return 'in ' + h + (h === 1 ? ' hour' : ' hours');
    return 'in ' + Math.round(h / 24) + ' days';
  }

  var state = { schedule: null, signups: null };

  function santaSlot(schedule) {
    var slots = schedule.days.reduce(function (all, d) { return all.concat(d.slots); }, []);
    return slots.filter(function (s) { return s.kind === 'santa'; })[0] || slots[0];
  }
  function isClosed(slot, now) {
    var t = time(slot.closes_at);
    return !slot.open || (t != null && now >= t);
  }

  // The join box: the button and the deadline while sign-ups are open, a short status after.
  function renderJoin(schedule, slot, now) {
    var box = document.getElementById('join');
    var btn = document.getElementById('join-btn');
    var text = document.getElementById('join-text');
    var ev = schedule.event || {};
    text.textContent = '';
    if (!isClosed(slot, now)) {
      box.classList.remove('closed');
      btn.hidden = false;
      btn.href = issueUrl('santa', slot);
      text.append(document.createTextNode('Opens a pre-filled GitHub form: add your name and, if you like, a few gift hints, then submit it. Your name appears below within about a minute. You need to be signed in to GitHub. '));
      var t = time(slot.closes_at);
      var d = schedule.deadline || {};
      if (t != null) text.append(el('span', 'when', 'Sign-ups close ' + fromNow(t - now) + (d.day ? ', at ' + d.time + ' on ' + d.day : '') + '.'));
      return;
    }
    box.classList.add('closed');
    btn.hidden = true;
    var end = time(ev.end);
    var drawn = time(schedule.draw && schedule.draw.done_by);
    if (end != null && now >= end) {
      text.textContent = 'The gift exchange took place on ' + ev.label + '. Thanks for taking part!';
    } else if (drawn != null && now >= drawn) {
      text.textContent = 'Sign-ups are closed and names have been drawn: look for your private link on Slack. Gift exchange: ' + stop(ev.label + ', ' + ev.when + ', at ' + ev.where);
    } else {
      text.textContent = 'Sign-ups are closed. Names are drawn on ' + schedule.draw.label + ', and each Santa gets a private link on Slack. Gift exchange: ' + stop(ev.label + ', ' + ev.when + ', at ' + ev.where);
    }
  }

  // One card per person: name, GitHub login, gift hints, and their edit/leave links.
  function renderPeople(slot, claims, now) {
    var list = document.getElementById('people');
    list.textContent = '';
    var closed = isClosed(slot, now);
    if (!claims.length) {
      list.append(el('li', 'empty', closed ? 'No one signed up.' : 'No one has signed up yet. Be the first!'));
      return;
    }
    claims.forEach(function (c) {
      var li = el('li', 'elf');
      var head = el('div', 'elf-head');
      head.append(el('span', 'name', c.name));
      if (c.login) head.append(el('span', 'mail', '@' + c.login));
      li.append(head);
      li.append(el('p', 'hints' + (c.hints ? '' : ' none'), c.hints || 'No gift hints yet'));
      if (c.login) {
        var acts = el('div', 'acts');
        acts.append(link('link', 'Edit my sign-up', issueUrl('santa-update', slot, c)));
        // After the deadline the list is locked for the draw; leaving goes through Brendan.
        if (!(slot.lock_after_close && closed)) acts.append(link('link', 'Leave the Secret Santa', issueUrl('cancel', slot)));
        li.append(acts);
      }
      list.append(li);
    });
  }

  function render() {
    var schedule = state.schedule;
    var now = Date.now();
    var slot = santaSlot(schedule);
    var claims = (state.signups.claims || []).filter(function (c) { return c.slot === slot.id; });
    renderJoin(schedule, slot, now);
    renderPeople(slot, claims, now);
    var count = document.getElementById('count');
    count.textContent = '';
    count.append(el('b', null, String(claims.length)), document.createTextNode(' signed up'));
  }

  // ---- The private reveal: #santa=<token> from the organizer's draw page. ----

  var reveal = { match: null };
  var R = function (id) { return document.getElementById(id); };

  function tokenFromHash() {
    var m = /(?:^#|&)(?:santa|s)=([A-Za-z0-9_-]+)/.exec(location.hash || '');
    return m ? m[1] : null;
  }

  // The recipient's current entry (for their latest name and hints), if it is still on the list.
  function currentEntry(person) {
    var claims = state.signups && state.signups.claims;
    if (!claims || !window.SantaCore) return null;
    var key = window.SantaCore.personKey(person);
    for (var i = 0; i < claims.length; i++) {
      if (window.SantaCore.personKey(claims[i]) === key) return claims[i];
    }
    return null;
  }

  function fillReveal() {
    var match = reveal.match;
    if (!match) return;
    var entry = currentEntry(match.recipient);
    R('reveal-name').textContent = entry ? entry.name : match.recipient.name;
    var hints = R('reveal-hints');
    var text = entry && entry.hints;
    hints.textContent = text || (state.signups
      ? 'No gift hints yet. If they add some, they will show up here.'
      : 'Their gift hints could not be loaded. Refresh the page to try again.');
    hints.className = text ? '' : 'none';
    var schedule = state.schedule || {};
    var ev = schedule.event || { label: 'Friday, December 18', when: '5–7 pm', where: '170 Hope St.' };
    var todo = R('reveal-todo');
    todo.textContent = '';
    [
      'Spend about ' + (schedule.budget || '$20') + '.',
      stop('Wrap it, label it with their name (not yours), and bring it to the party on ' + ev.label + ', ' + ev.when + ', at ' + ev.where),
      'Keep it a secret until then!',
    ].forEach(function (t) { todo.append(el('li', null, t)); });
  }

  function showReveal() {
    var sec = R('reveal');
    var token = tokenFromHash();
    R('reveal-body').hidden = true;
    R('reveal-body').classList.remove('pop');
    R('reveal-note').hidden = false;
    if (!token) {
      sec.hidden = true;
      reveal.match = null;
      return;
    }
    sec.hidden = false;
    var match = window.SantaCore ? window.SantaCore.decodeToken(token) : null;
    reveal.match = match;
    if (!match) {
      sec.classList.add('broken');
      R('reveal-hi').textContent = 'This link doesn’t look right';
      R('reveal-note').textContent = 'Part of it may have been cut off when it was copied. Ask Brendan to send it again.';
      R('reveal-btn').hidden = true;
      return;
    }
    sec.classList.remove('broken');
    R('reveal-hi').textContent = 'Hi ' + firstName(match.giver.name) + '! Your match is ready.';
    R('reveal-note').textContent = 'This link is just for you. Make sure no one is looking over your shoulder, then press the button.';
    R('reveal-btn').hidden = false;
    fillReveal();
  }

  R('reveal-btn').addEventListener('click', function () {
    var body = R('reveal-body');
    body.hidden = false;
    body.classList.add('pop');
    R('reveal-btn').hidden = true;
    R('reveal-note').hidden = true;
    R('reveal-name').focus({ preventScroll: true });
    // On a phone the card starts below the key facts; bring the whole card into view.
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    R('reveal').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  });
  R('reveal-hide').addEventListener('click', function () {
    R('reveal-body').hidden = true;
    R('reveal-body').classList.remove('pop');
    R('reveal-btn').hidden = false;
    R('reveal-note').hidden = false;
    R('reveal-btn').focus();
  });
  window.addEventListener('hashchange', showReveal);

  // ---- Loading ----

  function fetchJson(path) {
    return fetch(path + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(path + ': HTTP ' + r.status);
      return r.json();
    });
  }

  var status = R('status');
  var statusText = R('status-text');
  function setStatus(s, text) { status.dataset.state = s; statusText.textContent = text; }

  function load() {
    setStatus('wait', 'Refreshing…');
    return Promise.all([fetchJson('data/schedule.json'), fetchJson('data/signups.json')])
      .then(function (res) {
        state.schedule = res[0];
        state.signups = res[1];
        render();
        fillReveal();
        setStatus('live', 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ' · refresh to see new sign-ups');
      })
      .catch(function (err) {
        setStatus('off', 'Could not load the sign-ups (' + err.message + '). Try Refresh.');
        fillReveal();
      });
  }

  R('my-issues').href = issuesBase + '?q=' + encodeURIComponent('is:issue author:@me');
  R('refresh').addEventListener('click', load);
  showReveal();
  load();
})();
