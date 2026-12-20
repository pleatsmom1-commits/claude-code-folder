// 셀러 [미출고 주문 다시 접수]. 사용: cd tests && node e2e-redo-orders.js   (SHOT_DIR 를 주면 그림 저장, BEFORE=1 이면 바꾸기 전 화면만)
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const fs = require('fs');

const NM = path.join(__dirname, 'node_modules');
const ROOT = path.join(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, process.env.PAGE_FILE || 'index.html') + '?test';
const SHIP_PAGE = 'file://' + path.join(ROOT, 'ship.html');
const LIB = {
  'cdn.tailwindcss.com': '@tailwindcss/browser/dist/index.global.js',
  'xlsx-js-style': 'xlsx-js-style/dist/xlsx.bundle.js',
  'jszip': 'jszip/dist/jszip.min.js',
  'lucide': 'lucide/dist/umd/lucide.min.js',
  'supabase-js': '@supabase/supabase-js/dist/umd/supabase.js',
};


const todayKst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
const kst = (daysAgo, hour) => { const d = new Date(todayKst + 'T00:00:00+09:00'); d.setTime(d.getTime() - daysAgo * 86400000 + hour * 3600000); return d.toISOString(); };
const O = (id, recipient, product, no, item, created_at, extra = {}) => ({ id, seller_id: '00000000-0000-0000-0000-00000000000a', seller_company: '가나 샵', sender_name: '밤낮딜리버리(가나 샵)', recipient, phone: '010-2222-' + String(no).padStart(4, '0'), address: '서울 강남구 테헤란로 1', detail_address: '', product, wholesale_company: '디오트 2층', wholesale_product: '', bamnat_memo: '', status: '접수완료', ship_status: '미출고', order_type: 'fulfillment', order_no: no, item_no: item, seller_order_no: no, created_at, ...extra });
const ago = d => new Date(Date.now() - d * 86400000).toISOString();
const ids = { seller: '00000000-0000-0000-0000-00000000000a', admin: '00000000-0000-0000-0000-0000000000ad' };
const users = {
  'seller@x.com': { id: ids.seller, pw: 'password1', profile: { id: ids.seller, email: 'seller@x.com', company: '가나 샵', name: '김', phone: '010-1111-2222', role: 'seller', status: 'approved', created_at: '2026-09-01T00:00:00Z' } },
  'admin@x.com': { id: ids.admin, pw: 'adminpass1', profile: { id: ids.admin, email: 'admin@x.com', company: '밤낮', name: '관리', phone: '', role: 'admin', status: 'approved', created_at: '2026-08-01T00:00:00Z' } },
};
const tables = {
  orders: [
    O('ORD-R0', '정다은', '롱스커트 블랙 S 1개', 8, 1, kst(2, 1)),
    O('ORD-R1', '정다은', '롱스커트 블랙 S 1개', 9, 1, kst(1, 16), { bamnat_memo: '[재접수]', phone: '010-2222-0008' }),
    O('ORD-T', '송장있음', '청바지 블루 M 1개', 10, 1, kst(1, 1), { tracking_no: '6012345678901', courier: '우체국택배' }),
    O('ORD-A', '홍길동', '꽃무늬 원피스 블랙 F 1개', 11, 1, kst(1, 1.5)),
    O('ORD-H1', '김철수', '(합) 니트 아이보리 1개', 12, 1, kst(1, 2)),
    O('ORD-H2', '김철수', '(합) 슬랙스 블랙 M 1개', 12, 2, kst(1, 2)),
    O('ORD-N2', '박민수', '후드티 그레이 L 1개', 13, 1, kst(0, 1), { tracking_no: '6012345679999', courier: '우체국택배' }),
    O('ORD-N', '이영희', '가디건 베이지 F 1개', 14, 1, kst(0, 2)),
    O('ORD-E', '최지우', '맨투맨 블랙 F 1개', 15, 1, kst(0, 17)),
    O('ORD-W', '대기중', '셔츠 화이트 1개', 16, 1, kst(0, 20), { status: '접수대기' }),
  ],
  couriers: [{ id: 'c1', name: '우체국택배', sort_order: 1 }],
  address_book: [], pickup_requests: [{ id: 'p1', seller_id: ids.admin, seller_company: '에이치제이', orderer_name: '에이치제이', orderer_phone: '01068626822', store_name: '엑시토', store_location: '벨포스트 3층 12호', store_phone: '01075049991', prepay: true, prepay_misong: false, agreed: true, memo: '비회원 간단접수 #5 오늘 픽업 부탁드립니다', status: '확인', created_at: new Date().toISOString(), origin_created_at: '2026-11-08T06:45:00Z', handled_at: '2026-11-11T09:00:00Z' }], settlements: [], settle_contacts: [{ company: '럭스걸', phone: '01077778888' }, { company: '유어피치', phone: '' }],
  shipments: [], admin_hidden_orders: [], admin_separate_orders: [],
};
let nextShipId = 1;
const requests = [];
const norm = v => String(v || '').replace(/\s/g, '').toLowerCase();

