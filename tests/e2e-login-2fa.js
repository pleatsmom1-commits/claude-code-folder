// 로그인 2차 인증 + 로그인 팝업 공지 E2E (login-security.js, mfa-guard.js, worker/mfa.js, supabase/login_security.sql)
// 가짜 Supabase 가 내 PC PostgreSQL 'bt' DB(schema.sql → staff_activity.sql → login_security.sql 실행해 둔 것)를 그대로 씁니다.
// 사용: cd tests && npm install && node e2e-login-2fa.js
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const NM = path.join(__dirname, 'node_modules');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'out');
fs.mkdirSync(OUT, { recursive: true });
const SITE = 'http://bamnat.test';
const LIB = {
  'xlsx-js-style': 'xlsx-js-style/dist/xlsx.bundle.js', 'jszip': 'jszip/dist/jszip.min.js',
  'lucide': 'lucide/dist/umd/lucide.min.js', 'supabase-js': '@supabase/supabase-js/dist/umd/supabase.js',
};
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json' };

const pg = sql => execFileSync('sudo', ['-u', 'postgres', 'psql', '-d', 'bt', '-qtAX', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const lit = v => v === null || v === undefined ? 'NULL' : "'" + String(typeof v === 'object' ? JSON.stringify(v) : v).replace(/'/g, "''") + "'";
const ids = { seller: '00000000-0000-0000-0000-00000000000a', admin: '00000000-0000-0000-0000-0000000000ad' };
const users = {
  'seller@x.com': { id: ids.seller, pw: 'password1' },
  'admin@x.com': { id: ids.admin, pw: 'adminpass1' },
};
pg(`delete from mfa_reset_requests; delete from login_popup_views; delete from login_popups; delete from mfa_devices; delete from mfa_sessions; delete from mfa_codes; delete from mfa_users;
    update mfa_config set required_from = null;
    insert into auth.users(id,email) values ('${ids.seller}','seller@x.com'),('${ids.admin}','admin@x.com') on conflict (id) do update set email = excluded.email;
    insert into profiles(id,email,company,name,phone,role,status,admin_level) values
      ('${ids.seller}','seller@x.com','가나샵','김가나','010-1234-5678','seller','approved',null),
      ('${ids.admin}','admin@x.com','밤낮','이현재','010-5425-9060','admin','approved','owner')
    on conflict (id) do update set email=excluded.email, company=excluded.company, phone=excluded.phone, role=excluded.role, status=excluded.status, admin_level=excluded.admin_level, name=excluded.name;
    insert into login_popups(title, body, btn_label, btn_url, also_notice, allow_hide_week) values
      ('🔐 로그인 2차 인증이 시작돼요', E'12월 22일부터 **처음 쓰는 PC·휴대폰**으로 로그인하면 휴대폰 인증번호를 한 번 더 넣어요.\\n!!평소 쓰던 기기는 그대로!!예요.', '🛡️ 지금 바로 설정하기', '#mfa-setup', true, true);`);
const SECRET = pg('select secret from mfa_secret');

// ---- 가짜 Supabase (DB 는 진짜 PostgreSQL, RLS 그대로) ----
const sessions = new Map();   // token → { uid, sid }
const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function newToken(uid) {
  const sid = crypto.randomUUID();
  const t = b64url({ alg: 'HS256' }) + '.' + b64url({ sub: uid, session_id: sid, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated', aud: 'authenticated' }) + '.sig';
  sessions.set(t, { uid, sid });
  return t;
}
const who = headers => sessions.get(String(headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '')) || null;
const asUser = (w, sql) => pg(`${w ? `set request.jwt.claim.sub='${w.uid}'; set request.jwt.claim.session_id='${w.sid}'; set role authenticated;` : 'set role anon;'} ${sql}`);
const SETOF = ['login_popups_for_me', 'mfa_admin_list'];
const TABLES = ['login_popups', 'login_popup_views', 'mfa_config', 'profiles'];
function where(url) {
  const c = [];
  for (const [k, v] of url.searchParams) {
    if (['select', 'order', 'offset', 'limit', 'columns', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.')) c.push(`${k}::text = ${lit(decodeURIComponent(v.slice(3)))}`);
  }
  return c.length ? ' where ' + c.join(' and ') : '';
}
function rpcCall(w, fn, args) {
  const a = Object.entries(args || {}).map(([k, v]) => `${k} => ${lit(v)}`).join(', ');
  return SETOF.includes(fn)
    ? asUser(w, `select coalesce(json_agg(t), '[]') from public.${fn}(${a}) t`)
    : asUser(w, `select coalesce(to_json(public.${fn}(${a})), 'null')`);
}
function table(w, method, name, url, body) {
  const cols = b => Object.keys(Array.isArray(b) ? b[0] : b).map(c => `"${c}"`).join(',');
  if (method === 'GET') return asUser(w, `select coalesce(json_agg(t), '[]') from (select * from public.${name}${where(url)}) t`);
  if (method === 'POST') { const list = Array.isArray(body) ? body : [body]; return asUser(w, `with r as (insert into public.${name} (${cols(list)}) select ${cols(list)} from json_populate_recordset(null::public.${name}, ${lit(list)}) returning *) select coalesce(json_agg(r), '[]') from r`); }
  if (method === 'PATCH') return asUser(w, `with r as (update public.${name} set (${cols(body)}) = (select ${cols(body)} from json_populate_record(null::public.${name}, ${lit(body)}))${where(url)} returning *) select coalesce(json_agg(r), '[]') from r`);
  if (method === 'DELETE') return asUser(w, `with r as (delete from public.${name}${where(url)} returning *) select coalesce(json_agg(r), '[]') from r`);
}

// ---- 서버(worker/mfa.js) — 안에서 부르는 Supabase·솔라피도 가짜로 ----
const sms = [];
let workerMfa;
const nodeFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith('/auth/v1/user')) { const w = who(init.headers); return w ? new Response(JSON.stringify({ id: w.uid })) : new Response('{}', { status: 401 }); }
  if (u.includes('/rest/v1/rpc/')) {
    try { return new Response(rpcCall(null, u.split('/rpc/')[1], JSON.parse(init.body))); }
    catch (e) { return new Response(JSON.stringify({ message: String(e.stderr) }), { status: 400 }); }
  }
  if (u.includes('solapi')) { sms.push(JSON.parse(init.body).message); return new Response(JSON.stringify({ statusCode: '2000', messageId: 'm' })); }
  return nodeFetch(url, init);
};
const env = { SUPABASE_URL: 'https://sb', SUPABASE_KEY: 'k', SOLAPI_API_KEY: 'a', SOLAPI_API_SECRET: 's', SOLAPI_SENDER: '01054259060', MFA_SECRET: SECRET };
const lastCode = () => ((sms.at(-1) || {}).text || '').match(/\d{6}/)?.[0];

let fails = 0;
const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fails++; };
const consoleErrors = [];

async function setup(context, place) {
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    const json = (status, data) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: typeof data === 'string' ? data : JSON.stringify(data) });
    const lib = Object.entries(LIB).find(([k]) => req.url().includes(k));
    if (lib) return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(NM, lib[1])) });
    if (url.origin === SITE) {
      if (url.pathname.startsWith('/api/mfa/')) {
        if (!workerMfa) workerMfa = await import(path.join(ROOT, 'worker/mfa.js'));
        const r = new Request(url.href, { method: 'POST', body: req.postData(), headers: { Authorization: req.headers()['authorization'] || '', 'CF-Connecting-IP': place.ip } });
        Object.defineProperty(r, 'cf', { value: place.cf });
        const res = await workerMfa.handleMfa(r, env, url.pathname.slice('/api/mfa/'.length));
        return json(res.status, await res.text());
      }
      if (url.pathname.startsWith('/api/')) return json(200, {});
      let p = decodeURIComponent(url.pathname);
      if (p.endsWith('/')) p += 'index.html';
      const file = path.join(ROOT, p);
      if (fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ contentType: MIME[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
      if (fs.existsSync(file + '.html')) return route.fulfill({ contentType: 'text/html', body: fs.readFileSync(file + '.html') });
      return route.fulfill({ status: 404, body: 'not found' });
    }
    if (!url.hostname.endsWith('supabase.co')) return route.fulfill({ contentType: 'text/javascript', body: '' });

    const method = req.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    let body = null; try { body = req.postDataJSON(); } catch { body = null; }
    const w = who(req.headers());
    if (url.pathname === '/auth/v1/token') {
      const u = users[body.email];
      if (!u || u.pw !== body.password) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
      return json(200, { access_token: newToken(u.id), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: { id: u.id, email: body.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } });
    }
    if (url.pathname === '/auth/v1/user') return w ? json(200, { id: w.uid, aud: 'authenticated', role: 'authenticated' }) : json(401, { msg: 'no' });
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    try {
      if (url.pathname.startsWith('/rest/v1/rpc/')) {
        const fn = url.pathname.split('/rpc/')[1];
        const exists = pg(`select count(*) from pg_proc where proname = ${lit(fn)}`) !== '0';
        if (!exists) return json(404, { code: 'PGRST202', message: 'Could not find the function' });
        return json(200, rpcCall(w, fn, body));
      }
      const name = url.pathname.replace('/rest/v1/', '');
      if (TABLES.includes(name)) {
        const out = JSON.parse(table(w, method, name, url, body) || '[]');
        if ((req.headers()['accept'] || '').includes('vnd.pgrst.object')) return out.length ? json(200, out[0]) : json(406, { code: 'PGRST116', message: 'no rows' });
        return json(method === 'POST' ? 201 : 200, out);
      }
    } catch (e) { return json(400, { code: 'P0001', message: String(e.stderr || e.message).split('\n')[0].replace(/^ERROR:\s*/, '') }); }
    return json(method === 'GET' ? 200 : 201, []);
  });
}

