'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseBody, apply, templateFor } = require('./process.js');

// The meeting/group logic is tested against the archived visitor sheet; the presentation
// logic (at the end of this file) against the live sheet in data/.
const THOMAS = path.join(__dirname, '..', 'thomas-visit-2026', 'data');
const schedule = JSON.parse(fs.readFileSync(path.join(THOMAS, 'schedule.json'), 'utf8'));
const ROOM_105 = "Room 105 (Thomas's visiting scholar office, 182 George St)";
const ROOM_303 = "Room 303 (Brendan's office, 182 George St)";

function claimBody(slot, name, room, email) {
  return [
    `### Slot\n\n${slot}`,
    `### Your name\n\n${name}`,
    `### Room\n\n${room}`,
    `### Email (optional, for a calendar invite)\n\n${email || '_No response_'}`,
  ].join('\n\n');
}
function joinBody(slot, name, email) {
  return `### Slot\n\n${slot}\n\n### Your name\n\n${name}\n\n### Email (optional, for a calendar invite)\n\n${email || '_No response_'}`;
}

// Requests default to a clock reading from before any `closes_at` deadline, so
// the tests keep passing after the real deadlines; tests about deadlines pass their own `now`.
const OPEN_TIME = '2026-10-12T09:00:00-04:00';
let n = 1;
function req(template, body, login, title) {
  return { template, fields: parseBody(body), login, number: n++, created_at: '2026-10-08T12:00:00Z', title: title || '', now: OPEN_TIME };
}

test('parseBody reads issue-form sections and maps _No response_ to null', () => {
  const f = parseBody(claimBody('wed-1000', 'Ada Lovelace', ROOM_105));
  assert.deepEqual(f, { slot: 'wed-1000', name: 'Ada Lovelace', room: ROOM_105, email: null });
});

test('claims, capacity, duplicates, cancel', () => {
  let s = { claims: [] };
  let r = apply(s, schedule, req('claim', claimBody('wed-1000', 'Ada Lovelace', ROOM_105, 'ada@example.edu'), 'ada'));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /✅ Booked: Wed 10:00 am, Room 105/);
  assert.equal(r.signups.claims.length, 1);
  assert.equal(r.signups.claims[0].email, 'ada@example.edu');
  assert.equal(s.claims.length, 0, 'input is not mutated');
  s = r.signups;

  // Second claim fills the slot and inherits the first claimant's room.
  r = apply(s, schedule, req('claim', claimBody('wed-1000', 'Emmy Noether', ROOM_303), 'emmy'));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[1].room, ROOM_105);
  assert.match(r.message, /Room 105 .*Ada Lovelace booked this slot first/);
  s = r.signups;

  // Third is rejected as full.
  r = apply(s, schedule, req('claim', claimBody('wed-1000', 'Carl Gauss', ROOM_105), 'gauss'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already full/);
  assert.equal(r.signups.claims.length, 2);

  // Duplicate login rejected on an open slot.
  r = apply(s, schedule, req('claim', claimBody('wed-1030', 'Ada again', ROOM_105), 'ada'));
  assert.ok(r.ok);
  r = apply(r.signups, schedule, req('claim', claimBody('wed-1030', 'Ada again', ROOM_105), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already signed up/);

  // Bad room rejected.
  r = apply(s, schedule, req('claim', claimBody('wed-1630', 'Sofia K', 'Room 999'), 'sofia'));
  assert.equal(r.ok, false);
  assert.match(r.message, /listed rooms/);

  // Cancel removes the right entry.
  r = apply(s, schedule, req('cancel', '### Slot\n\nwed-1000', 'ada'));
  assert.ok(r.ok, r.message);
  assert.deepEqual(r.signups.claims.map((c) => c.login), ['emmy']);
  // Cancel by someone not signed up fails.
  r = apply(s, schedule, req('cancel', '### Slot\n\nwed-1000', 'nobody'));
  assert.equal(r.ok, false);
});

test('second claimant who picks the same room gets no note; a bad room is fine when inherited', () => {
  let r = apply({ claims: [] }, schedule, req('claim', claimBody('wed-1630', 'Ada', ROOM_303), 'ada'));
  r = apply(r.signups, schedule, req('claim', claimBody('wed-1630', 'Emmy', ROOM_303), 'emmy'));
  assert.ok(r.ok, r.message);
  assert.doesNotMatch(r.message, /booked this slot first/);
  r = apply(r.signups.claims.length ? { claims: [r.signups.claims[0]] } : r.signups, schedule,
    req('claim', claimBody('wed-1630', 'Carl', 'Room 999'), 'gauss'));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[1].room, ROOM_303);
});

test('Thursday: 9-10 am is blocked for David\'s talk, one-on-ones start at 10; the two-hour lunch takes joins; blocked talks are rejected', () => {
  const s = { claims: [] };
  const thu = schedule.days.find((d) => d.id === 'thu');
  assert.deepEqual(thu.slots.slice(0, 2).map((x) => [x.id, x.start, x.end, x.kind]),
    [['thu-0900-talk', '09:00', '10:00', 'blocked'], ['thu-1000', '10:00', '10:30', 'meeting']]);
  assert.equal(thu.slots.some((x) => x.id === 'thu-0900' || x.id === 'thu-0930'), false);
  let r = apply(s, schedule, req('claim', claimBody('thu-0900-talk', 'Ada', ROOM_105), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /not available for sign-up/);
  r = apply(s, schedule, req('join', joinBody('thu-0900-talk', 'Ada'), 'ada'));
  assert.equal(r.ok, false);
  r = apply(s, schedule, req('claim', claimBody('thu-1000', 'Ada', ROOM_105), 'ada'));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /Booked: Thu 10:00 am, Room 105/);
  const lunch = schedule.days.flatMap((d) => d.slots).find((s) => s.id === 'thu-lunch');
  assert.deepEqual([lunch.start, lunch.end, lunch.open, lunch.capacity, lunch.closes_at], ['11:30', '13:30', true, null, undefined]);
  r = apply(s, schedule, { ...req('join', joinBody('thu-lunch', 'Ada'), 'ada'), now: Date.now() });
  assert.ok(r.ok, r.message);
  assert.match(r.message, /Booked: Thu lunch with Thomas\./);
  // The 1:00 pm one-on-one made way for the longer lunch; one-on-ones resume at 1:30 pm.
  assert.equal(schedule.days.flatMap((d) => d.slots).some((s) => s.id === 'thu-1300'), false);
  r = apply(s, schedule, req('claim', claimBody('thu-1330', 'Ada', ROOM_105), 'ada'));
  assert.ok(r.ok, r.message);
  r = apply(s, schedule, req('claim', claimBody('wed-talk', 'Ada', ROOM_105), 'ada'));
  assert.equal(r.ok, false);
});

