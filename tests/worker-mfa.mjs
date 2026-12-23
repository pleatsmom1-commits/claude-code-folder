// 로그인 2차 인증 서버(worker/mfa.js) + DB 함수(supabase/login_security.sql) 함께 점검.
// 내 PC PostgreSQL 'bt' DB 에 schema.sql → staff_activity.sql → login_security.sql 을 먼저 실행해 두세요.
// 사용: node tests/worker-mfa.mjs
import { execFileSync } from 'node:child_process';
const W = new URL('..', import.meta.url).href.replace(/\/$/, '');
const { handleMfa, placeOf } = await import(W + '/worker/mfa.js');

const pg = sql => execFileSync('sudo', ['-u', 'postgres', 'psql', '-d', 'bt', '-qtAX', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const lit = v => v === null || v === undefined ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'";
const SECRET = pg('select secret from mfa_secret');
const U = '00000000-0000-0000-0000-00000000000a';
const S1 = '11111111-1111-1111-1111-111111111111', S2 = '22222222-2222-2222-2222-222222222222';
pg(`delete from mfa_reset_requests; delete from mfa_users; delete from mfa_devices; delete from mfa_sessions; delete from mfa_codes;
    insert into auth.users(id,email) values ('${U}','s@x') on conflict do nothing;
    insert into profiles(id,company,role,phone,email) values ('${U}','가나샵','seller','010-1234-5678','s@x') on conflict(id) do update set phone=excluded.phone;`);

let sent = [], session = S1;
const tok = sid => 'h.' + Buffer.from(JSON.stringify({ sub: U, session_id: sid })).toString('base64url') + '.s';
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith('/auth/v1/user')) return init.headers.Authorization === 'Bearer bad' ? new Response('{}', { status: 401 }) : new Response(JSON.stringify({ id: U }));
  if (u.includes('/rest/v1/rpc/')) {
    const fn = u.split('/rpc/')[1];
    const args = JSON.parse(init.body);
    try {
      const out = pg(`set role anon; select public.${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ')})`);
      return new Response(out);
    } catch (e) { return new Response(JSON.stringify({ message: String(e.stderr) }), { status: 400 }); }
  }
  if (u.includes('solapi')) { sent.push(JSON.parse(init.body).message); return new Response(JSON.stringify({ statusCode: '2000', messageId: 'm' })); }
  throw new Error('unexpected ' + u);
};
const env = { SUPABASE_URL: 'https://sb', SUPABASE_KEY: 'k', SOLAPI_API_KEY: 'a', SOLAPI_API_SECRET: 's', SOLAPI_SENDER: '01054259060', MFA_SECRET: SECRET };
const call = async (action, body, e = env, token = tok(session)) => {
  const req = new Request('https://test/api/mfa/' + action, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer ' + token, 'CF-Connecting-IP': '121.134.5.6' } });
  Object.defineProperty(req, 'cf', { value: { country: 'KR', region: 'Seoul', city: 'Jung-gu', asOrganization: 'Korea Telecom' } });
  const res = await handleMfa(req, e, action);
  return { status: res.status, ...(await res.json()) };
};
const lastCode = () => (sent.at(-1).text.match(/\d{6}/) || [])[0];
const ok = (c, m, extra = '') => { console.log(c ? 'PASS' : 'FAIL', m, c ? '' : extra); if (!c) process.exitCode = 1; };
const DEV = 'a'.repeat(64);

let r = await call('send', { purpose: 'setup', phone: '010-1234-5678' }, { ...env, MFA_SECRET: '' });
ok(r.status === 503 && r.code === 'no_secret', 'MFA_SECRET 없으면 안내');
r = await call('send', { purpose: 'setup', phone: '010-1234-5678' }, { ...env, MFA_SECRET: 'wrong' });
ok(r.status === 503 && /비밀값/.test(r.error), 'MFA_SECRET 다르면 안내', JSON.stringify(r));
r = await call('send', { purpose: 'setup', phone: '01012345678' }, env, 'bad');
ok(r.status === 401, '로그인 안 된 요청 막기');
r = await call('send', { purpose: 'login' });
ok(r.code === 'no_setup', '설정 전에는 로그인 번호 안 보냄', JSON.stringify(r));

r = await call('send', { purpose: 'setup', phone: '010-1234-5678' });
ok(r.ok && sent.length === 1 && sent[0].to === '01012345678' && /인증번호 \d{6}/.test(sent[0].text), '처음 설정 번호 보내기', JSON.stringify(r)); console.log('  문자:', sent[0].text);
const code1 = lastCode();
r = await call('verify', { purpose: 'setup', code: code1, spare: '111111', remember: true, device: DEV, label: 'Windows · 크롬' });
ok(r.code === 'weak', '쉬운 예비번호 막기: ' + r.error);
r = await call('verify', { purpose: 'setup', code: code1, spare: '739104', remember: true, device: DEV, label: 'Windows · 크롬' });
ok(r.ok, '설정 완료', JSON.stringify(r));
const dev = JSON.parse(pg(`select row_to_json(d) from mfa_devices d`));
ok(dev.place === '서울 중구 근처' && dev.isp === 'KT' && dev.ip_masked === '121.134.***.***', '기기 위치 저장: ' + dev.place + ' / ' + dev.isp + ' / ' + dev.ip_masked);

// 새 로그인(다른 기기): 로그인 번호
session = S2; sent = [];
r = await call('send', { purpose: 'login' });
ok(r.ok && r.phone_masked === '010-****-5678', '새 기기 로그인 번호 보내기');
r = await call('verify', { purpose: 'login', code: '000000' });
ok(r.code === 'wrong' && r.left === 9 && /9번/.test(r.error), '틀리면 남은 횟수: ' + r.error);
r = await call('verify', { purpose: 'login', code: lastCode(), remember: false });
ok(r.ok && pg(`select count(*) from mfa_sessions where session_id='${S2}'`) === '1', '인증번호로 로그인 인증');
ok(pg('select count(*) from mfa_devices') === '1', '기억 안 함 → 기기 추가 안 됨');

// 예비번호 로그인 + 알림
session = '33333333-3333-3333-3333-333333333333'; sent = [];
r = await call('spare', { spare: '739104', remember: true, device: 'b'.repeat(64), label: 'Mac · 크롬' });
ok(r.ok && sent.length === 1 && /예비번호로 로그인/.test(sent[0].text) && /서울 중구/.test(sent[0].text), '예비번호 로그인 + 휴대폰 알림'); console.log('  문자:', sent[0]?.text.replace(/\n/g, ' / '));

// 바꾸기 전 본인 다시 확인이 없으면 막기
sent = [];
r = await call('send', { purpose: 'phone', phone: '010-9999-8888' });
ok(r.code === 'need_reauth' && sent.length === 0, '본인 다시 확인 전에는 번호 바꾸기 막기', JSON.stringify(r));
r = await call('spare-change', { spare: '580274' });
ok(r.code === 'need_reauth', '본인 다시 확인 전에는 예비번호 바꾸기 막기', JSON.stringify(r));
r = await call('reauth-spare', { spare: '000000' });
ok(r.code === 'wrong', '본인 확인: 틀린 예비번호');
r = await call('reauth-spare', { spare: '739104' });
ok(r.ok, '본인 확인: 지금 예비번호로 통과', JSON.stringify(r));

// 번호 바꾸기 → 옛 번호로 알림
sent = [];
r = await call('send', { purpose: 'phone', phone: '010-9999-8888' });
ok(r.ok && sent[0].to === '01099998888', '새 번호로 확인 번호');
r = await call('verify', { purpose: 'phone', code: lastCode() });
ok(r.ok && sent.length === 2 && sent[1].to === '01012345678' && /바뀌었어요/.test(sent[1].text), '번호 바꾸면 옛 번호로 알림');

// 예비번호 바꾸기 (지금 휴대폰 인증번호로 본인 확인)
pg(`update mfa_sessions set reauth_at = now() - interval '11 minutes'`);
r = await call('spare-change', { spare: '580274' });
ok(r.code === 'need_reauth', '본인 확인 10분 지나면 다시 확인');
sent = [];
r = await call('send', { purpose: 'reauth' });
ok(r.ok && sent[0].to === '01099998888', '본인 확인 번호는 지금 휴대폰으로', JSON.stringify(r));
r = await call('verify', { purpose: 'reauth', code: lastCode() });
ok(r.ok, '본인 확인: 휴대폰 인증번호로 통과', JSON.stringify(r));
sent = [];
r = await call('spare-change', { spare: '123123' });
ok(r.code === 'weak', '예비번호 바꾸기 쉬운 번호 막기');
r = await call('spare-change', { spare: '580274' });
ok(r.ok && sent[0].to === '01099998888', '예비번호 바꾸기 + 알림');

// 인증 안 된 새 로그인은 번호 바꾸기 못함
session = '44444444-4444-4444-4444-444444444444';
r = await call('send', { purpose: 'phone', phone: '01011112222' });
ok(r.code === 'need_verify', '인증 전 로그인은 번호 바꾸기 막기');
r = await call('send', { purpose: 'setup', phone: '01011112222' });
ok(r.code === 'need_verify', '인증 전 로그인은 다시 설정 막기');

// 3번 넘게 틀리면 셀러에게 알림(10분에 한 번), 10번 틀리면 10분 잠김
pg(`update mfa_users set fail_count = 0, alert_at = null`);
sent = [];
for (let i = 0; i < 2; i++) await call('spare', { spare: '000001' });
ok(sent.length === 0, '2번 틀릴 때까지는 알림 없음');
await call('spare', { spare: '000001' });
ok(sent.length === 1 && sent[0].to === '01099998888' && /2차 인증\(예비번호\)을 여러 번 틀렸어요/.test(sent[0].text), '3번째 틀리면 셀러에게 문자 알림'); console.log('  문자:', sent[0]?.text.replace(/\n/g, ' / '));
for (let i = 0; i < 6; i++) await call('spare', { spare: '000001' });
ok(sent.length === 1, '10분 안에는 알림 한 번만');
r = await call('spare', { spare: '000001' });
ok(r.code === 'locked' && /10분/.test(r.error), '10번 틀리면 10분 잠금: ' + r.error);
r = await call('spare', { spare: '580274' });
ok(r.code === 'locked', '잠긴 동안은 맞는 번호도 막기');

// 로그인 화면 비밀번호 틀림 → 1시간에 3번 넘으면 셀러에게 문자 (없는 아이디도 똑같이 ok)
const pwReq = (email, ip = '1.2.3.4') => { const req = new Request('https://test/api/mfa/pw-fail', { method: 'POST', body: JSON.stringify({ email, label: 'Windows · 엣지' }), headers: { 'CF-Connecting-IP': ip } }); Object.defineProperty(req, 'cf', { value: { country: 'KR', region: 'Busan', city: 'Haeundae-gu' } }); return handleMfa(req, env, 'pw-fail').then(x => x.json()); };
pg(`delete from login_pw_fails; delete from login_pw_alerts;`);
const sellerEmail = pg(`select email from profiles where id='${U}'`);
sent = [];
r = await pwReq(sellerEmail); await pwReq(sellerEmail.toUpperCase());
ok(r.ok && sent.length === 0, '비밀번호 2번 틀림까지는 알림 없음');
await pwReq(sellerEmail);
ok(sent.length === 1 && /비밀번호를 3번 틀리며/.test(sent[0].text) && /부산/.test(sent[0].text), '비밀번호 3번 틀리면 셀러에게 문자', JSON.stringify(sent)); console.log('  문자:', sent[0]?.text.replace(/\n/g, ' / '));
await pwReq(sellerEmail); await pwReq(sellerEmail);
ok(sent.length === 1, '비밀번호 알림도 10분에 한 번만');
r = await pwReq('nobody@x.com'); await pwReq('nobody@x.com'); r = await pwReq('nobody@x.com');
ok(r.ok && sent.length === 1, '없는 아이디는 알림 없이 똑같이 ok');

// 잠기면 관리자에게 초기화 요청 → 관리자 휴대폰 알림 (자동으로 풀리지는 않음)
sent = [];
r = await call('reset-request', {}, { ...env, ADMIN_NOTIFY_PHONE: '010-5425-9060,010-4691-9060' });
ok(r.ok && !r.already && sent.length === 2 && sent[0].to === '01054259060' && /초기화 요청/.test(sent[0].text), '잠김 → 관리자 2명에게 초기화 요청 알림', JSON.stringify(r)); console.log('  문자:', sent[0]?.text.replace(/\n/g, ' / '));
r = await call('reset-request', {}, { ...env, ADMIN_NOTIFY_PHONE: '010-5425-9060' });
ok(r.ok && r.already && sent.length === 2, '같은 요청은 한 번만 알림');
ok(pg(`select count(*) from mfa_users where locked_until > now()`) === '1', '요청만으로는 잠김·설정이 풀리지 않음');
pg(`update mfa_users set locked_until = null`);
r = await call('reset-request', {});
ok(r.code === 'not_locked', '잠기지 않았으면 요청 못 함');

const p = placeOf(Object.assign(new Request('https://x', { headers: { 'CF-Connecting-IP': '223.38.1.2' } }), {}));
ok(p.place === '' && p.ip === '223.38.***.***', '위치 정보 없을 때');