async function newPage(browser, place, label) {
  const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, deviceScaleFactor: 1, userAgent: label });
  await setup(context, place);
  const page = await context.newPage();
  page.on('dialog', d => { page.lastDialog = d.message(); d.accept(); });
  page.on('pageerror', e => consoleErrors.push(label + ': ' + e.message));
  return { context, page };
}
async function login(page, email, pw, admin) {
  await page.goto(SITE + '/');
  if (admin) await page.click('#tab-btn-admin');
  await page.fill('#login-email', email);
  await page.fill('#login-pw', pw);
  await page.click('#btn-login');
}
const SEOUL = { ip: '121.134.5.6', cf: { country: 'KR', region: 'Seoul', city: 'Jung-gu', asOrganization: 'Korea Telecom' } };
const BUSAN = { ip: '61.79.10.20', cf: { country: 'KR', region: 'Busan', city: 'Haeundae-gu', asOrganization: 'LG POWERCOMM' } };
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

(async () => {
  const browser = await chromium.launch();

  // 1) 셀러: 아직 설정 안 함 → 그냥 들어가고, 팝업 공지 → [지금 바로 설정하기] → 설정
  const A = await newPage(browser, SEOUL, WIN);
  await login(A.page, 'seller@x.com', 'password1');
  await A.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  ok(true, '설정 전 셀러는 비밀번호만으로 들어감');
  await A.page.waitForSelector('#login-popup:not(.hidden)', { timeout: 5000 });
  await A.page.screenshot({ path: path.join(OUT, 'mfa-1-popup.png') });
  ok(await A.page.isVisible('text=지금 바로 설정하기'), '로그인 팝업 공지 + 설정 버튼');
  ok(await A.page.isVisible('#login-popup >> text=오늘 하루 보지 않기') && await A.page.isVisible('#login-popup >> text=일주일 보지 않기'), '[오늘 하루]·[일주일 보지 않기] 버튼');
  await A.page.click('text=지금 바로 설정하기');
  await A.page.waitForSelector('#mfa-screen:not(.hidden) >> text=로그인 보안 설정');
  ok(await A.page.inputValue('#mfa-phone') === '010-1234-5678', '가입 번호가 미리 들어가 있음');
  await A.page.click('#mfa-send');
  await A.page.waitForSelector('#mfa-code-area:not(.hidden)');
  ok(sms.length === 1 && sms[0].to === '01012345678', '설정 인증번호 문자 발송');
  await A.page.fill('#mfa-code', lastCode());
  await A.page.fill('#mfa-spare1', '123456'); await A.page.fill('#mfa-spare2', '123456');
  await A.page.click('#mfa-ok');
  ok(/이어지는 숫자/.test(await A.page.textContent('#mfa-msg')), '쉬운 예비번호 막기');
  await A.page.fill('#mfa-spare1', '739104'); await A.page.fill('#mfa-spare2', '739104');
  await A.page.screenshot({ path: path.join(OUT, 'mfa-2-setup.png') });
  await A.page.click('#mfa-ok');
  await A.page.waitForSelector('#mfa-screen', { state: 'hidden' });
  ok(/설정이 끝났어요/.test(A.page.lastDialog || ''), '설정 완료 안내');
  ok(pg(`select count(*) from mfa_devices where user_id='${ids.seller}'`) === '1', '이 기기 기억됨');

  // 내 정보 > 로그인 보안
  await A.page.evaluate(() => openMyPage());
  await A.page.waitForSelector('#mypage-security >> text=기억된 기기');
  await A.page.waitForTimeout(500);
  ok(await A.page.isVisible('#mypage-security >> text=지금 이 기기'), '내 정보: 지금 이 기기 표시');
  if (!(await A.page.isVisible('#mypage-security >> text=지금 이 기기'))) console.log(await A.page.innerText('#mypage-security'));
  ok(await A.page.isVisible('#mypage-security >> text=서울 중구 근처 · KT'), '내 정보: 위치·통신사 표시');

  // 2) 다른 기기(부산 Mac): 인증번호 화면
  const B = await newPage(browser, BUSAN, MAC);
  await login(B.page, 'seller@x.com', 'password1');
  await B.page.waitForSelector('#mfa-screen:not(.hidden) >> text=처음 쓰는 기기예요', { timeout: 10000 });
  ok(await B.page.isHidden('#seller-dashboard'), '새 기기: 셀러 화면 안 열림');
  ok(await B.page.isVisible('text=010-****-5678'), '등록 휴대폰 가려서 표시');
  await B.page.click('#mfa-send');
  await B.page.waitForSelector('#mfa-code-area:not(.hidden)');
  await B.page.screenshot({ path: path.join(OUT, 'mfa-3-code.png') });
  // 인증 끝나기 전 다른 화면(재고표) 주소로 가면 첫 화면으로
  const G = await B.context.newPage();
  G.on('dialog', d => d.accept());
  await G.goto(SITE + '/inventory.html');
  await G.waitForURL(SITE + '/', { timeout: 8000 }).then(() => ok(true, '인증 전 재고표 주소 → 첫 화면으로'), () => ok(false, '인증 전 재고표 주소 → 첫 화면으로'));
  await G.close();
  await B.page.fill('#mfa-code', '000000');
  await B.page.click('#mfa-ok');
  await B.page.waitForFunction(() => /맞지 않아요/.test(document.getElementById('mfa-msg').textContent));
  ok(true, '틀린 번호 안내: ' + await B.page.textContent('#mfa-msg'));
  await B.page.fill('#mfa-code', lastCode());
  await B.page.click('#mfa-ok');
  await B.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  ok(true, '맞는 번호 → 셀러 화면');

  // 3) 또 다른 기기(아이폰): 예비번호
  const C = await newPage(browser, SEOUL, IPHONE);
  await login(C.page, 'seller@x.com', 'password1');
  await C.page.waitForSelector('#mfa-screen:not(.hidden) >> text=처음 쓰는 기기예요', { timeout: 10000 });
  await C.page.click('text=휴대폰이 없어요');
  await C.page.fill('#mfa-spare', '739104');
  await C.page.screenshot({ path: path.join(OUT, 'mfa-4-spare.png') });
  const before = sms.length;
  await C.page.click('#mfa-ok');
  await C.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  ok(sms.length === before + 1 && /예비번호로 로그인/.test(sms.at(-1).text), '예비번호 → 들어감 + 휴대폰 알림');

  // 4) 처음 기기(A) 새로고침 → 다시 안 물어봄, 내 정보 기기 3개 + 처음 보는 지역
  await A.page.reload();
  await A.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  ok(await A.page.isHidden('#mfa-screen'), '기억된 기기는 다시 안 물어봄');
  await A.page.evaluate(() => { document.getElementById('login-popup')?.classList.add('hidden'); openMyPage(); });
  await A.page.waitForSelector('#mypage-security >> text=Mac · 크롬');
  ok(await A.page.isVisible('#mypage-security >> text=처음 보는 지역'), '부산 기기에 처음 보는 지역 표시');
  const sec = await A.page.$('#mypage-security');
  await sec.screenshot({ path: path.join(OUT, 'mfa-5-mypage.png') });
  ok(await A.page.isVisible('#mypage-security >> text=다음 확인'), '기기마다 다음 정기 확인 날짜');

  // 번호·예비번호 바꾸기 전 본인 다시 확인
  await A.page.click('#mypage-security >> text=번호 바꾸기 >> nth=0');
  await A.page.waitForSelector('#mfa-screen:not(.hidden) >> text=본인 확인');
  ok(await A.page.isHidden('#mypage-security #mfa-phone-form'), '본인 확인 전에는 새 번호 칸 안 보임');
  await A.page.screenshot({ path: path.join(OUT, 'mfa-8-reauth.png') });
  await A.page.fill('#mfa-screen #mfa-respare', '000000');
  await A.page.click('#mfa-screen #mfa-respare-ok');
  await A.page.waitForFunction(() => /맞지 않아요/.test(document.querySelector('#mfa-screen #mfa-msg')?.textContent || ''));
  ok(true, '틀린 예비번호 → 안내');
  await A.page.fill('#mfa-screen #mfa-respare', '739104');
  await A.page.click('#mfa-screen #mfa-respare-ok');
  await A.page.waitForSelector('#mypage-security #mfa-phone-form:not(.hidden)');
  ok(await A.page.isHidden('#mfa-screen'), '예비번호로 본인 확인 → 새 번호 칸 열림');
  await A.page.click('#mypage-security >> text=예비번호 바꾸기 >> nth=0');
  await A.page.waitForSelector('#mfa-screen:not(.hidden) >> text=본인 확인');
  await A.page.click('#mfa-screen #mfa-send');
  await A.page.waitForSelector('#mfa-screen #mfa-code-area:not(.hidden)');
  ok(sms.at(-1).to === '01012345678', '본인 확인 번호는 지금 등록된 휴대폰으로');
  await A.page.fill('#mfa-screen #mfa-code', lastCode());
  await A.page.click('#mfa-screen #mfa-ok');
  await A.page.waitForSelector('#mypage-security #mfa-spare-form:not(.hidden)');
  ok(true, '휴대폰 인증번호로 본인 확인 → 새 예비번호 칸 열림');

  // 4-2) 정기 확인: 기억된 기기도 14일 지나면 인증번호를 다시 물어봄
  pg(`update mfa_devices set verified_at = now() - interval '15 days' where user_id='${ids.seller}';
      update mfa_sessions set verified_at = now() - interval '15 days' where user_id='${ids.seller}';`);
  await A.page.reload();
  await A.page.waitForSelector('#mfa-screen:not(.hidden) >> text=정기 확인', { timeout: 10000 });
  await A.page.screenshot({ path: path.join(OUT, 'mfa-5b-periodic.png') });
  ok(true, '14일 지난 기억된 기기 → 정기 확인 인증번호 화면');
  await A.page.click('#mfa-send');
  await A.page.waitForSelector('#mfa-code-area:not(.hidden)');
  await A.page.fill('#mfa-code', lastCode());
  await A.page.click('#mfa-ok');
  await A.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  ok(pg(`select count(*) from mfa_devices where user_id='${ids.seller}' and verified_at > now() - interval '1 minute'`) === '1', '정기 확인 후 이 기기 다시 14일');
  await A.page.reload();
  await A.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  await A.page.waitForTimeout(800);
  ok(await A.page.isHidden('#mfa-screen'), '정기 확인 뒤에는 다시 안 물어봄');
  await A.page.evaluate(() => { document.getElementById('login-popup')?.classList.add('hidden'); openMyPage(); });
  await A.page.waitForSelector('#mypage-security >> text=번호 바꾸기');

  // 4-3) 새 기기에서 예비번호 10번 틀림 → 잠김 → [관리자에게 초기화 요청]
  const L = await newPage(browser, BUSAN, MAC);
  await login(L.page, 'seller@x.com', 'password1');
  await L.page.waitForSelector('#mfa-screen:not(.hidden) >> text=처음 쓰는 기기', { timeout: 10000 });
  await L.page.click('text=휴대폰이 없어요');
  for (let i = 0; i < 10; i++) {
    await L.page.fill('#mfa-screen #mfa-spare', '000001');
    await L.page.click('#mfa-screen #mfa-ok');
    await L.page.waitForFunction(n => /맞지 않아요|잠겼어요/.test(document.querySelector('#mfa-screen #mfa-msg')?.textContent || '') && window.__n !== n, i).catch(() => {});
    await L.page.waitForTimeout(300);
  }
  await L.page.waitForSelector('#mfa-screen #mfa-reset-btn', { timeout: 5000 }).then(() => ok(true, '10번 틀려 잠기면 [관리자에게 초기화 요청하기] 버튼'), () => ok(false, '10번 틀려 잠기면 [관리자에게 초기화 요청하기] 버튼'));
  const before2 = sms.length;
  await L.page.click('#mfa-screen #mfa-reset-btn');
  await L.page.waitForSelector('#mfa-screen >> text=요청을 보냈어요');
  await L.page.screenshot({ path: path.join(OUT, 'mfa-9-reset-request.png') });
  ok(sms.length > before2 && /초기화 요청/.test(sms.at(-1).text), '관리자 휴대폰으로 초기화 요청 알림');
  ok(pg(`select count(*) from mfa_reset_requests where user_id='${ids.seller}' and done_at is null`) === '1', '초기화 요청 저장');

  // 5) 관리자: 팝업 공지 탭, 2차 인증 초기화
  const D = await newPage(browser, SEOUL, WIN);
  await login(D.page, 'admin@x.com', 'adminpass1', true);
  await D.page.waitForSelector('#admin-dashboard:not(.hidden)', { timeout: 10000 });
  await D.page.evaluate(() => switchAdminTab('popups'));
  await D.page.waitForSelector('#admin-popups-panel >> text=팝업 목록');
  ok(await D.page.isVisible('#admin-popups-panel >> text=본 업체 1곳'), '팝업 본 업체 수');
  D.page.lastDialog = '';
  await D.page.selectOption('#mfa-device-days', '7');
  await D.page.waitForFunction(() => true); await D.page.waitForTimeout(500);
  ok(pg(`select device_days from mfa_config`) === '7', '관리자: 정기 확인 주기 7일로 바꾸기');
  pg(`update mfa_config set device_days = 14`);
  await D.page.click('text=+ 새 팝업 만들기');
  await D.page.fill('#pf-title', '🎄 연말 택배 마감 안내');
  await D.page.fill('#pf-body', '{상호}님, 12월 31일은 오후 1시까지 접수한 주문만 출고돼요.');
  await D.page.check('#pf-hide-week');
  await D.page.click('#pf-save');
  await D.page.waitForSelector('#admin-popups-panel >> text=🎄 연말 택배 마감 안내');
  ok(pg(`select count(*) from login_popups`) === '2', '새 팝업 저장');
  ok(pg(`select allow_hide_week::text from login_popups where title like '%연말%'`) === 'true', '[일주일 보지 않기] 설정 저장');
  ok(await D.page.isVisible('#admin-popups-panel >> text=🎄 연말 택배 마감 안내') && pg(`select (start_at <= now() and start_at > now() - interval '5 minutes')::text from login_popups where title like '%연말%'`) === 'true', '시작 시간 한국시간 그대로 (바로 켜짐)');
  await D.page.screenshot({ path: path.join(OUT, 'mfa-6-admin-popups.png'), fullPage: false });
  await D.page.evaluate(() => switchAdminTab('sellers'));
  await D.page.waitForSelector('#seller-admin-list button:has-text("초기화 요청 왔어요")', { timeout: 8000 })
    .then(() => ok(true, '관리자 셀러 목록: [📩 초기화 요청 왔어요] 표시'), () => ok(false, '관리자 셀러 목록: [📩 초기화 요청 왔어요] 표시'));
  ok(await D.page.isVisible('#seller-admin-list button:has-text("잠금 풀기")'), '잠긴 셀러에 [🔓 잠금 풀기] 버튼');
  await D.page.click('#seller-admin-list button:has-text("잠금 풀기")');
  await new Promise(r => setTimeout(r, 1200));
  ok(pg(`select count(*) from mfa_users where user_id='${ids.seller}' and locked_until is null and setup_at is not null`) === '1', '잠금 풀기 → 잠금만 풀리고 설정은 그대로');
  await D.page.waitForSelector('#seller-admin-list button[onclick*="adminReset"]');
  await D.page.click('#seller-admin-list button[onclick*="adminReset"]');
  await D.page.waitForFunction(() => true);
  await new Promise(r => setTimeout(r, 1500));
  ok(pg(`select count(*) from mfa_users where user_id='${ids.seller}'`) === '0' && pg(`select count(*) from mfa_devices where user_id='${ids.seller}'`) === '0', '관리자 초기화 → 셀러 2차 인증 지워짐');
  ok(pg(`select count(*) from mfa_reset_requests where done_at is null`) === '0', '요청 처리됨');
  ok(pg(`select count(*) from admin_activity where table_name='mfa_users'`) !== '0', '초기화 작업 기록 남음');

  // 5-2) [내 정보] 칸이 화면에 남아 있는 채로 설정 창을 열어도 인증번호 입력 칸이 보여야 함
  ok(await A.page.locator('#mypage-security #mfa-code-area').count() === 1, '(준비) 내 정보에 번호 바꾸기 칸이 남아 있음');
  await A.page.evaluate(() => BamnatMfa.openSetup());
  await A.page.waitForSelector('#mfa-screen:not(.hidden) >> text=로그인 보안 설정');
  await A.page.click('#mfa-screen #mfa-send');
  await A.page.waitForSelector('#mfa-screen #mfa-code-area:not(.hidden)', { timeout: 5000 })
    .then(() => ok(true, '설정 창에서 번호 받기 → 인증번호 입력 칸 보임'), () => ok(false, '설정 창에서 번호 받기 → 인증번호 입력 칸 보임'));
  await A.page.fill('#mfa-screen #mfa-code', lastCode());
  await A.page.fill('#mfa-screen #mfa-spare1', '739104'); await A.page.fill('#mfa-screen #mfa-spare2', '739104');
  await A.page.click('#mfa-screen #mfa-ok');
  await A.page.waitForSelector('#mfa-screen', { state: 'hidden' });
  ok(pg(`select count(*) from mfa_users where user_id='${ids.seller}' and setup_at is not null`) === '1', '다시 설정 완료');
  pg(`delete from mfa_users where user_id='${ids.seller}'; delete from mfa_devices where user_id='${ids.seller}'; delete from mfa_sessions where user_id='${ids.seller}';`);

  // 6) 공지사항 페이지에 DB 공지
  const N = await D.context.newPage();
  await N.goto(SITE + '/notice/');
  await N.waitForSelector('text=로그인 2차 인증이 시작돼요', { timeout: 6000 }).then(() => ok(true, '공지사항에도 올라감'), () => ok(false, '공지사항에도 올라감'));

  // 6-2) 로그인 화면에서 비밀번호 3번 틀리면 셀러 휴대폰으로 문자
  pg(`delete from login_pw_fails; delete from login_pw_alerts;`);
  const P = await newPage(browser, BUSAN, MAC);
  const pwBefore = sms.length;
  for (let i = 0; i < 3; i++) {
    await login(P.page, 'seller@x.com', 'wrongpass' + i);
    await P.page.waitForFunction(() => true); await P.page.waitForTimeout(800);
  }
  ok(sms.length === pwBefore + 1 && /비밀번호를 3번 틀리며/.test(sms.at(-1).text) && sms.at(-1).to === '01012345678', '비밀번호 3번 틀리면 셀러에게 문자');

  // 7) 모든 아이디 필수 + [다음에 할게요] 기간, 팝업 두 개 나란히
  pg(`update mfa_config set required_from = now() - interval '1 minute', skip_until = now() + interval '1 day'`);
  const E = await newPage(browser, SEOUL, WIN);
  await login(E.page, 'seller@x.com', 'password1');
  await E.page.waitForSelector('#mfa-screen:not(.hidden) >> text=로그인 보안 설정', { timeout: 10000 });
  ok(await E.page.isVisible('#mfa-skip'), '미루기 기간: 설정 창에 [다음에 할게요]');
  await E.page.click('#mfa-skip');
  await E.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  await E.page.waitForSelector('#login-popup:not(.hidden)', { timeout: 5000 });
  ok(await E.page.locator('#login-popup [data-popup]').count() === 2, '팝업 두 개가 따로 동시에 뜸');
  ok(!(await E.page.isVisible('#login-popup >> text=다음 공지')), '[다음 공지] 버튼 없음');
  ok(await E.page.isVisible('#login-popup >> text=가나샵님, 12월 31일'), '{상호} → 업체 이름으로 바뀜');
  ok(await E.page.isVisible('#login-popup [data-popup] >> text=다음에 할게요'), '2차 인증 안내 팝업은 [다음에 할게요]로 닫기');
  await E.page.screenshot({ path: path.join(OUT, 'mfa-7-two-popups.png') });
  await E.page.evaluate(() => Promise.all([BamnatPopups.showForSeller(), BamnatPopups.showForSeller()]));   // 로그인 신호 두 번
  await E.page.click('#login-popup >> text=다음에 할게요');
  ok(await E.page.locator('#login-popup [data-popup]').count() === 1, '하나 닫아도 다른 팝업은 그대로');
  await E.page.click('#login-popup [data-x]');
  ok(await E.page.isHidden('#login-popup'), '마지막 팝업 위쪽 ✕ → 모두 닫힘');
  // 로그아웃 → 다시 로그인하면 [닫기]만 눌렀던 팝업은 다시 뜸 (일주일 보지 않기 누른 것은 안 뜸)
  await E.page.evaluate(() => logout());
  await login(E.page, 'seller@x.com', 'password1');
  await E.page.waitForSelector('#mfa-screen:not(.hidden) >> text=로그인 보안 설정', { timeout: 10000 });
  await E.page.click('#mfa-skip');
  await E.page.waitForSelector('#login-popup:not(.hidden)', { timeout: 6000 }).then(() => {}, () => {});
  ok(await E.page.locator('#login-popup [data-popup]').count() === 2, '다시 로그인하면 [닫기]만 누른 팝업은 또 뜸');
  await E.page.click('#login-popup [data-popup] >> text=일주일 보지 않기');
  await E.page.click('#login-popup [data-x]');
  await E.page.evaluate(() => logout());
  await login(E.page, 'seller@x.com', 'password1');
  await E.page.waitForSelector('#mfa-screen:not(.hidden) >> text=로그인 보안 설정', { timeout: 10000 });
  await E.page.click('#mfa-skip');
  await E.page.waitForSelector('#login-popup:not(.hidden)', { timeout: 6000 }).then(() => {}, () => {});
  ok(await E.page.locator('#login-popup [data-popup]').count() === 1, '[일주일 보지 않기] 누른 팝업은 다시 안 뜸');
  await E.page.click('#login-popup [data-x]');
  await E.page.reload();
  await E.page.waitForSelector('#seller-dashboard:not(.hidden)', { timeout: 10000 });
  await E.page.waitForTimeout(800);
  ok(await E.page.isHidden('#mfa-screen'), '같은 창 새로고침은 다시 안 물어봄');
  pg(`update mfa_config set skip_until = now() - interval '1 minute'`);
  const F = await newPage(browser, SEOUL, WIN);
  await login(F.page, 'seller@x.com', 'password1');
  await F.page.waitForSelector('#mfa-screen:not(.hidden) >> text=로그인 보안 설정', { timeout: 10000 });
  ok(!(await F.page.isVisible('#mfa-skip')), '미루기 기간 끝나면 [다음에 할게요] 없음');

  ok(consoleErrors.length === 0, '화면 오류 없음 ' + consoleErrors.join(' | '));
  await browser.close();
  console.log(fails ? `${fails}개 실패` : '모두 통과');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