test('join on lunch and on tue-2100 succeeds; wrong template rejected', () => {
  let s = { claims: [] };
  let r = apply(s, schedule, req('join', joinBody('wed-lunch', 'Ada'), 'ada'));
  assert.ok(r.ok, r.message);
  r = apply(r.signups, schedule, req('join', joinBody('tue-2100', 'Emmy', 'emmy@example.edu'), 'emmy'));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims.length, 2);
  assert.equal('room' in r.signups.claims[0], false);
  // Many people can join a group event.
  s = r.signups;
  for (let i = 0; i < 10; i++) {
    r = apply(s, schedule, req('join', joinBody('wed-lunch', `Person ${i}`), `p${i}`));
    assert.ok(r.ok, r.message);
    s = r.signups;
  }
  // Claim template on a group slot, and join on a meeting slot, are rejected.
  r = apply(s, schedule, req('claim', claimBody('wed-lunch', 'Ada', ROOM_105), 'x'));
  assert.equal(r.ok, false);
  r = apply(s, schedule, req('join', joinBody('wed-1000', 'Ada'), 'x'));
  assert.equal(r.ok, false);
});

test('wed-1600 is a regular open meeting slot', () => {
  let r = apply({ claims: [] }, schedule, req('claim', claimBody('wed-1600', 'Ada', ROOM_105), 'ada'));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /Booked: Wed 4:00 pm, Room 105/);
  r = apply(r.signups, schedule, req('claim', claimBody('wed-1600', 'Emmy', ROOM_303), 'emmy'));
  assert.ok(r.ok, r.message);
  r = apply(r.signups, schedule, req('claim', claimBody('wed-1600', 'Carl', ROOM_303), 'gauss'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already full/);
});

test('wed-1630 is a regular open meeting slot; wed-1500 is held and rejects claims', () => {
  let r = apply({ claims: [] }, schedule, req('claim', claimBody('wed-1630', 'Ada', ROOM_105), 'ada'));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /Booked: Wed 4:30 pm, Room 105/);
  const s = r.signups;
  r = apply(s, schedule, req('claim', claimBody('wed-1500', 'Emmy', ROOM_303), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /Wed 3:00 pm is temporarily reserved; pick another slot/);
  assert.equal(r.signups.claims.length, 1);
  // Title fallback reaches the same held slot and is rejected too.
  const body = `### Your name\n\nEmmy\n\n### Room\n\n${ROOM_303}`;
  r = apply(s, schedule, req('claim', body, 'emmy', 'Claim: Wed 3:00 pm'));
  assert.equal(r.ok, false);
});

test('the reserved Wednesday arrival entry is pre-filled and rejects claim, join, and cancel', () => {
  const signups = JSON.parse(fs.readFileSync(path.join(THOMAS, 'signups.json'), 'utf8'));
  const arrival = signups.claims.filter((c) => c.slot === 'wed-0900');
  assert.deepEqual(arrival.map((c) => c.login), ['brendankeith', 'ramimasri']);
  const slot = schedule.days.flatMap((d) => d.slots).find((s) => s.id === 'wed-0900');
  assert.equal(slot.kind, 'reserved');
  assert.equal(slot.open, false);
  for (const r of [
    apply(signups, schedule, req('claim', claimBody('wed-0900', 'Ada', ROOM_105), 'ada')),
    apply(signups, schedule, req('join', joinBody('wed-0900', 'Ada'), 'ada')),
    apply(signups, schedule, req('cancel', '### Slot\n\nwed-0900', 'brendankeith')),
    apply(signups, schedule, req('cancel', '### Slot\n\nwed-0900', 'ramimasri')),
  ]) {
    assert.equal(r.ok, false);
    assert.match(r.message, /reserved and cannot be changed/);
    assert.equal(r.signups.claims.filter((c) => c.slot === 'wed-0900').length, 2);
  }
});

test('lunch sign-ups close at noon on Tuesday; cancellations still work', () => {
  const lunch = schedule.days.flatMap((d) => d.slots).find((s) => s.id === 'wed-lunch');
  assert.equal(lunch.closes_at, '2026-10-13T12:00:00-04:00');
  const before = '2026-10-13T11:59:00-04:00';
  const after = '2026-10-13T12:00:00-04:00';

  // Before the cutoff: join works.
  let r = apply({ claims: [] }, schedule, { ...req('join', joinBody('wed-lunch', 'Ada'), 'ada'), now: before });
  assert.ok(r.ok, r.message);
  const s = r.signups;

  // At and after the cutoff: join is rejected with the explanation; nothing is recorded.
  for (const now of [after, '2026-10-14T09:00:00-04:00', new Date('2026-10-13T16:00:01Z'), Date.parse('2026-10-13T16:00:01Z')]) {
    r = apply(s, schedule, { ...req('join', joinBody('wed-lunch', 'Emmy'), 'emmy'), now });
    assert.equal(r.ok, false, `expected rejection at ${now}`);
    assert.equal(r.message, "Lunch sign-ups closed at noon on Tuesday so a table could be booked; message Brendan if you'd still like to come");
    assert.equal(r.signups.claims.length, 1);
  }

  // Cancelling after the cutoff is still allowed.
  r = apply(s, schedule, { ...req('cancel', '### Slot\n\nwed-lunch', 'ada'), now: after });
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims.length, 0);

  // Other slots are unaffected by the lunch cutoff.
  r = apply(s, schedule, { ...req('claim', claimBody('wed-1600', 'Emmy', ROOM_303), 'emmy'), now: after });
  assert.ok(r.ok, r.message);
  r = apply(s, schedule, { ...req('join', joinBody('tue-2100', 'Emmy'), 'emmy'), now: after });
  assert.ok(r.ok, r.message);
});

test('Wednesday sign-ups closed at 10:20 am ET on Oct 14; bookings stand, Thursday is unaffected', () => {
  const cutoff = '2026-10-14T10:20:00-04:00';
  const wed = schedule.days.find((d) => d.id === 'wed');
  assert.match(wed.note, /Sign-ups for Wednesday are closed/);
  // Every Wednesday slot either carries the deadline, is reserved/held/blocked, or is the lunch (its own deadline).
  for (const s of wed.slots) {
    if (s.kind === 'meeting' && s.open) assert.equal(s.closes_at, cutoff, s.id);
    else if (s.id === 'wed-lunch') assert.equal(s.closes_at, '2026-10-13T12:00:00-04:00');
    else assert.equal(s.open, false, s.id);
  }
  const signups = JSON.parse(fs.readFileSync(path.join(THOMAS, 'signups.json'), 'utf8'));
  for (const id of ['wed-1000', 'wed-1030', 'wed-1100', 'wed-1530', 'wed-1600', 'wed-1630']) {
    // Just before the cutoff a free spot could still be claimed (wed-1000, wed-1100, wed-1630 are full).
    let r = apply(signups, schedule, { ...req('claim', claimBody(id, 'Ada', ROOM_105), 'ada'), now: '2026-10-14T10:19:59-04:00' });
    if (signups.claims.filter((c) => c.slot === id).length < 2) assert.ok(r.ok, r.message);
    else assert.match(r.message, /already full/);
    // At and after the cutoff every claim is rejected with the Wednesday message and nothing is recorded.
    for (const now of [cutoff, '2026-10-14T15:00:00-04:00', Date.parse('2026-10-15T09:00:00-04:00')]) {
      r = apply(signups, schedule, { ...req('claim', claimBody(id, 'Ada', ROOM_105), 'ada'), now });
      assert.equal(r.ok, false, `${id} at ${now}`);
      assert.equal(r.message, "Sign-ups for Wednesday's meetings are closed; message Brendan if you'd still like to meet Thomas");
      assert.equal(r.signups, signups);
    }
  }
  // Existing bookings are untouched and can still be cancelled by their owner.
  let r = apply(signups, schedule, { ...req('cancel', '### Slot\n\nwed-1530', 'yJesseChen'), now: '2026-10-14T11:00:00-04:00' });
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims.length, signups.claims.length - 1);
  // Thursday is still open (thu-1430 was never booked).
  r = apply(signups, schedule, { ...req('claim', claimBody('thu-1430', 'Ada', ROOM_105), 'ada'), now: '2026-10-14T11:00:00-04:00' });
  assert.ok(r.ok, r.message);
  r = apply(signups, schedule, { ...req('join', joinBody('tue-2100', 'Ada'), 'ada'), now: '2026-10-14T11:00:00-04:00' });
  assert.ok(r.ok, r.message);
});

