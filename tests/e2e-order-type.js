// 관리자 [선택수정] 택배 유형 바꾸기 (일반(우체국)택배 ↔ 당일택배) E2E
// SHOT=before 로 실행하면 바꾸기 전 화면만 찍습니다.
// 실제 Supabase 대신 메모리 속 가짜 서버를 씁니다. 사용: cd tests && npm install && node e2e-hidden.js
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const fs = require('fs');

const NM = path.join(__dirname, 'node_modules');
const ROOT = path.join(__dirname, '..');
const PAGE = 'file://' + path.join(ROOT, 'index.html') + '?test';
const SHIP_PAGE = 'file://' + path.join(ROOT, 'ship.html');
const LIB = {
  'cdn.tailwindcss.com': '@tailwindcss/browser/dist/index.global.js',
  'xlsx-js-style': 'xlsx-js-style/dist/xlsx.bundle.js',
  'jszip': 'jszip/dist/jszip.min.js',
  'lucide': 'lucide/dist/umd/lucide.min.js',
  'supabase-js': '@supabase/supabase-js/dist/umd/supabase.js',
};

const ids = { seller: '00000000-0000-0000-0000-00000000000a', admin: '00000000-0000-0000-0000-0000000000ad' };
const users = {
  'seller@x.com': { id: ids.seller, pw: 'password1', profile: { id: ids.seller, email: 'seller@x.com', company: '가나 샵', name: '김', phone: '010-1111-2222', role: 'seller', status: 'approved', created_at: '2026-09-01T00:00:00Z' } },
  'admin@x.com': { id: ids.admin, pw: 'adminpass1', profile: { id: ids.admin, email: 'admin@x.com', company: '밤낮', name: '관리', phone: '', role: 'admin', status: 'approved', created_at: '2026-08-01T00:00:00Z' } },
};
const tables = {
  orders: [
    { id: 'ORD-POST-1', seller_id: ids.seller, seller_company: '메리미', sender_name: '밤낮딜리버리', cs_phone: '010-0000-0000', phone: '010-3776-5952', address: '서울 서대문구 대신동 139-7', detail_address: '206호', status: '접수대기', ship_status: '미출고', recipient: '메리미', product: '', order_type: 'store_post', order_no: 6269, item_no: 1, seller_order_no: 14, created_at: new Date(Date.now() - 600000).toISOString() },
    { id: 'ORD-DAY-2', seller_id: ids.seller, seller_company: '메리미', sender_name: '밤낮딜리버리', cs_phone: '010-0000-0000', phone: '010-3776-5952', address: '서울 서대문구 대신동 139-7', detail_address: '206호', status: '접수대기', ship_status: '미출고', recipient: '메리미 매장', product: '', order_type: 'store_sameday', order_no: 6270, item_no: 1, seller_order_no: 15, created_at: new Date(Date.now() - 500000).toISOString() },
    { id: 'ORD-POST-3', seller_id: ids.seller, seller_company: '메리미', sender_name: '밤낮딜리버리', cs_phone: '010-0000-0000', phone: '010-3776-5952', address: '서울 서대문구 대신동 139-7', detail_address: '206호', status: '접수대기', ship_status: '미출고', recipient: '합배송손님', product: '(합)니트', order_type: 'store_post', order_no: 6271, item_no: 1, seller_order_no: 16, created_at: new Date(Date.now() - 400000).toISOString() },
    { id: 'ORD-POST-4', seller_id: ids.seller, seller_company: '메리미', sender_name: '밤낮딜리버리', cs_phone: '010-0000-0000', phone: '010-3776-5952', address: '서울 서대문구 대신동 139-7', detail_address: '206호', status: '접수대기', ship_status: '미출고', recipient: '합배송손님', product: '(합)바지', order_type: 'store_post', order_no: 6271, item_no: 2, seller_order_no: 16, created_at: new Date(Date.now() - 300000).toISOString() },
    { id: 'ORD-5', seller_id: ids.seller, seller_company: '메리미', sender_name: '밤낮딜리버리', cs_phone: '010-0000-0000', phone: '010-3776-5952', address: '서울 서대문구 대신동 139-7', detail_address: '206호', status: '접수대기', ship_status: '미출고', recipient: '풀필손님', product: '티셔츠', order_type: 'fulfillment', order_no: 6272, item_no: 1, seller_order_no: 17, created_at: new Date(Date.now() - 200000).toISOString() },
    { id: 'ORD-POST-6', seller_id: ids.seller, seller_company: '메리미', sender_name: '밤낮딜리버리', cs_phone: '010-0000-0000', phone: '010-3776-5952', address: '서울 서대문구 대신동 139-7', detail_address: '206호', status: '접수대기', ship_status: '미출고', recipient: '출고된손님', product: '', order_type: 'store_post', ship_status: '출고완료', tracking_no: '123', order_no: 6273, item_no: 1, seller_order_no: 18, created_at: new Date(Date.now() - 100000).toISOString() },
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
  const BEFORE = process.env.SHOT === 'before';
  const OUT = path.join(__dirname, 'out', BEFORE ? 'type-before' : 'type-after');
  fs.mkdirSync(OUT, { recursive: true });
  const type = id => tables.orders.find(x => x.id === id).order_type;

  await page.goto(PAGE); await page.waitForTimeout(800);
  await page.click('#tab-btn-admin');
  await page.fill('#login-email', 'admin@x.com'); await page.fill('#login-pw', 'adminpass1');
  await page.click('#btn-login'); await page.waitForTimeout(1500);
  await page.selectOption('#admin-status-filter', 'ALL'); await page.evaluate(() => runAdminSearch()); await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, '0_list.png') });

  // 1개 선택수정
  await page.check('.admin-chk-item[value="ORD-POST-1"]');
  await page.click('#btn-edit-selected'); await page.waitForTimeout(400);
  await page.locator('#edit-modal > div').screenshot({ path: path.join(OUT, '1_edit_one.png') });
  if (BEFORE) { await page.evaluate(() => closeEditModal()); }
  else {
    check('1개: 택배 유형 칸 보임', await page.isVisible('#eo-type-box'));
    await page.click('[data-eo-type="store_sameday"]'); await page.waitForTimeout(200);
    await page.locator('#edit-modal > div').screenshot({ path: path.join(OUT, '1b_edit_one_selected.png') });
    await page.click('#edit-modal button[type=submit]'); await page.waitForTimeout(600);
    check('1개: 일반 → 당일 저장', type('ORD-POST-1') === 'store_sameday', type('ORD-POST-1'));
    check('목록 배지 매장·당일', (await page.locator('#admin-order-list tr', { hasText: '6269' }).first().textContent()).includes('매장·당일'));
    // 당일 → 일반
    await page.check('.admin-chk-item[value="ORD-DAY-2"]');
    await page.click('#btn-edit-selected'); await page.waitForTimeout(400);
    await page.click('[data-eo-type="store_post"]'); await page.click('#edit-modal button[type=submit]'); await page.waitForTimeout(600);
    check('1개: 당일 → 일반 저장', type('ORD-DAY-2') === 'store_post', type('ORD-DAY-2'));
    // 합배송 1개만 바꾸면 묶음 전체
    await page.check('.admin-chk-item[value="ORD-POST-3"]');
    await page.click('#btn-edit-selected'); await page.waitForTimeout(400);
    await page.click('[data-eo-type="store_sameday"]'); await page.click('#edit-modal button[type=submit]'); await page.waitForTimeout(600);
    check('합배송 1개 바꾸면 묶음 전체 같이', type('ORD-POST-3') === 'store_sameday' && type('ORD-POST-4') === 'store_sameday', type('ORD-POST-3') + '/' + type('ORD-POST-4'));
    // 풀필먼트·출고완료는 칸 안 보임/못 고침
    await page.check('.admin-chk-item[value="ORD-5"]');
    await page.click('#btn-edit-selected'); await page.waitForTimeout(400);
    check('풀필먼트는 택배 유형 칸 없음', !(await page.isVisible('#eo-type-box')));
    await page.evaluate(() => closeEditModal());
    await page.evaluate(() => document.querySelectorAll('.admin-chk-item:checked').forEach(c => c.checked = false));
    await page.check('.admin-chk-item[value="ORD-POST-6"]');
    await page.click('#btn-edit-selected'); await page.waitForTimeout(400);
    check('출고완료는 버튼 잠김', await page.isDisabled('[data-eo-type="store_sameday"]'));
    await page.evaluate(() => closeEditModal());
    await page.evaluate(() => document.querySelectorAll('.admin-chk-item:checked').forEach(c => c.checked = false));
  }

  // 2개 이상 선택수정
  for (const id of ['ORD-POST-1', 'ORD-DAY-2', 'ORD-5']) await page.check(`.admin-chk-item[value="${id}"]`);
  await page.click('#btn-edit-selected'); await page.waitForTimeout(400);
  await page.locator('#combine-modal > div').screenshot({ path: path.join(OUT, '2_edit_many.png') });
  if (!BEFORE) {
    check('여러 개: 택배 유형 칸 보임', await page.isVisible('#combine-type-box'));
    await page.click('#btn-type-post'); await page.waitForTimeout(600);
    check('여러 개: 모두 일반으로 (풀필먼트는 그대로)', type('ORD-POST-1') === 'store_post' && type('ORD-DAY-2') === 'store_post' && type('ORD-5') === 'fulfillment', [type('ORD-POST-1'), type('ORD-DAY-2'), type('ORD-5')].join('/'));
    check('알림에 바뀐 개수', dialogs.some(d => d.includes('1개 상품을 [일반(우체국)택배]로 바꿨습니다')), dialogs.slice(-2).join(' | '));
    await page.screenshot({ path: path.join(OUT, '3_list_after.png') });
  }
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  console.log(results.filter(r => r.startsWith('FAIL')).length ? 'SOME FAILED' : 'ALL PASS');
})();
