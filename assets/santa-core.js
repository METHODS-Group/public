// Shared by the Secret Santa page (secret-santa-2026/) and its draw page: the draw itself
// and the private links that tell each Santa their match. A link carries its giver and
// recipient in an obfuscated token, so whoever sends the links out does not see the
// matches. It is not encryption: anyone who sets out to decode a token can read it.
// Loaded in the browser as window.SantaCore and in Node (scripts/test.js) with require().
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SantaCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = 1;
  var KEY_BYTES = 6;

  function defaultRandomBytes(n) {
    var b = new Uint8Array(n);
    crypto.getRandomValues(b);
    return b;
  }

  function toBase64Url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromBase64Url(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function mask(i, key) { return key[i % key.length] ^ ((i * 73 + 41) & 255); }

  // A match is { giver: { name, login }, recipient: { name, login } }; login is null for
  // someone the organizer added by hand.
  function encodeToken(match, randomBytes) {
    var payload = new TextEncoder().encode(JSON.stringify({
      v: VERSION,
      g: match.giver.name, gl: match.giver.login || null,
      r: match.recipient.name, rl: match.recipient.login || null,
    }));
    var key = (randomBytes || defaultRandomBytes)(KEY_BYTES);
    var out = new Uint8Array(1 + KEY_BYTES + payload.length);
    out[0] = VERSION;
    out.set(key, 1);
    for (var i = 0; i < payload.length; i++) out[1 + KEY_BYTES + i] = payload[i] ^ mask(i, key);
    return toBase64Url(out);
  }

  // The match a token carries, or null if the token is damaged or not a Secret Santa token.
  function decodeToken(token) {
    try {
      var bytes = fromBase64Url(token);
      if (bytes.length <= 1 + KEY_BYTES || bytes[0] !== VERSION) return null;
      var key = bytes.subarray(1, 1 + KEY_BYTES);
      var body = new Uint8Array(bytes.length - 1 - KEY_BYTES);
      for (var i = 0; i < body.length; i++) body[i] = bytes[1 + KEY_BYTES + i] ^ mask(i, key);
      var p = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      if (!p || p.v !== VERSION || typeof p.g !== 'string' || typeof p.r !== 'string' || !p.g || !p.r) return null;
      return { giver: { name: p.g, login: p.gl || null }, recipient: { name: p.r, login: p.rl || null } };
    } catch (e) {
      return null;
    }
  }

  // An unbiased random integer in [0, n), from crypto.getRandomValues unless randomBytes is given.
  function randomInt(n, randomBytes) {
    var rb = randomBytes || defaultRandomBytes;
    var limit = Math.floor(4294967296 / n) * n;
    for (;;) {
      var b = rb(4);
      var x = ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3];
      if (x < limit) return x % n;
    }
  }

  // The draw: shuffle the participants and let each give to the next one around the circle.
  // Nobody draws themselves, and with three or more people no two draw each other.
  // The matches come back sorted by giver, so the order of the list gives nothing away.
  function draw(people, randomBytes) {
    if (!people || people.length < 2) throw new Error('A draw needs at least two people');
    var order = people.slice();
    for (var i = order.length - 1; i > 0; i--) {
      var j = randomInt(i + 1, randomBytes);
      var t = order[i]; order[i] = order[j]; order[j] = t;
    }
    var matches = order.map(function (giver, k) {
      return { giver: giver, recipient: order[(k + 1) % order.length] };
    });
    return matches.sort(function (a, b) {
      return a.giver.name.localeCompare(b.giver.name) || personKey(a.giver).localeCompare(personKey(b.giver));
    });
  }

  // A stable key for a participant: the GitHub login, or the name for an entry added by hand.
  function personKey(p) {
    return p.login ? 'gh:' + String(p.login).toLowerCase() : 'name:' + String(p.name || '').trim().toLowerCase();
  }

  return { encodeToken: encodeToken, decodeToken: decodeToken, draw: draw, randomInt: randomInt, personKey: personKey, VERSION: VERSION };
});