test('closes_at is generic: a meeting slot with a past deadline is rejected with a default message', () => {
  const sched = JSON.parse(JSON.stringify(schedule));
  const slot = sched.days.flatMap((d) => d.slots).find((s) => s.id === 'thu-1000');
  slot.closes_at = '2026-10-12T09:00:00-04:00';
  let r = apply({ claims: [] }, sched, { ...req('claim', claimBody('thu-1000', 'Ada', ROOM_105), 'ada'), now: '2026-10-12T08:59:59-04:00' });
  assert.ok(r.ok, r.message);
  r = apply({ claims: [] }, sched, { ...req('claim', claimBody('thu-1000', 'Ada', ROOM_105), 'ada'), now: '2026-10-12T09:00:00-04:00' });
  assert.equal(r.ok, false);
  assert.match(r.message, /Sign-ups for Thu 10:00 am closed at 2026-10-12T09:00:00-04:00; message Brendan/);
  // An unparsable closes_at is ignored rather than locking the slot.
  slot.closes_at = 'noon-ish';
  r = apply({ claims: [] }, sched, { ...req('claim', claimBody('thu-1000', 'Ada', ROOM_105), 'ada'), now: '2026-10-20T09:00:00-04:00' });
  assert.ok(r.ok, r.message);
});

test('slot falls back to the title when the field is missing', () => {
  const body = `### Your name\n\nAda\n\n### Room\n\n${ROOM_303}\n\n### Email (optional, for a calendar invite)\n\n_No response_`;
  const r = apply({ claims: [] }, schedule, req('claim', body, 'ada', 'Claim: Wed 3:30 pm'));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[0].slot, 'wed-1530');
});

// Issue #1 as GitHub delivered it: the "join" label was missing because the
// label did not exist in the repo yet, so the template must come from the title.
test('issue #1 verbatim: unlabeled Join issue is recorded for tue-2100', () => {
  const issue = {
    number: 1,
    title: 'Join: Tue 9:00 pm, late dinner, a snack, or an ice cold beer with Thomas',
    body: '### Slot\n\ntue-2100\n\n### Your name\n\nBrendan Keith\n\n### Email (optional, for a calendar invite)\n\nbrendan_keith@brown.edu',
    labels: [],
    user: { login: 'brendankeith' },
    created_at: '2026-10-08T19:22:54Z',
  };
  assert.equal(templateFor(issue), 'join');
  assert.equal(templateFor({ ...issue, title: 'Something else', labels: [{ name: 'join' }] }), 'join');
  assert.equal(templateFor({ ...issue, title: 'Something else' }), null);
  const fields = parseBody(issue.body);
  assert.deepEqual(fields, { slot: 'tue-2100', name: 'Brendan Keith', email: 'brendan_keith@brown.edu' });
  const r = apply({ claims: [] }, schedule, {
    template: templateFor(issue), fields, login: issue.user.login, number: issue.number,
    created_at: issue.created_at, title: issue.title,
  });
  assert.ok(r.ok, r.message);
  assert.deepEqual(r.signups.claims[0], {
    slot: 'tue-2100', name: 'Brendan Keith', login: 'brendankeith',
    email: 'brendan_keith@brown.edu', issue: 1, created_at: '2026-10-08T19:22:54Z',
  });
});

// ---- APMA 2570B presentation sheet (data/schedule.json) ----

// The live sheet is closed now that every class has passed; the sign-up logic is tested
// against a copy of it with every slot reopened.
const liveCourse = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'schedule.json'), 'utf8'));
function reopened(schedule) {
  const copy = JSON.parse(JSON.stringify(schedule));
  for (const d of copy.days) for (const s of d.slots) s.open = true;
  return copy;
}
const course = reopened(liveCourse);
const BEFORE = '2026-11-12T12:00:00-05:00';
function presentBody(slot, name, title, description) {
  return [
    `### Slot\n\n${slot}`,
    `### Your name\n\n${name}`,
    `### Presentation title\n\n${title == null ? '_No response_' : title}`,
    `### Brief description\n\n${description == null ? '_No response_' : description}`,
  ].join('\n\n');
}
function preq(template, body, login, extra) {
  return { template, fields: parseBody(body), login, number: n++, created_at: '2026-11-11T12:00:00Z', title: '', now: BEFORE, ...extra };
}

test('the course sheet: one talk on Nov 23, two on Nov 30 and Dec 7, each closing when class starts; all closed now', () => {
  assert.deepEqual(liveCourse.days.map((d) => [d.date, d.slots.map((s) => s.id)]), [
    ['2026-11-23', ['nov23']],
    ['2026-11-30', ['nov30-1', 'nov30-2']],
    ['2026-12-07', ['dec07-1', 'dec07-2']],
  ]);
  for (const d of liveCourse.days) {
    assert.equal(new Date(d.date + 'T12:00:00Z').getUTCDay(), 1, `${d.date} is a Monday`);
    for (const s of d.slots) {
      assert.deepEqual([s.kind, s.capacity, s.open], ['presentation', 1, false]);
      assert.equal(s.closes_at, `${d.date}T15:00:00-05:00`);
    }
  }
  assert.equal(liveCourse.max_per_person, 1);
  const signups = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'signups.json'), 'utf8'));
  assert.ok(Array.isArray(signups.claims));
});

