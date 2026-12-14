// 접수완료 알림 문자 점검: node tests/unit-pending-reminder.mjs
import assert from 'node:assert';
import { inRemindWindow, runPendingReminder, reminderText, isOffDay } from '../worker/pending_reminder.js';

const env = { SUPABASE_URL: 'https://x', SUPABASE_KEY: 'k', SOLAPI_API_KEY: 'a', SOLAPI_API_SECRET: 'b', SOLAPI_SENDER: '01054259060',
  PENDING_REMIND_PHONE: '010-4691-9060', PENDING_REMIND_START: '10:00', PENDING_REMIND_END: '15:00' };
const kst = (h, m, day = 14, mon = 11, y = 2026) => new Date(Date.UTC(y, mon, day, h - 9, m));   // 2026-12-14 월요일
assert.equal(inRemindWindow(env, kst(9, 30)), false);
assert.equal(inRemindWindow(env, kst(10, 0)), true);
assert.equal(inRemindWindow(env, kst(15, 0)), true);
assert.equal(inRemindWindow(env, kst(15, 30)), false);

let summary = { count: 32, companies: 1, oldest: '12/11 10:02' };
const sent = [];
globalThis.fetch = async (url, opt) => {
  if (String(url).includes('pending_accept_summary')) return new Response(JSON.stringify(summary));
  if (String(url).includes('nager')) return new Response(JSON.stringify([{ date: '2026-12-16' }, { date: '2028-01-03' }]));
  sent.push(JSON.parse(opt.body).message);
  return new Response(JSON.stringify({ statusCode: '2000', messageId: 'm1' }));
};
let r = await runPendingReminder(env, kst(9, 0));
assert.equal(r.status, 'skipped'); assert.equal(sent.length, 0);
r = await runPendingReminder(env, kst(13, 30));
assert.equal(r.status, 'sent'); assert.equal(sent.length, 1);
assert.equal(sent[0].to, '01046919060');
assert.match(sent[0].text, /32건/);
summary = { count: 0, companies: 0, oldest: null };
r = await runPendingReminder(env, kst(14, 0));
assert.equal(r.status, 'skipped'); assert.equal(sent.length, 1);
assert.equal(isOffDay(env, kst(10, 0)), false);          // 월
assert.equal(isOffDay(env, kst(10, 0, 19)), true);       // 토
assert.equal(isOffDay(env, kst(10, 0, 20)), true);       // 일
assert.equal(isOffDay(env, kst(10, 0, 25)), true);       // 성탄절(금)
assert.equal(isOffDay(env, kst(10, 0, 9, 1, 2027)), true);  // 설 대체공휴일 2027-02-09
assert.equal(isOffDay({ ...env, PENDING_REMIND_HOLIDAYS: '2026-12-15' }, kst(10, 0, 15)), true);
summary = { count: 5, companies: 1, oldest: '12/18 20:00' };
r = await runPendingReminder(env, kst(10, 30, 19));
assert.equal(r.status, 'skipped'); assert.equal(sent.length, 1);
// 인터넷 공휴일 목록에 있는 날(가짜 2026-12-16 수)은 안 보냄
summary = { count: 5, companies: 1, oldest: '12/15 20:00' };
r = await runPendingReminder(env, kst(10, 30, 16));
assert.equal(r.status, 'skipped'); assert.equal(sent.length, 1);
r = await runPendingReminder(env, kst(10, 30, 17));
assert.equal(r.status, 'sent'); assert.equal(sent.length, 2);
assert.equal(isOffDay(env, kst(10, 0, 3, 0, 2028), ['2028-01-03']), true);
console.log(reminderText({ count: 32, companies: 1, oldest: '12/11 10:02' }));
console.log('OK');
