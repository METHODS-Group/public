// The organizer's draw for the Secret Santa (secret-santa-2026/draw.html). Draws one circle
// through everyone in data/signups.json and makes a private link per Santa (assets/santa-core.js).
// The draw is kept in this browser's localStorage so a reload shows the same links; nothing
// is sent anywhere, and the page never shows who drew whom.
(function () {
  'use strict';

  var STORE = 'methods-secret-santa-2026-draw';
  var Core = window.SantaCore;
  var state = { schedule: null, people: [], saved: null };
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(cls, text, onClick) {
    var b = el('button', 'btn ' + cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
  function firstName(name) { return String(name || '').trim().split(/\s+/)[0] || String(name || ''); }

  // Browser storage can be missing or full (private windows); the draw still works without it.
  function readSaved() {
    try { var v = JSON.parse(localStorage.getItem(STORE)); return v && Array.isArray(v.links) ? v : null; } catch (e) { return null; }
  }
  function writeSaved() {
    try { localStorage.setItem(STORE, JSON.stringify(state.saved)); return true; } catch (e) { return false; }
  }
  function clearSaved() {
    try { localStorage.removeItem(STORE); } catch (e) { /* nothing stored */ }
  }

  var toastTimer = null;
  function toast(text) {
    var t = document.querySelector('.toast') || document.body.appendChild(el('div', 'toast'));
    t.setAttribute('role', 'status');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2400);
  }

  function pageUrl() { return new URL('./', location.href).href; }
  function linkFor(token) { return pageUrl() + '#santa=' + token; }
  function message(name, url) {
    var s = state.schedule || {};
    var ev = s.event || {};
    var where = String(ev.where || '').replace(/\.$/, '');
    return 'Hi ' + firstName(name) + '! Your METHODS Group Secret Santa match is ready. Open your private link to see who you’re giving a gift to:\n' + url +
      '\n\nBudget: about ' + (s.budget || '$20') + '. Wrap the gift, label it with their name, and bring it to the party on ' +
      ev.label + ', ' + ev.when + ', at ' + where + '. Keep it a secret! 🎁';
  }

  // Copy to the clipboard; if that is not allowed, show the text so it can be copied by hand.
  function copy(text, done, fallbackField) {
    function manual() {
      if (fallbackField) {
        fallbackField.hidden = false;
        fallbackField.value = text;
        fallbackField.focus();
        fallbackField.select();
        toast('Copying is blocked here: the text is selected below, copy it by hand.');
      } else {
        toast('Copying is blocked in this browser.');
      }
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { toast(done); }, manual);
    } else {
      manual();
    }
  }

  function closesAt() {
    var slot = state.schedule && state.schedule.days[0].slots[0];
    var t = slot ? Date.parse(slot.closes_at) : NaN;
    return isNaN(t) ? null : t;
  }

  function renderPeople() {
    var people = state.people;
    var count = $('count');
    count.textContent = '';
    count.append(el('b', null, String(people.length)), document.createTextNode(people.length === 1 ? ' person' : ' people'));
    var names = $('names');
    names.textContent = '';
    people.forEach(function (p) { names.append(el('li', null, p.name)); });
    var t = closesAt();
    var note = $('open-note');
    var d = (state.schedule && state.schedule.deadline) || {};
    if (t != null && Date.now() < t) {
      note.hidden = false;
      note.textContent = 'Sign-ups are still open until ' + d.time + ' on ' + d.day + '. Anyone who joins after you draw names won’t be in the draw, so wait until then if you can.';
    } else {
      note.hidden = true;
    }
    $('draw-btn').disabled = people.length < 2 || !!state.saved;
    $('draw-btn').textContent = state.saved ? 'Names drawn' : 'Draw names';
  }

  function summary() {
    var saved = state.saved;
    if (!saved) return;
    var sent = saved.links.filter(function (l) { return l.sent; }).length;
    var when = new Date(saved.drawn_at);
    $('summary').textContent = 'Drawn ' + when.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' +
      when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ' for ' + saved.links.length + ' people · ' +
      sent + ' of ' + saved.links.length + ' sent';
  }

  // Who joined or left since the draw (the draw only covers the people on the list then).
  function changes() {
    var saved = state.saved;
    if (!saved || !state.schedule) return null;
    var then = {}; saved.links.forEach(function (l) { then[l.key] = l.name; });
    var now = {}; state.people.forEach(function (p) { now[Core.personKey(p)] = p.name; });
    var added = Object.keys(now).filter(function (k) { return !(k in then); }).map(function (k) { return now[k]; });
    var removed = Object.keys(then).filter(function (k) { return !(k in now); }).map(function (k) { return then[k]; });
    return added.length || removed.length ? { added: added, removed: removed } : null;
  }

  function renderLinks() {
    var saved = state.saved;
    $('result').hidden = !saved;
    $('confirm').hidden = true;
    var list = $('links');
    list.textContent = '';
    if (!saved) return;
    summary();
    var ch = changes();
    var note = $('changed-note');
    note.hidden = !ch;
    if (ch) {
      var parts = [];
      if (ch.added.length) parts.push(ch.added.join(', ') + ' joined');
      if (ch.removed.length) parts.push(ch.removed.join(', ') + ' left');
      note.textContent = 'The sign-up list changed after you drew names: ' + parts.join('; ') + '. If you haven’t sent any links yet, press Start over and draw again.';
    }
    saved.links.forEach(function (item) {
      var li = el('li', 'draw-item' + (item.sent ? ' sent' : ''));
      var who = el('div', 'draw-who');
      who.append(el('span', 'name', item.name));
      if (item.login) who.append(el('span', 'mail', '@' + item.login));
      var field = el('input', 'link-text');
      field.readOnly = true;
      field.hidden = true;
      field.setAttribute('aria-label', 'Text for ' + item.name);
      var url = linkFor(item.token);
      var acts = el('div', 'draw-acts');
      acts.append(
        button('primary', 'Copy message', function () { copy(message(item.name, url), 'Message for ' + firstName(item.name) + ' copied', field); }),
        button('ghost', 'Copy link', function () { copy(url, 'Link for ' + firstName(item.name) + ' copied', field); })
      );
      var label = el('label', 'sent-toggle');
      var box = el('input');
      box.type = 'checkbox';
      box.checked = !!item.sent;
      box.addEventListener('change', function () {
        item.sent = box.checked;
        li.classList.toggle('sent', box.checked);
        writeSaved();
        summary();
      });
      label.append(box, document.createTextNode('Sent'));
      acts.append(label);
      li.append(who, acts, field);
      list.append(li);
    });
  }

  function draw() {
    if (state.saved || state.people.length < 2) return;
    var matches = Core.draw(state.people);
    state.saved = {
      drawn_at: new Date().toISOString(),
      links: matches.map(function (m) {
        return { name: m.giver.name, login: m.giver.login || null, key: Core.personKey(m.giver), token: Core.encodeToken(m), sent: false };
      }),
    };
    var kept = writeSaved();
    renderPeople();
    renderLinks();
    toast(kept ? 'Names drawn. Send each person their link.' : 'Names drawn. This browser can’t save the draw, so send all links before leaving the page.');
    $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function fetchJson(path) {
    return fetch(path + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(path + ': HTTP ' + r.status);
      return r.json();
    });
  }
  function setStatus(s, text) { $('status').dataset.state = s; $('status-text').textContent = text; }

  function load() {
    setStatus('wait', 'Refreshing…');
    return Promise.all([fetchJson('data/schedule.json'), fetchJson('data/signups.json')])
      .then(function (res) {
        state.schedule = res[0];
        var slot = state.schedule.days[0].slots[0];
        state.people = (res[1].claims || [])
          .filter(function (c) { return c.slot === slot.id; })
          .map(function (c) { return { name: c.name, login: c.login || null }; });
        renderPeople();
        renderLinks();
        setStatus('live', 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
      })
      .catch(function (err) { setStatus('off', 'Could not load the sign-ups (' + err.message + '). Try Refresh.'); });
  }

  $('draw-btn').addEventListener('click', draw);
  $('refresh').addEventListener('click', load);
  $('copy-all').addEventListener('click', function () {
    if (!state.saved) return;
    copy(state.saved.links.map(function (l) { return l.name + ': ' + linkFor(l.token); }).join('\n'), 'All links copied');
  });
  $('start-over').addEventListener('click', function () { $('confirm').hidden = false; $('confirm-yes').focus(); });
  $('confirm-no').addEventListener('click', function () { $('confirm').hidden = true; });
  $('confirm-yes').addEventListener('click', function () {
    clearSaved();
    state.saved = null;
    renderPeople();
    renderLinks();
    toast('Draw deleted. Press Draw names to draw again.');
  });

  state.saved = readSaved();
  load();
})();
