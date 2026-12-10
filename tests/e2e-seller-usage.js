// 관리자 [거래처] > [이용 내역] 창. 사용: cd tests && node e2e-seller-usage.js  (OUT=before PAGE_FILE=index-before.html 이면 전 화면만)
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

const ids = { seller: '00000000-0000-0000-0000-00000000000a', admin: '00000000-0000-0000-0000-0000000000ad' };
const users = {
  'seller@x.com': { id: ids.seller, pw: 'password1', profile: { id: ids.seller, email: 'seller@x.com', company: '가나 샵', name: '김', phone: '010-1111-2222', role: 'seller', status: 'approved', created_at: '2026-09-01T00:00:00Z' } },
  'admin@x.com': { id: ids.admin, pw: 'adminpass1', profile: { id: ids.admin, email: 'admin@x.com', company: '밤낮', name: '관리', phone: '', role: 'admin', status: 'approved', created_at: '2026-08-01T00:00:00Z' } },
};
const tables = {
  orders: [{ id: 'ORD-1', seller_id: ids.seller, seller_company: '가나 샵', sender_name: '밤낮딜리버리(가나 샵)', recipient: '홍길동', phone: '010-2222-3333', address: '서울', product: '티셔츠', status: '접수대기', ship_status: '미출고', order_type: 'fulfillment', order_no: 1, item_no: 1, seller_order_no: 1, created_at: new Date().toISOString() },
    { id: 'ORD-2', seller_id: ids.seller, seller_company: '가나 샵', sender_name: '밤낮딜리버리(가나 샵)', recipient: '테스트고객', phone: '010-4444-5555', address: '부산', product: '테스트상품', status: '접수대기', ship_status: '미출고', order_type: 'fulfillment', order_no: 2, item_no: 1, seller_order_no: 2, created_at: '2026-11-11T03:42:00Z', origin_created_at: '2026-11-08T06:45:00Z' }],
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
    else if (v.startsWith('ilike.')) rows = rows.filter(r => String(r[k]).toLowerCase() === decodeURIComponent(v.slice(6)).toLowerCase());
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
    if (url.pathname === '/rest/v1/rpc/get_my_settlements') {
      if (!(who && who.profile.role === 'admin')) return json(200, []);
      return json(200, tables.settlements.filter(s => norm(s.company) === norm(body.p_company) && s.settle_date >= body.p_from && s.settle_date <= body.p_to));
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
  page.on('dialog', async d => { await d.accept(); });
  const results = [];
  const check = (name, cond, extra = '') => { const l = `${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -- ' + extra : ''}`; results.push(l); console.log(l); };

  const ago = d => new Date(Date.now() - d * 86400000).toISOString();
  tables.orders = [];
  const types = ['fulfillment', 'fulfillment', 'store_post', 'store_sameday', 'keep'];
  for (let n = 1; n <= 40; n++) {
    const t = types[n % types.length]; const d = (n * 3) % 70;
    tables.orders.push({ id: 'ORD-' + n, seller_id: ids.seller, seller_company: '가나 샵', recipient: '고객' + n, product: ['반바지 / M / 1개', '스커트 / L / 1개', '티셔츠 / FREE / 2개'][n % 3], qty: 1, status: d > 2 ? '접수완료' : '접수대기', ship_status: d > 3 && t !== 'keep' ? '출고완료' : '미출고', shipped_at: d > 3 && t !== 'keep' ? ago(d - 1) : null, order_type: t, order_no: n, item_no: 1, created_at: ago(d) });
  }
  tables.orders.push({ id: 'ORD-X', seller_id: 'other', seller_company: '다른업체', product: '다른', order_type: 'fulfillment', status: '접수대기', created_at: ago(0) });
  tables.pickup_requests = [
    { id: 'p1', seller_id: ids.seller, seller_company: '가나 샵', store_name: '엑시토', store_location: '벨포스트 3층 12호', prepay: true, prepay_misong: false, status: '완료', created_at: ago(5) },
    { id: 'p2', seller_id: ids.seller, seller_company: '가나 샵', store_name: '마마', store_location: '디오트 2층', prepay: false, prepay_misong: false, status: '접수', created_at: ago(40) },
  ];
  tables.settlements = [
    { company: '가나샵', settle_date: ago(6).slice(0, 10), total: 152000, result: '청구', token: 'tok1' },
    { company: '가나 샵', settle_date: ago(36).slice(0, 10), total: 98000, result: '영수', token: 'tok2' },
    { company: '가나샵주식회사', settle_date: ago(20).slice(0, 10), total: 50000, result: '영수', token: 'tok3' },
    { company: '럭스걸', settle_date: ago(6).slice(0, 10), total: 1, result: '청구', token: 'tokx' },
  ];
  tables.company_aliases = [{ alias: '가나샵주식회사', main: '가나 샵' }];
  tables.inventory_moves = [
    { company: '가나 샵', code: 'A1', kind: '입고', d_a: 20, d_b: 0, d_defect: 0, at: ago(30) },
    { company: '가나 샵', code: 'A2', kind: '입고', d_a: 10, d_b: 0, d_defect: 0, at: ago(30) },
    { company: '가나 샵', code: 'A1', kind: '출고', d_a: -3, d_b: 0, d_defect: 0, at: ago(4) },
  ];
  const OUT = process.env.OUT || 'after';
  await page.goto(PAGE); await page.waitForTimeout(800);
  await page.click('#tab-btn-admin');
  await page.fill('#login-email', 'admin@x.com'); await page.fill('#login-pw', 'adminpass1');
  await page.click('#btn-login'); await page.waitForTimeout(1500);
  await page.evaluate(() => switchAdminTab('sellers')); await page.waitForTimeout(500);
  await page.locator('#seller-admin-list').locator('xpath=ancestor::table').screenshot({ path: path.join(__dirname, 'out', `usage-${OUT}-table.png`) });
  if (OUT === 'after') {
    check('[이용 내역] 버튼 있음', await page.locator('#seller-admin-list button:has-text("이용 내역")').count() === 1);
    await page.click('#seller-admin-list button:has-text("이용 내역")'); await page.waitForTimeout(1200);
    const t = (await page.textContent('#seller-usage-modal')).replace(/\s+/g, ' ');
    check('제목에 상호', t.includes('가나 샵 이용 내역'), t.slice(0, 80));
    check('주문 40건(다른 업체 빼고)', t.includes('40건'), '');
    check('픽업요청 2번', t.includes('2번'));
    check('정산서 3장(상호통일 이름 포함, 다른 업체 제외)', t.includes('3장') && t.includes('300,000원'), t.match(/정산서 \S+ 합계 \S+/)?.[0]);
    check('월별 표 있음', t.includes('월별 이용') && t.includes('재고 입고'));
    check('최근 내역에 재고 입고 묶음', t.includes('재고 · 입고') && t.includes('2개 상품 · +30개'));
    check('정산서 보기 링크', await page.locator('#seller-usage-modal a:has-text("보기")').count() === 3);
    await page.screenshot({ path: path.join(__dirname, 'out', `usage-after-modal.png`) });
    await page.locator('#seller-usage-modal > div').screenshot({ path: path.join(__dirname, 'out', `usage-after-modal-full.png`) }).catch(() => {});
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('#seller-usage-excel')]);
    let sheets = [];
    if (dl) { const XLSX = require(path.join(NM, 'xlsx-js-style')); const wb = XLSX.readFile(await dl.path()); sheets = wb.SheetNames; }
    check('엑셀 받기(요약·월별·전체 내역)', sheets.join(',') === '요약,월별,전체 내역', sheets.join(','));
    await page.click('#seller-usage-modal button[title="닫기"]'); await page.waitForTimeout(200);
    check('닫기', await page.locator('#seller-usage-modal').isHidden());
    // 셀러 로그인 시 버튼·창 없음
    await page.evaluate(() => { currentRole = 'seller'; openSellerUsage('x'); });
    check('셀러는 못 엶', await page.locator('#seller-usage-modal').isHidden());
    // 휴대폰 화면
    await page.evaluate(() => { currentRole = 'admin'; });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(id => openSellerUsage(id), ids.seller); await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(__dirname, 'out', `usage-after-mobile.png`) });
  }
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  console.log(results.filter(r => r.startsWith('FAIL')).length ? 'SOME FAILED' : 'ALL PASS');
})();