test('present: records name, title, and description; parses CRLF bodies; no email or room', () => {
  const body = presentBody('nov30-1', 'Ada Lovelace', 'Semismooth Newton for the $p$-Laplacian',
    'We derive the method.\r\n\r\n\r\n\r\nThen we prove local superlinear convergence.   ').replace(/\n/g, '\r\n');
  const r = apply({ claims: [] }, course, preq('present', body, 'ada'));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /✅ Signed up: Mon Nov 30, first talk, "Semismooth Newton for the \$p\$-Laplacian"/);
  const c = r.signups.claims[0];
  assert.deepEqual(Object.keys(c), ['slot', 'name', 'login', 'title', 'description', 'issue', 'created_at']);
  assert.equal(c.slot, 'nov30-1');
  assert.equal(c.title, 'Semismooth Newton for the $p$-Laplacian');
  assert.equal(c.description, 'We derive the method.\n\nThen we prove local superlinear convergence.');
});

test('present: a slot holds one person; one slot per person; title and description are required', () => {
  let r = apply({ claims: [] }, course, preq('present', presentBody('nov23', 'Ada', 'T', 'D'), 'ada'));
  assert.ok(r.ok, r.message);
  const s = r.signups;
  r = apply(s, course, preq('present', presentBody('nov23', 'Emmy', 'T2', 'D2'), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already full/);
  r = apply(s, course, preq('present', presentBody('nov23', 'Ada', 'T', 'D'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already signed up for Mon Nov 23/);
  r = apply(s, course, preq('present', presentBody('dec07-2', 'Ada', 'T', 'D'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already signed up for Mon Nov 23, and each person can hold only one slot. To switch/);
  assert.equal(r.signups.claims.length, 1);
  r = apply(s, course, preq('present', presentBody('dec07-2', 'Emmy', null, 'D'), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /title of your presentation/);
  r = apply(s, course, preq('present', presentBody('dec07-2', 'Emmy', 'T', '  '), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /brief description/);
  // Switching: cancel, then sign up for the new slot.
  r = apply(s, course, preq('cancel', '### Slot\n\nnov23', 'ada'));
  assert.ok(r.ok, r.message);
  r = apply(r.signups, course, preq('present', presentBody('dec07-2', 'Ada', 'T', 'D'), 'ada'));
  assert.ok(r.ok, r.message);
  assert.deepEqual(r.signups.claims.map((c) => [c.slot, c.login]), [['dec07-2', 'ada']]);
});

test('update: replaces name, title, and description of your own entry, even after the deadline', () => {
  let r = apply({ claims: [] }, course, preq('present', presentBody('nov30-2', 'Ada', 'Old title', 'Old'), 'ada'));
  const s = r.signups;
  const after = '2026-11-30T16:00:00-05:00';
  r = apply(s, course, preq('update', presentBody('nov30-2', 'Ada L.', 'New title', 'New text'), 'ada', { now: after, created_at: '2026-11-30T21:00:00Z' }));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /✏️ Updated your sign-up for Mon Nov 30, second talk: "New title"/);
  assert.deepEqual(
    (({ slot, name, login, title, description, updated_at }) => ({ slot, name, login, title, description, updated_at }))(r.signups.claims[0]),
    { slot: 'nov30-2', name: 'Ada L.', login: 'ada', title: 'New title', description: 'New text', updated_at: '2026-11-30T21:00:00Z' });
  assert.equal(s.claims[0].title, 'Old title', 'input is not mutated');
  // Someone else cannot edit it, and empty fields are rejected.
  r = apply(s, course, preq('update', presentBody('nov30-2', 'Emmy', 'Mine now', 'x'), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /No sign-up by @emmy was found for Mon Nov 30, second talk/);
  r = apply(s, course, preq('update', presentBody('nov30-2', 'Ada', '', 'x'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /all three fields/);
});

test('present: sign-ups close when that day\'s class starts; cancellations still work', () => {
  const at = '2026-11-23T15:00:00-05:00';
  let r = apply({ claims: [] }, course, preq('present', presentBody('nov23', 'Ada', 'T', 'D'), 'ada', { now: '2026-11-23T14:59:59-05:00' }));
  assert.ok(r.ok, r.message);
  const s = r.signups;
  r = apply({ claims: [] }, course, preq('present', presentBody('nov23', 'Emmy', 'T', 'D'), 'emmy', { now: at }));
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Sign-ups for Mon Nov 23 closed when that class started; email Brendan if you need to change the schedule');
  // Nov 30 is still open on Nov 23 after class.
  r = apply({ claims: [] }, course, preq('present', presentBody('nov30-1', 'Emmy', 'T', 'D'), 'emmy', { now: at }));
  assert.ok(r.ok, r.message);
  r = apply(s, course, preq('cancel', '### Slot\n\nnov23', 'ada', { now: at }));
  assert.ok(r.ok, r.message);
});

test('present: the template comes from the label or the "Present:"/"Update:" title; wrong forms are rejected', () => {
  assert.equal(templateFor({ title: 'Present: Mon Dec 7, first talk', labels: [] }), 'present');
  assert.equal(templateFor({ title: 'Update: Mon Dec 7, first talk', labels: [] }), 'update');
  assert.equal(templateFor({ title: 'x', labels: [{ name: 'present' }] }), 'present');
  // Slot from the title when the field is missing.
  const body = '### Your name\n\nAda\n\n### Presentation title\n\nT\n\n### Brief description\n\nD';
  let r = apply({ claims: [] }, course, preq('present', body, 'ada', { title: 'Present: Mon Dec 7, first talk' }));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[0].slot, 'dec07-1');
  // The retired visitor forms do not book presentation slots.
  r = apply({ claims: [] }, course, preq('claim', presentBody('dec07-1', 'Ada', 'T', 'D'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /use the "Sign up" button/);
  r = apply({ claims: [] }, course, preq('present', presentBody('nope', 'Ada', 'T', 'D'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /Could not find that slot/);
  // And the presentation form does not book a visitor meeting slot.
  r = apply({ claims: [] }, schedule, req('present', presentBody('thu-1430', 'Ada', 'T', 'D'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /use the "Claim" button/);
});

// ---- Postdoc interview sheet (postdoc-interviews-2026/data/) and routing between sheets ----

const { sheetFor, processIssues, loadSheets, SHEETS } = require('./process.js');
const IV = path.join(__dirname, '..', 'postdoc-interviews-2026', 'data');
// The live sheet is closed now that the interviews are over; the sign-up logic is tested
// against a copy of it with every slot reopened.
const liveInterviews = JSON.parse(fs.readFileSync(path.join(IV, 'schedule.json'), 'utf8'));
const interviews = reopened(liveInterviews);
const IV_BEFORE = '2026-11-20T12:00:00-05:00';
function ivBody(slot, name, title, abstract) {
  return [
    `### Slot\n\n${slot}`,
    `### Your name\n\n${name}`,
    `### Presentation title\n\n${title == null ? '_No response_' : title}`,
    `### Abstract\n\n${abstract == null ? '_No response_' : abstract}`,
  ].join('\n\n');
}
function ivreq(template, body, login, extra) {
  return { template, fields: parseBody(body), login, number: n++, created_at: '2026-11-20T17:00:00Z', title: '', now: IV_BEFORE, ...extra };
}
// The archived interview sheet is no longer in SHEETS; it is kept here as a fixture so the
// interview forms and routing between several sheets stay tested.
const IV_SHEET = { id: 'postdoc-interviews-2026', dir: 'postdoc-interviews-2026/data', page: 'postdoc-interviews-2026/', templates: ['interview', 'interview-update', 'cancel'] };
// The live sheets plus the interview fixture (every slot reopened), loaded fresh for each test.
function liveSheets() {
  const live = loadSheets(path.join(__dirname, '..'));
  const sheets = [live[0], { ...IV_SHEET, schedule: JSON.parse(fs.readFileSync(path.join(IV, 'schedule.json'), 'utf8')), changed: false }, ...live.slice(1)];
  for (const s of sheets) {
    s.signups = { claims: [] };
    s.schedule = reopened(s.schedule);
  }
  return sheets;
}
const SITE = 'https://methods-group.github.io/public/';

test('the interview sheet: 45-minute talks, two on Wed Dec 9 (1:15-2:45 pm ET) and three on Wed Dec 16 (1:00-3:15 pm ET); 30-minute interviews the next morning, 10-12 ET; all closed now', () => {
  assert.deepEqual(interviews.days.map((d) => [d.date, d.interview.date, d.slots.map((s) => s.id)]), [
    ['2026-12-09', '2026-12-10', ['iv-dec09-1', 'iv-dec09-2']],
    ['2026-12-16', '2026-12-17', ['iv-dec16-1', 'iv-dec16-2', 'iv-dec16-3']],
  ]);
  // First start and last end of each day's talks.
  assert.deepEqual(interviews.days.map((d) => [d.slots[0].start, d.slots[d.slots.length - 1].end]), [
    ['2026-12-09T13:15:00-05:00', '2026-12-09T14:45:00-05:00'],
    ['2026-12-16T13:00:00-05:00', '2026-12-16T15:15:00-05:00'],
  ]);
  for (const d of liveInterviews.days) {
    assert.equal(new Date(d.date + 'T12:00:00Z').getUTCDay(), 3, `${d.date} is a Wednesday`);
    assert.equal(new Date(d.interview.date + 'T12:00:00Z').getUTCDay(), 4, `${d.interview.date} is a Thursday`);
    // Individual interviews: 30 minutes each, between 10 am and noon ET the next morning.
    assert.deepEqual([d.interview.start, d.interview.end, d.interview.minutes],
      [`${d.interview.date}T10:00:00-05:00`, `${d.interview.date}T12:00:00-05:00`, 30]);
    assert.equal(d.audience, 'METHODS Group members; open to the public');
    d.slots.forEach((s, i) => {
      assert.deepEqual([s.kind, s.capacity, s.open, s.minutes], ['presentation', 1, false, 45]);
      assert.equal((Date.parse(s.end) - Date.parse(s.start)) / 60000, 45);
      if (i) assert.equal(s.start, d.slots[i - 1].end, 'slots are back to back');
      // Sign-ups close at noon ET the day before.
      assert.equal(Date.parse(s.closes_at), Date.parse(`${d.date}T12:00:00-05:00`) - 24 * 3600 * 1000);
    });
  }
  assert.equal(interviews.max_per_person, 1);
  assert.equal(liveInterviews.archived, true, 'the interview sheet is archived');
  // The recorded sign-ups all belong to slots on this sheet.
  const ivSignups = JSON.parse(fs.readFileSync(path.join(IV, 'signups.json'), 'utf8'));
  assert.ok(Array.isArray(ivSignups.claims));
  const ivIds = new Set(interviews.days.flatMap((d) => d.slots.map((s) => s.id)));
  for (const c of ivSignups.claims) assert.ok(ivIds.has(c.slot), c.slot);
  // Slot ids are unique across the live sheets, so a cancellation finds its sheet.
  const ids = liveSheets().flatMap((s) => s.schedule.days.flatMap((d) => d.slots.map((x) => x.id)));
  assert.equal(new Set(ids).size, ids.length);
});

test('interview: records name, title, and abstract; one slot per person; the abstract is required', () => {
  let r = apply({ claims: [] }, interviews, ivreq('interview', ivBody('iv-dec09-2', 'Ada Lovelace', 'Proximal Galerkin for $p$-Laplace obstacles', 'We prove convergence.'), 'ada'));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /✅ Signed up: Wed Dec 9, 2:00 pm ET, "Proximal Galerkin for \$p\$-Laplace obstacles"/);
  assert.deepEqual(r.signups.claims[0].description, 'We prove convergence.');
  const s = r.signups;
  r = apply(s, interviews, ivreq('interview', ivBody('iv-dec09-2', 'Emmy', 'T', 'A'), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already full/);
  r = apply(s, interviews, ivreq('interview', ivBody('iv-dec16-1', 'Ada', 'T', 'A'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already signed up for Wed Dec 9, 2:00 pm ET, and each person can hold only one slot/);
  r = apply(s, interviews, ivreq('interview', ivBody('iv-dec16-1', 'Emmy', 'T', ' '), 'emmy'));
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Please fill in the abstract of your presentation.');
});

test('interview-update edits your own entry; cancel frees the slot; deadlines close sign-ups at noon the day before', () => {
  let r = apply({ claims: [] }, interviews, ivreq('interview', ivBody('iv-dec16-3', 'Ada', 'Old', 'Old abstract'), 'ada'));
  const s = r.signups;
  r = apply(s, interviews, ivreq('interview-update', ivBody('iv-dec16-3', 'Ada L.', 'New', 'New abstract'), 'ada', { now: '2026-12-16T09:00:00-05:00' }));
  assert.ok(r.ok, r.message);
  assert.deepEqual([r.signups.claims[0].name, r.signups.claims[0].title, r.signups.claims[0].description], ['Ada L.', 'New', 'New abstract']);
  r = apply(s, interviews, ivreq('interview-update', ivBody('iv-dec16-3', 'Ada', 'New', ''), 'ada'));
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Please fill in all three fields: your name, the presentation title, and the abstract.');
  r = apply(s, interviews, ivreq('interview-update', ivBody('iv-dec16-3', 'Emmy', 'Mine', 'x'), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /No sign-up by @emmy/);
  r = apply(s, interviews, ivreq('cancel', '### Slot\n\niv-dec16-3', 'ada'));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims.length, 0);
  // Dec 9 closes at noon on Dec 8; Dec 16 is still open then.
  r = apply({ claims: [] }, interviews, ivreq('interview', ivBody('iv-dec09-1', 'Emmy', 'T', 'A'), 'emmy', { now: '2026-12-08T11:59:59-05:00' }));
  assert.ok(r.ok, r.message);
  r = apply({ claims: [] }, interviews, ivreq('interview', ivBody('iv-dec09-1', 'Emmy', 'T', 'A'), 'emmy', { now: '2026-12-08T12:00:00-05:00' }));
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Sign-ups for Wed Dec 9 closed at noon ET on Tue Dec 8; email Brendan if you need to change the schedule');
  r = apply({ claims: [] }, interviews, ivreq('interview', ivBody('iv-dec16-1', 'Emmy', 'T', 'A'), 'emmy', { now: '2026-12-08T12:00:00-05:00' }));
  assert.ok(r.ok, r.message);
});

test('interview forms are recognized by label or title; the slot can come from the title', () => {
  assert.equal(templateFor({ title: 'Interview: Wed Dec 9, 1:15 pm ET', labels: [] }), 'interview');
  assert.equal(templateFor({ title: 'Interview update: Wed Dec 9, 1:15 pm ET', labels: [] }), 'interview-update');
  assert.equal(templateFor({ title: 'x', labels: [{ name: 'interview-update' }] }), 'interview-update');
  assert.equal(templateFor({ title: 'x', labels: ['interview'] }), 'interview');
  assert.equal(templateFor({ title: 'Interviews are great', labels: [] }), null);
  const body = '### Your name\n\nAda\n\n### Presentation title\n\nT\n\n### Abstract\n\nA';
  const r = apply({ claims: [] }, interviews, ivreq('interview', body, 'ada', { title: 'Interview: Wed Dec 16, 2:30 pm ET' }));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[0].slot, 'iv-dec16-3');
});

test('routing: each form books its own sheet; a cancellation goes to the sheet that has the slot', () => {
  const sheets = liveSheets();
  assert.deepEqual(SHEETS.map((s) => s.id), ['apma2570b', 'secret-santa-2026']);
  assert.deepEqual(sheets.map((s) => s.id), ['apma2570b', 'postdoc-interviews-2026', 'secret-santa-2026']);
  const id = (t, slot) => (sheetFor(t, { slot }, '', sheets) || {}).id;
  assert.equal(id('interview', 'iv-dec09-1'), 'postdoc-interviews-2026');
  assert.equal(id('interview-update', 'iv-dec09-1'), 'postdoc-interviews-2026');
  assert.equal(id('present', 'dec07-1'), 'apma2570b');
  assert.equal(id('update', 'dec07-1'), 'apma2570b');
  assert.equal(id('cancel', 'iv-dec16-2'), 'postdoc-interviews-2026');
  assert.equal(id('cancel', 'nov30-2'), 'apma2570b');
  assert.equal(id('cancel', 'nope'), 'apma2570b');
  assert.equal(sheetFor('bogus', { slot: 'x' }, '', sheets), null);
  // The course form cannot book an interview slot, and vice versa.
  const course = sheets.find((s) => s.id === 'apma2570b');
  let r = apply({ claims: [] }, course.schedule, ivreq('present', presentBody('iv-dec09-1', 'Ada', 'T', 'D'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /Could not find that slot/);
  const iv = sheets.find((s) => s.id === 'postdoc-interviews-2026');
  r = apply({ claims: [] }, iv.schedule, ivreq('interview', ivBody('dec07-1', 'Ada', 'T', 'A'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /Could not find that slot/);
});

test('processIssues: a burst is handled oldest first across both sheets; closed, non-form, and PR issues are skipped', () => {
  const sheets = liveSheets();
  const issue = (number, created_at, title, body, login, extra) =>
    ({ number, created_at, title, body, user: { login }, labels: [], state: 'open', ...extra });
  const issues = [
    // Listed out of order: Emmy opened her issue after Ada did, for the same slot.
    issue(52, '2026-11-20T17:00:05Z', 'Interview: Wed Dec 9, 1:15 pm ET', ivBody('iv-dec09-1', 'Emmy', 'Emmy talk', 'A'), 'emmy'),
    issue(51, '2026-11-20T17:00:01Z', 'Interview: Wed Dec 9, 1:15 pm ET', ivBody('iv-dec09-1', 'Ada', 'Ada talk', 'A'), 'ada'),
    issue(53, '2026-11-20T17:00:09Z', 'Present: Mon Dec 7, second talk', presentBody('dec07-2', 'Carl', 'Course talk', 'D'), 'carl'),
    issue(54, '2026-11-20T17:00:10Z', 'Cancel: Wed Dec 9, 1:15 pm ET', '### Slot\n\niv-dec09-1', 'ada'),
    issue(55, '2026-11-20T17:00:11Z', 'Interview: Wed Dec 9, 1:15 pm ET', ivBody('iv-dec09-1', 'Emmy', 'Emmy talk', 'A'), 'emmy'),
    issue(56, '2026-11-20T17:00:12Z', 'A question', 'hello', 'sofia'),
    issue(57, '2026-11-20T17:00:13Z', 'Interview: Wed Dec 16, 1:00 pm ET', ivBody('iv-dec16-1', 'Sofia', 'T', 'A'), 'sofia', { state: 'closed' }),
    issue(58, '2026-11-20T17:00:14Z', 'Interview: Wed Dec 16, 1:00 pm ET', ivBody('iv-dec16-1', 'Sofia', 'T', 'A'), 'sofia', { pull_request: {} }),
  ];
  const results = processIssues(issues, sheets, SITE, IV_BEFORE);
  assert.deepEqual(results.map((r) => [r.issue.number, r.sheet, r.ok]), [
    [51, 'postdoc-interviews-2026', true],
    [52, 'postdoc-interviews-2026', false],
    [53, 'apma2570b', true],
    [54, 'postdoc-interviews-2026', true],
    [55, 'postdoc-interviews-2026', true],
  ]);
  assert.match(results[1].message, /already full; pick another on the sign-up page: https:\/\/methods-group\.github\.io\/public\/postdoc-interviews-2026\/$/);
  assert.match(results[2].message, /sign-up page: https:\/\/methods-group\.github\.io\/public\/$/);
  const iv = sheets.find((s) => s.id === 'postdoc-interviews-2026');
  const course = sheets.find((s) => s.id === 'apma2570b');
  assert.deepEqual(iv.signups.claims.map((c) => [c.slot, c.login, c.issue]), [['iv-dec09-1', 'emmy', 55]]);
  assert.deepEqual(course.signups.claims.map((c) => [c.slot, c.login]), [['dec07-2', 'carl']]);
  assert.ok(iv.changed && course.changed);
});

// ---- Secret Santa sheet (secret-santa-2026/data/) and the draw (assets/santa-core.js) ----

const SANTA = path.join(__dirname, '..', 'secret-santa-2026', 'data');
// The live sheet is closed now that the exchange is over; the sign-up logic is tested
// against a copy of it with the slot reopened.
const liveSanta = JSON.parse(fs.readFileSync(path.join(SANTA, 'schedule.json'), 'utf8'));
const santa = reopened(liveSanta);
const SANTA_OPEN = '2026-12-08T12:00:00-05:00';
const SANTA_DEADLINE = '2026-12-12T00:00:00-05:00';
function santaBody(name, hints, slot) {
  return `### Slot\n\n${slot || 'santa-2026'}\n\n### Your name\n\n${name}\n\n### Gift hints\n\n${hints == null ? '_No response_' : hints}`;
}
function sreq(template, body, login, extra) {
  return { template, fields: parseBody(body), login, number: n++, created_at: '2026-12-08T17:00:00Z', title: '', now: SANTA_OPEN, ...extra };
}

test('the Secret Santa sheet: one slot (closed now) until the end of Fri Dec 11 ET, draw on Sat Dec 12, exchange Fri Dec 18, 5-7 pm, $20', () => {
  const slots = liveSanta.days.flatMap((d) => d.slots);
  assert.equal(slots.length, 1);
  const s = slots[0];
  assert.deepEqual([s.id, s.label, s.kind, s.capacity, s.open, s.lock_after_close], ['santa-2026', 'Secret Santa 2026', 'santa', null, false, true]);
  // Midnight at the start of Saturday, so anything sent on Friday ET counts.
  assert.equal(Date.parse(s.closes_at), Date.parse('2026-12-11T23:59:00-05:00') + 60 * 1000);
  assert.equal(new Date('2026-12-11T12:00:00Z').getUTCDay(), 5, 'Dec 11 is a Friday');
  assert.equal(new Date(santa.draw.date + 'T12:00:00Z').getUTCDay(), 6, 'the draw is on a Saturday');
  assert.equal(new Date(santa.event.date + 'T12:00:00Z').getUTCDay(), 5, 'the exchange is on a Friday');
  assert.deepEqual([santa.event.start, santa.event.end, santa.event.where], ['2026-12-18T17:00:00-05:00', '2026-12-18T19:00:00-05:00', '170 Hope St.']);
  assert.deepEqual([santa.budget, santa.max_per_person], ['$20', 1]);
  for (const m of [s.closed_message, s.locked_message]) assert.match(m, /Friday, December 11/);
  assert.match(s.joined_message, /Saturday, December 12/);
  assert.ok(Array.isArray(JSON.parse(fs.readFileSync(path.join(SANTA, 'signups.json'), 'utf8')).claims));
});

test('santa: records name and optional hints; one entry per person; no cap on numbers', () => {
  let r = apply({ claims: [] }, santa, sreq('santa', santaBody('Ada Lovelace', 'Tea, puzzles.\r\n\r\n\r\nNo chocolate, please.  ').replace(/\n/g, '\r\n'), 'ada'));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /^🎅 You're in the METHODS Group Secret Santa! Names are drawn on Saturday, December 12/);
  assert.match(r.message, /Your name now appears on the page: https:\/\/methods-group\.github\.io\/public\/$/);
  const c = r.signups.claims[0];
  assert.deepEqual(Object.keys(c), ['slot', 'name', 'login', 'hints', 'issue', 'created_at']);
  assert.deepEqual([c.slot, c.name, c.login, c.hints], ['santa-2026', 'Ada Lovelace', 'ada', 'Tea, puzzles.\n\nNo chocolate, please.']);
  let s = r.signups;
  // Hints are optional.
  r = apply(s, santa, sreq('santa', santaBody('Emmy Noether', null), 'emmy'));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[1].hints, null);
  s = r.signups;
  // One entry per person.
  r = apply(s, santa, sreq('santa', santaBody('Ada again', 'x'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /already signed up for Secret Santa 2026/);
  // A name is required.
  r = apply(s, santa, sreq('santa', santaBody('   ', 'x'), 'carl'));
  assert.equal(r.ok, false);
  assert.equal(r.message, 'Please fill in your name.');
  // Everyone can join.
  for (let i = 0; i < 30; i++) {
    r = apply(s, santa, sreq('santa', santaBody(`Person ${i}`, null), `p${i}`));
    assert.ok(r.ok, r.message);
    s = r.signups;
  }
  assert.equal(s.claims.length, 32);
});

test('santa-update edits your own name and hints, also after the deadline; nobody else can', () => {
  let r = apply({ claims: [] }, santa, sreq('santa', santaBody('Ada', 'Old hints'), 'ada'));
  const s = r.signups;
  r = apply(s, santa, sreq('santa-update', santaBody('Ada L.', 'Fountain pens'), 'ada', { now: '2026-12-15T09:00:00-05:00', created_at: '2026-12-15T14:00:00Z' }));
  assert.ok(r.ok, r.message);
  assert.match(r.message, /✏️ Updated your Secret Santa sign-up/);
  assert.deepEqual(
    (({ name, login, hints, updated_at }) => ({ name, login, hints, updated_at }))(r.signups.claims[0]),
    { name: 'Ada L.', login: 'ada', hints: 'Fountain pens', updated_at: '2026-12-15T14:00:00Z' });
  assert.equal(s.claims[0].hints, 'Old hints', 'input is not mutated');
  // Clearing the hints is allowed; clearing the name is not.
  r = apply(s, santa, sreq('santa-update', santaBody('Ada', null), 'ada'));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[0].hints, null);
  r = apply(s, santa, sreq('santa-update', santaBody(' ', 'x'), 'ada'));
  assert.equal(r.ok, false);
  r = apply(s, santa, sreq('santa-update', santaBody('Emmy', 'Mine now'), 'emmy'));
  assert.equal(r.ok, false);
  assert.match(r.message, /No sign-up by @emmy was found for Secret Santa 2026. To join, use the "Join the Secret Santa" button/);
});

test('santa: joining closes at the deadline; leaving works until then and is locked afterwards', () => {
  let r = apply({ claims: [] }, santa, sreq('santa', santaBody('Ada', null), 'ada', { now: '2026-12-11T23:59:59-05:00' }));
  assert.ok(r.ok, r.message);
  const s = r.signups;
  for (const now of [SANTA_DEADLINE, '2026-12-12T09:00:00-05:00', Date.parse('2026-12-18T22:00:00Z')]) {
    r = apply(s, santa, sreq('santa', santaBody('Emmy', null), 'emmy', { now }));
    assert.equal(r.ok, false, `join at ${now}`);
    assert.equal(r.message, "Secret Santa sign-ups closed at 11:59 pm ET on Friday, December 11; message Brendan on Slack if you'd still like to join");
    r = apply(s, santa, sreq('cancel', '### Slot\n\nsanta-2026', 'ada', { now }));
    assert.equal(r.ok, false, `cancel at ${now}`);
    assert.match(r.message, /names are being drawn, so your sign-up stays; message Brendan on Slack/);
    assert.equal(r.signups.claims.length, 1);
  }
  r = apply(s, santa, sreq('cancel', '### Slot\n\nsanta-2026', 'ada', { now: '2026-12-11T20:00:00-05:00' }));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims.length, 0);
  // The other sheets' cancellations are not locked by their deadlines.
  r = apply({ claims: [{ slot: 'nov23', name: 'Ada', login: 'ada' }] }, course, preq('cancel', '### Slot\n\nnov23', 'ada', { now: '2026-12-20T09:00:00-05:00' }));
  assert.ok(r.ok, r.message);
});

test('santa forms: recognized by label or title, routed to the Secret Santa sheet, slot found from the title', () => {
  assert.equal(templateFor({ title: 'Santa: Secret Santa 2026', labels: [] }), 'santa');
  assert.equal(templateFor({ title: 'Santa update: Secret Santa 2026', labels: [] }), 'santa-update');
  assert.equal(templateFor({ title: 'x', labels: [{ name: 'santa-update' }] }), 'santa-update');
  assert.equal(templateFor({ title: 'Santa Claus is coming', labels: [] }), null);
  const sheets = liveSheets();
  const id = (t, slot) => (sheetFor(t, { slot }, '', sheets) || {}).id;
  assert.equal(id('santa', 'santa-2026'), 'secret-santa-2026');
  assert.equal(id('santa-update', 'santa-2026'), 'secret-santa-2026');
  assert.equal(id('cancel', 'santa-2026'), 'secret-santa-2026');
  assert.equal(id('cancel', 'iv-dec16-2'), 'postdoc-interviews-2026');
  // Slot from the issue title when the field is missing.
  const body = '### Your name\n\nAda\n\n### Gift hints\n\n_No response_';
  let r = apply({ claims: [] }, santa, sreq('santa', body, 'ada', { title: 'Santa: Secret Santa 2026' }));
  assert.ok(r.ok, r.message);
  assert.equal(r.signups.claims[0].slot, 'santa-2026');
  // Other forms cannot book the Secret Santa, and the Santa form cannot book other sheets.
  r = apply({ claims: [] }, santa, sreq('interview', ivBody('santa-2026', 'Ada', 'T', 'A'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /use the "Join the Secret Santa" button/);
  r = apply({ claims: [] }, interviews, sreq('santa', santaBody('Ada', null, 'iv-dec16-1'), 'ada'));
  assert.equal(r.ok, false);
  r = apply({ claims: [] }, interviews, sreq('santa-update', santaBody('Ada', null, 'iv-dec16-1'), 'ada'));
  assert.equal(r.ok, false);
  assert.match(r.message, /has no Secret Santa sign-up to edit/);
});

test('processIssues: Secret Santa sign-ups land on their own sheet alongside the others', () => {
  const sheets = liveSheets();
  const issue = (number, title, body, login) =>
    ({ number, created_at: `2026-12-08T17:00:${String(number % 60).padStart(2, '0')}Z`, title, body, user: { login }, labels: [], state: 'open' });
  const results = processIssues([
    issue(60, 'Santa: Secret Santa 2026', santaBody('Ada', 'Tea'), 'ada'),
    issue(61, 'Santa: Secret Santa 2026', santaBody('Emmy', null), 'emmy'),
    issue(62, 'Santa update: Secret Santa 2026', santaBody('Ada L.', 'Tea and puzzles'), 'ada'),
    issue(63, 'Cancel: Secret Santa 2026', '### Slot\n\nsanta-2026', 'emmy'),
  ], sheets, SITE, SANTA_OPEN);
  assert.deepEqual(results.map((r) => [r.issue.number, r.sheet, r.ok]), [
    [60, 'secret-santa-2026', true], [61, 'secret-santa-2026', true],
    [62, 'secret-santa-2026', true], [63, 'secret-santa-2026', true],
  ]);
  assert.match(results[0].message, /https:\/\/methods-group\.github\.io\/public\/secret-santa-2026\/$/);
  const sheet = sheets.find((s) => s.id === 'secret-santa-2026');
  assert.deepEqual(sheet.signups.claims.map((c) => [c.name, c.login, c.hints]), [['Ada L.', 'ada', 'Tea and puzzles']]);
  assert.ok(sheet.changed);
});

const SantaCore = require('../assets/santa-core.js');

// A deterministic byte stream for repeatable draws in tests.
function seeded(seed) {
  let x = seed >>> 0;
  return (k) => {
    const b = new Uint8Array(k);
    for (let i = 0; i < k; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24; }
    return b;
  };
}

test('draw: everyone gives once and gets once, nobody draws themselves, no pairs swap gifts (n >= 3)', () => {
  for (let size = 2; size <= 12; size++) {
    const people = Array.from({ length: size }, (_, i) => ({ name: `Person ${String.fromCharCode(65 + i)}`, login: `p${i}` }));
    for (let seed = 1; seed <= 40; seed++) {
      const matches = SantaCore.draw(people, seeded(seed * 7919 + size));
      assert.equal(matches.length, size);
      const givers = new Set(matches.map((m) => m.giver.login));
      const recipients = new Set(matches.map((m) => m.recipient.login));
      assert.equal(givers.size, size);
      assert.equal(recipients.size, size);
      const to = new Map(matches.map((m) => [m.giver.login, m.recipient.login]));
      for (const [g, r] of to) {
        assert.notEqual(g, r);
        if (size >= 3) assert.notEqual(to.get(r), g, 'no two people draw each other');
      }
      // One circle through everyone: following the matches visits all participants.
      let cur = people[0].login; const seen = new Set();
      for (let i = 0; i < size; i++) { seen.add(cur); cur = to.get(cur); }
      assert.equal(cur, people[0].login);
      assert.equal(seen.size, size);
      // Listed by giver name, so the order says nothing about the circle.
      assert.deepEqual(matches.map((m) => m.giver.name), [...matches.map((m) => m.giver.name)].sort((a, b) => a.localeCompare(b)));
    }
  }
  assert.throws(() => SantaCore.draw([{ name: 'Solo', login: 'solo' }]), /at least two people/);
});

test('draw: with the real random source every circle is possible (smoke test on four people)', () => {
  const people = ['A', 'B', 'C', 'D'].map((x) => ({ name: x, login: x.toLowerCase() }));
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    seen.add(SantaCore.draw(people).map((m) => m.giver.login + m.recipient.login).join(' '));
  }
  assert.equal(seen.size, 6, 'four people can sit around a circle in (4-1)! = 6 ways');
});

test('tokens: round-trip names with accents and quotes; logins may be null; damaged tokens decode to null', () => {
  const match = { giver: { name: 'Gonçalo "G" Ó\'Brien', login: 'gob' }, recipient: { name: 'Zoë 李', login: null } };
  const token = SantaCore.encodeToken(match, seeded(42));
  assert.match(token, /^[A-Za-z0-9_-]+$/, 'URL-safe');
  assert.deepEqual(SantaCore.decodeToken(token), match);
  assert.deepEqual(SantaCore.decodeToken(SantaCore.encodeToken(match)), match);
  // The token does not show the names, either as they are or once base64-decoded.
  assert.doesNotMatch(token, /Zo|Brien|gob/i);
  assert.doesNotMatch(Buffer.from(token.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('latin1'), /Zo|Brien|gob|name|login/);
  // Two links for the same match look different.
  assert.notEqual(SantaCore.encodeToken(match), SantaCore.encodeToken(match));
  for (const bad of ['', 'abc', token.slice(0, -4), 'x' + token.slice(1), '%%%', null]) {
    assert.equal(SantaCore.decodeToken(bad), null, String(bad));
  }
  assert.equal(SantaCore.personKey({ name: 'Ada', login: 'AdaL' }), 'gh:adal');
  assert.equal(SantaCore.personKey({ name: ' Ada Lovelace ', login: null }), 'name:ada lovelace');
});
