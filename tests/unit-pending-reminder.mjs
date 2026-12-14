// 접수완료 알림 문자 점검: node tests/unit-pending-reminder.mjs
import assert from 'node:assert';
import { inRemindWindow, runPendingReminder, reminderText } from '../worker/pending_reminder.js';

const env = { SUPABASE_URL: 'https://x', SUPABASE_KEY: 'k', SOLAPI_API_KEY: 'a', SOLAPI_API_SECRET: 'b', SOLAPI_SENDER: '01054259060',
  PENDING_REMIND_PHONE: '010-4691-9060', PENDING_REMIND_START: '13:00', PENDING_REMIND_END: '18:00' };
const kst = (h, m) => new Date(Date.UTC(2026, 11, 14, h - 9, m));
assert.equal(inRemindWindow(env, kst(12, 30)), false);
assert.equal(inRemindWindow(env, kst(13, 0)), true);
assert.equal(inRemindWindow(env, kst(18, 0)), true);
assert.equal(inRemindWindow(env, kst(18, 30)), false);

let summary = { count: 32, companies: 1, oldest: '12/11 10:02' };
const sent = [];
globalThis.fetch = async (url, opt) => {
  if (String(url).includes('pending_accept_summary')) return new Response(JSON.stringify(summary));
  sent.push(JSON.parse(opt.body).message);
  return new Response(JSON.stringify({ statusCode: '2000', messageId: 'm1' }));
};
let r = await runPendingReminder(env, kst(12, 0));
assert.equal(r.status, 'skipped'); assert.equal(sent.length, 0);
r = await runPendingReminder(env, kst(13, 30));
assert.equal(r.status, 'sent'); assert.equal(sent.length, 1);
assert.equal(sent[0].to, '01046919060');
assert.match(sent[0].text, /32건/);
summary = { count: 0, companies: 0, oldest: null };
r = await runPendingReminder(env, kst(14, 0));
assert.equal(r.status, 'skipped'); assert.equal(sent.length, 1);
console.log(reminderText({ count: 32, companies: 1, oldest: '12/11 10:02' }));
console.log('OK');
