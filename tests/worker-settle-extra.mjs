// 정산 거래처 '추가 연락처'(phone2) — 정산서 알림톡·문자가 대표 번호 + 추가 번호 모두에게 가는지. 사용: node tests/worker-settle-extra.mjs
const W = new URL('..', import.meta.url).href.replace(/\/$/, '');
const { handleSettleSend, handleSettleMessage, contactPhoneMap } = await import(W + '/worker/alimtalk.js');
const env = { SUPABASE_URL: 'https://sb', SUPABASE_KEY: 'k', SOLAPI_API_KEY: 'a', SOLAPI_API_SECRET: 's', SOLAPI_SENDER: '01054259060', SOLAPI_PF_ID: 'pf', SOLAPI_TEMPLATE_ID: 'tp' };
let contacts = [
  { company: '럭스걸', phone: '01077778888', phone2: '01011112222,010-3333-4444' },
  { company: '몬다', phone: '01033334444', phone2: null },
  { company: '카터', phone: null, phone2: '01055556666' },
  { company: '없음', phone: null, phone2: '' },
];
const settlements = ['럭스걸', '몬다', '카터', '없음'].map((c, i) => ({ id: i + 1, token: 'T' + i, company: c, seq: i + 1, total: 1000, result: '청구', data: {}, sent_at: null, updated_at: '2026-12-24T00:00:00Z', settle_date: '2026-12-24' }));
let sent = [], patches = [], failTo = null;
globalThis.fetch = async (url, init = {}) => {
  const u = decodeURIComponent(String(url));
  if (u.includes('is_admin')) return new Response('true');
  if (u.includes('/settlements?') && init.method === 'PATCH') { patches.push({ u, b: JSON.parse(init.body) }); return new Response(''); }
  if (u.includes('/settlements?')) return new Response(JSON.stringify(settlements));
  if (u.includes('/settle_contacts?')) return new Response(JSON.stringify(contacts));
  if (u.includes('solapi')) {
    const m = JSON.parse(init.body).message; sent.push(m);
    if (m.to === failTo) return new Response(JSON.stringify({ errorMessage: '번호 오류' }), { status: 400 });
    return new Response(JSON.stringify({ statusCode: '2000' }));
  }
  throw new Error('unexpected ' + u);
};
const req = (path, body) => new Request('https://bamnat-delivery.bamnat.workers.dev' + path, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer t' } });
const ok = (c, m, x = '') => { console.log(c ? 'PASS' : 'FAIL', m, x); if (!c) process.exitCode = 1; };

const map = contactPhoneMap(contacts);
ok(JSON.stringify(map.get('럭스걸')) === '["01077778888","01011112222","01033334444"]', 'map: main + extras', JSON.stringify(map.get('럭스걸')));
ok(map.get('없음').length === 0, 'map: no phone');

// 1) 정산서 알림톡
let r = await (await handleSettleSend(req('/api/settle/send', { date: '2026-12-24' }), env)).json();
const tos = sent.map(m => m.to).sort();
ok(JSON.stringify(tos) === JSON.stringify(['01011112222', '01033334444', '01033334444', '01055556666', '01077778888'].sort()), 'settle: sent to main+extra', JSON.stringify(tos));
ok(r.summary.sent === 3 && r.summary.skipped === 1, 'settle summary: 3 companies sent, 1 no phone', JSON.stringify(r.summary));
ok(r.results.find(x => x.company === '럭스걸').message.includes('3개 번호'), 'settle: message shows count');
ok(patches.length === 3 && patches.every(p => p.b.send_status === '접수'), 'settle: 3 rows recorded as sent');

// 2) 한 번호 실패 → 일부 접수(발송됨으로 기록) + 실패 번호 표시
sent = []; patches = []; failTo = '01011112222';
r = await (await handleSettleSend(req('/api/settle/send', { date: '2026-12-24', companies: ['럭스걸'], resend: true }), env)).json();
const lx = r.results[0];
ok(lx.status === 'sent' && lx.message.includes('일부 접수됨 (2/3)') && lx.message.includes('010-****-2222'), 'partial failure', lx.message);
ok(patches[0].b.send_status === '접수', 'partial failure recorded as sent');
failTo = null;

// 3) 공지/독촉 문자도 추가 번호로
sent = [];
r = await (await handleSettleMessage(req('/api/settle/message', { date: '2026-12-24', companies: ['럭스걸', '카터'], text: '{상호}님 공지' }), env)).json();
ok(sent.length === 4 && r.summary.sent === 2, 'message: 4 numbers for 2 companies', JSON.stringify(sent.map(m => m.to)));

// 4) SQL 실행 전(phone2 칸 없음)에도 그대로 동작
contacts = contacts.map(({ phone2, ...c }) => c); sent = [];
r = await (await handleSettleSend(req('/api/settle/send', { date: '2026-12-24', resend: true }), env)).json();
ok(sent.length === 2 && r.summary.sent === 2, 'without phone2 column: main only', JSON.stringify(r.summary));