const b64url = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const tokenFor = u => b64url({ alg: 'HS256', typ: 'JWT' }) + '.' + b64url({ sub: u.id, email: u.profile.email, exp: Math.floor(Date.now() / 1000) + 3600, role: 'authenticated', aud: 'authenticated' }) + '.sig';
const userObj = u => ({ id: u.id, email: u.profile.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
function whoFrom(headers) {
  const parts = (headers['authorization'] || '').replace('Bearer ', '').split('.');
  if (parts.length !== 3) return null;
  try { const p = JSON.parse(Buffer.from(parts[1], 'base64url').toString()); return Object.values(users).find(u => u.id === p.sub) || null; } catch { return null; }
}
function applyFilters(rows, url) {
  for (const [k, v] of url.searchParams) {
    if (['select', 'order', 'offset', 'limit', 'columns', 'on_conflict'].includes(k)) continue;
    if (v.startsWith('eq.')) rows = rows.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v.startsWith('in.(')) { const list = v.slice(4, -1).split(',').map(x => x.replace(/^"|"$/g, '')); rows = rows.filter(r => list.includes(String(r[k]))); }
  }
  return rows;
}


fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const dialogs = [];
  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.protocol === 'file:') return route.continue();
    const lib = Object.entries(LIB).find(([k]) => req.url().includes(k));
    if (lib) return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(NM, lib[1])) });
    if (!url.hostname.endsWith('supabase.co')) return route.fulfill({ contentType: 'text/javascript', body: '' });

    const method = req.method();
    const headers = req.headers();
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    let body = null; try { body = req.postDataJSON(); } catch { body = null; }
    requests.push({ method, path: url.pathname, search: url.search, body });
    const json = (status, data) => route.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(data) });
    const who = whoFrom(headers);

    if (url.pathname === '/auth/v1/token') {
      const u = users[body.email];
      if (!u || u.pw !== body.password) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
      return json(200, { access_token: tokenFor(u), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: userObj(u) });
    }
    if (url.pathname === '/auth/v1/user') return who ? json(200, userObj(who)) : json(401, { msg: 'no' });
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/rest/v1/profiles') {
      const isAdmin = who && who.profile.role === 'admin';
      let rows = Object.values(users).map(u => u.profile).filter(p => isAdmin || (who && p.id === who.id));
      rows = applyFilters(rows, url);
      if ((headers['accept'] || '').includes('vnd.pgrst.object')) return rows.length ? json(200, rows[0]) : json(406, { code: 'PGRST116', message: 'no rows' });
      return json(200, rows);
    }
    if (url.pathname === '/rest/v1/rpc/get_shipment') {
      const s = tables.shipments.find(x => x.token === body.p_token);
      return json(200, s ? { company: s.company, ship_date: s.ship_date, items: s.items, parcel_count: s.parcel_count, unshipped_count: s.unshipped_count, extra_fee: s.extra_fee } : null);
    }
    if (url.pathname === '/rest/v1/shipments') {
      const isAdmin = who && who.profile.role === 'admin';
      if (!isAdmin) return json(401, { message: 'permission denied' });
      if (method === 'GET') return json(200, applyFilters(tables.shipments, url));
      if (method === 'POST') {
        const list = Array.isArray(body) ? body : [body];
        for (const r of list) {
          const old = tables.shipments.find(x => x.company === r.company && x.ship_date === r.ship_date);
          if (old) Object.assign(old, r); else tables.shipments.push({ id: nextShipId++, sent_at: null, send_status: null, send_error: null, ...r });
        }
        return json(201, list);
      }
      if (method === 'PATCH') { const rows = applyFilters(tables.shipments, url); rows.forEach(r => Object.assign(r, body)); return json(200, rows); }
      if (method === 'DELETE') { const rows = applyFilters(tables.shipments, url); tables.shipments = tables.shipments.filter(r => !rows.includes(r)); return json(200, rows); }
    }
    if (url.pathname === '/rest/v1/orders' && method === 'POST') {
      const list = Array.isArray(body) ? body : [body];
      const out = list.map(r => {
        let no = null, item = 1;
        if (/\(합\)/.test(r.product)) { const m = tables.orders.find(o => o.status === r.status && /\(합\)/.test(o.product) && o.recipient === r.recipient && o.phone === r.phone); if (m) { no = m.order_no; item = tables.orders.filter(o => o.order_no === no).length + 1; } }
        if (no == null) no = Math.max(...tables.orders.map(o => o.order_no || 0)) + 1;
        const sno = tables.orders.find(o => o.order_no === no)?.seller_order_no || Math.max(...tables.orders.map(o => o.seller_order_no || 0)) + 1;
        const row = { ...r, seller_id: who.id, order_no: no, item_no: item, seller_order_no: sno, ship_status: '미출고', created_at: new Date().toISOString() };
        tables.orders.push(row); return row;
      });
      return json(201, out);
    }
    const table = url.pathname.replace('/rest/v1/', '');
    if (['admin_hidden_orders', 'admin_separate_orders'].includes(table) && !(who && who.profile.role === 'admin')) return json(401, { message: 'permission denied' });
    if (tables[table]) {
      if (method === 'GET') return json(200, applyFilters(tables[table], url));
      if (method === 'POST') { const list = Array.isArray(body) ? body : [body]; list.forEach(r => { if (!tables[table].some(x => x.order_id === r.order_id)) tables[table].push(r); }); return json(201, list); }
      if (method === 'PATCH') { const rows = applyFilters(tables[table], url); rows.forEach(r => Object.assign(r, body)); return json(200, rows); }
      if (method === 'DELETE') { const rows = applyFilters(tables[table], url); tables[table] = tables[table].filter(r => !rows.includes(r)); return json(200, rows); }
    }
    return json(404, { message: 'unmocked ' + url.pathname });
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', e => { pageErrors.push(e.message); console.log('PAGE ERROR:', e.message); });
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
  const results = [];
  const check = (name, cond, extra = '') => { const l = `${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -- ' + extra : ''}`; results.push(l); console.log(l); };
  const OUT = process.env.SHOT_DIR || path.join(__dirname, 'out');
  await page.setViewportSize({ width: 1500, height: 1500 });
  await page.goto(PAGE); await page.waitForTimeout(800);
  await page.fill('#login-email', 'seller@x.com'); await page.fill('#login-pw', 'password1');
  await page.click('#btn-login'); await page.waitForTimeout(1500);
  check('셀러 화면', await page.locator('#seller-dashboard').isVisible());
  await page.evaluate(() => { document.getElementById('time-simulator-bar').style.display = 'none'; setSimulatedTime(21 * 60); setHistoryPreset('all'); });
  await page.waitForTimeout(400);
  const listCard = page.locator('#seller-order-list').locator('xpath=ancestor::div[contains(@class,"seller-work")]');
  await listCard.scrollIntoViewIfNeeded();
  await page.evaluate(() => { document.getElementById('seller-order-scroll').scrollLeft = 99999; });
  await listCard.screenshot({ path: path.join(OUT, process.env.SHOT || 'not_shipped.png') });
  if (!process.env.BEFORE) { check('추가 출고 안내문 보임', await page.locator('#extra-ship-note').isVisible()); await page.evaluate(() => { document.getElementById('seller-order-scroll').scrollLeft = 0; }); await listCard.screenshot({ path: path.join(OUT, 'after_top.png'), clip: undefined }); await page.evaluate(() => { document.getElementById('seller-order-scroll').scrollLeft = 99999; }); }
  if (!process.env.BEFORE) {
    const st = id => page.locator(`#seller-order-list tr:has(input[value="${id}"]) td`).nth(12).innerText();
    check('어제 송장 없음 → 미출고', (await st('ORD-A')).includes('미출고') && (await st('ORD-H2')).includes('미출고'));
    check('송장 있음 → 접수완료', (await st('ORD-T')).includes('접수완료'));
    check('오늘 다른 주문 송장 들어옴 → 미출고', (await st('ORD-N')).includes('미출고'));
    check('오늘 15시 이후 접수(내일 출고) → 접수완료 + [다시 접수] 없음', (await st('ORD-E')).includes('접수완료') && await page.locator('#seller-order-list button[data-id="ORD-E"]', { hasText: '다시 접수' }).count() === 0);
    check('접수대기 그대로', (await st('ORD-W')).includes('접수대기'));
    check('미출고 줄에 [다시 접수]', await page.locator('#seller-order-list button[data-id="ORD-A"]', { hasText: '다시 접수' }).count() === 1);
    await page.selectOption('#history-status', '미출고');
    await page.evaluate(() => runHistorySearch());
    await page.waitForTimeout(300);
    const n = await page.locator('#seller-order-list input.seller-chk-item').count();
    check('접수상태 [미출고]로 고르기 → 5건', n === 5, String(n));
    await page.evaluate(() => { document.getElementById('history-status').value = 'all'; runHistorySearch(); });
    await page.waitForTimeout(300);
    check('한 번 다시 접수한 원래 주문 → 재접수됨', (await st('ORD-R0')).includes('재접수됨') && (await st('ORD-R0')).includes('NO. 9'));
    check('원래 주문엔 [다시 접수] 없음', await page.locator('#seller-order-list button[data-id="ORD-R0"]', { hasText: '다시 접수' }).count() === 0);
    check('다시 접수한 주문이 또 미출고 → [다시 접수] 가능', (await st('ORD-R1')).includes('미출고') && await page.locator('#seller-order-list button[data-id="ORD-R1"]', { hasText: '다시 접수' }).count() === 1);
    await page.evaluate(() => { setSimulatedTime(23 * 60); openRedoModal('ORD-R1'); });
    await page.waitForTimeout(300);
    check('창: 원래 주문은 체크 불가, 재접수 주문은 체크됨', await page.locator('.redo-chk[value="ORD-R0"]').isDisabled() && await page.locator('.redo-chk[value="ORD-R1"]').isChecked());
    await page.locator('#redo-modal > div').screenshot({ path: path.join(OUT, 'after_modal.png') });
    await page.click('#btn-redo-submit'); await page.waitForTimeout(800);
    const r2 = tables.orders.filter(o => String(o.id).startsWith('ORD-RE'));
    check('두 번째 다시 접수 1건만', r2.length === 1 && r2[0].bamnat_memo === '[재접수]', JSON.stringify(r2.map(o => o.bamnat_memo)));
    await page.evaluate(() => { document.getElementById('history-status').value = 'all'; runHistorySearch(); document.getElementById('seller-order-scroll').scrollLeft = 99999; });
    await page.waitForTimeout(300);
    check('그 뒤 ORD-R1 → 재접수됨', (await st('ORD-R1')).includes('재접수됨'));
    await listCard.screenshot({ path: path.join(OUT, 'after_redo2.png') });
    check('관리자 DB 상태는 그대로 접수완료', tables.orders.find(o => o.id === 'ORD-A').status === '접수완료');
  }
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  console.log(results.filter(r => r.startsWith('FAIL')).length ? 'SOME FAILED' : 'ALL PASS');
})();
