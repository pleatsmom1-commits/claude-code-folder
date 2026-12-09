// 재고 출고 · 주문할 상품 (picking.html + 관리자 [재고 출고] 탭) E2E
// 실제 Supabase 대신 메모리 속 가짜 서버를 씁니다. 사용: cd tests && npm install && node e2e-picking.js
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx-js-style');

const NM = path.join(__dirname, 'node_modules');
const ROOT = path.join(__dirname, '..');
const INDEX = 'file://' + path.join(ROOT, 'index.html') + '?test';
const PAGE = 'file://' + path.join(ROOT, 'picking.html');
const LIB = {
  'cdn.tailwindcss.com': '@tailwindcss/browser/dist/index.global.js',
  'xlsx-js-style': 'xlsx-js-style/dist/xlsx.bundle.js',
  'jszip': 'jszip/dist/jszip.min.js',
  'lucide': 'lucide/dist/umd/lucide.min.js',
  'supabase-js': '@supabase/supabase-js/dist/umd/supabase.js',
};

const ids = { seller: '00000000-0000-0000-0000-00000000000a', admin: '00000000-0000-0000-0000-0000000000ad' };
const users = {
  'seller@x.com': { id: ids.seller, pw: 'password1', profile: { id: ids.seller, email: 'seller@x.com', company: '가나 샵', name: '김', phone: '', role: 'seller', status: 'approved', created_at: '2026-09-01T00:00:00Z' } },
  'admin@x.com': { id: ids.admin, pw: 'adminpass1', profile: { id: ids.admin, email: 'admin@x.com', company: '밤낮', name: '관리', phone: '', role: 'admin', status: 'approved', created_at: '2026-08-01T00:00:00Z' } },
};
const norm = v => String(v || '').replace(/\s/g, '').toLowerCase();
const now = () => new Date().toISOString();
const ago = h => new Date(Date.now() - h * 3600000).toISOString();
const P = (id, code, company, wc, wp, color, size, mall) => ({ id, code, company, wholesale_company: wc, wholesale_product: wp, color, size, mall_names: mall ? [{ platform: '스마트스토어', name: mall }] : [], deleted_at: null });
const O = (id, no, company, product, qty, created, extra = {}) => ({ id, order_no: no, item_no: 1, seller_company: company, recipient: '받는' + no, product, qty, created_at: created, order_type: 'fulfillment', ship_status: '미출고', status: '접수대기', wholesale_company: '', wholesale_product: '', ...extra });
const tables = {
  products: [
    P(1, 'P000001', '가나샵', '도매A', '꽃니트', '검정', 'F', '플라워 니트'),
    P(2, 'P000002', '가나샵', '도매A', '꽃니트', '아이보리', 'F', '플라워 니트'),
    P(3, 'P000003', '가나샵', '도매B', '청바지', '', 'S', ''),
    P(4, 'P000004', '다라상회', '도매C', '목걸이', '', '', '목걸이'),
  ],
  inventory: [
    { product_id: 1, company: '가나샵', qty_a: 1, qty_b: 2, qty_defect: 0, location: 'G-1' },
    { product_id: 2, company: '가나샵', qty_a: 5, qty_b: 0, qty_defect: 3, location: 'A-1' },
    { product_id: 3, company: '가나샵', qty_a: 0, qty_b: 0, qty_defect: 0, location: '' },
    { product_id: 4, company: '다라상회', qty_a: 3, qty_b: 0, qty_defect: 0, location: 'B-2' },
  ],
  product_aliases: [], order_stock_picks: [], inventory_moves: [],
  orders: [
    O('o1', 1, '가나 샵', '플라워 니트 검정', 1, ago(5)),
    O('o2', 2, '가나샵', '플라워 니트 검정 F', 1, ago(4)),
    O('o3', 3, '가나샵', '플라워 니트 아이보리', 2, ago(3.5)),
    O('o4', 4, '가나샵', '와이드 데님', 1, ago(3), { wholesale_company: '도매B', wholesale_product: '청바지' }),
    O('o5', 5, '가나샵', '모르는상품', 1, ago(2.5)),
    O('o6', 6, '가나샵', '플라워 니트', 1, ago(2)),
    O('o7', 7, '가나샵', '플라워 니트 아이보리', 1, ago(1.5), { order_type: 'store_post' }),
    O('o8', 8, '가나샵', '플라워 니트 아이보리', 1, ago(24 * 5)),
    O('k1', 11, '가나샵', '(킵)플라워 니트 검정', 1, ago(1)),          // 재고 1개를 o1 이 먼저 씀 → 재고 없음
    O('k2', 12, '가나샵', '(킵)없는상품', 1, ago(1)),                  // 재고 못 찾음
    O('k3', 13, '다라상회', '(킵)딴이름 체인', 1, ago(1)),             // 재고 이름이 아예 다름 → 검색해서 연결
    O('k4', 14, '가나샵', '(킵)와이드 데님 S', 1, ago(1), { wholesale_company: '도매B', wholesale_product: '청바지' }),   // 재고표에 있지만 상품화재고 0
  ],
  couriers: [], address_book: [], pickup_requests: [], settlements: [], settle_contacts: [], stock_items: [],
};
let aliasId = 1;
const requests = [];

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
    if (k === 'or') {   // or=(product.like.*킵*,wholesale_company.like.*킵건*)
      const conds = decodeURIComponent(v).slice(1, -1).split(',').map(c => { const [col, op, ...rest] = c.split('.'); return { col, op, pat: rest.join('.') }; });
      rows = rows.filter(r => conds.some(c => c.op === 'like' && new RegExp('^' + c.pat.split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(String(r[c.col] ?? ''))));
      continue;
    }
    if (v.startsWith('eq.')) rows = rows.filter(r => String(r[k]) === decodeURIComponent(v.slice(3)));
    else if (v === 'is.null') rows = rows.filter(r => r[k] == null);
    else if (v.startsWith('gte.')) rows = rows.filter(r => String(r[k]) >= v.slice(4));
    else if (v.startsWith('lt.')) rows = rows.filter(r => String(r[k]) < v.slice(3));
    else if (v.startsWith('in.(')) { const list = v.slice(4, -1).split(',').map(x => x.replace(/^"|"$/g, '')); rows = rows.filter(r => list.includes(String(r[k]))); }
  }
  return rows;
}
const invOf = id => tables.inventory.find(r => r.product_id === id);

fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const dialogs = [];

  await context.route('**/*', async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.protocol === 'file:' || url.protocol === 'about:') return route.continue();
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
    const isAdmin = who && who.profile.role === 'admin';
    const wantsObject = (headers['accept'] || '').includes('vnd.pgrst.object');

    if (url.pathname === '/auth/v1/token') {
      const u = users[body.email];
      if (!u || u.pw !== body.password) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' });
      return json(200, { access_token: tokenFor(u), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r', user: userObj(u) });
    }
    if (url.pathname === '/auth/v1/user') return who ? json(200, userObj(who)) : json(401, { msg: 'no' });
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/rest/v1/profiles') {
      const rows = applyFilters(Object.values(users).map(u => u.profile).filter(p => isAdmin || (who && p.id === who.id)), url);
      if (wantsObject) return rows.length ? json(200, rows[0]) : json(406, { code: 'PGRST116', message: 'no rows' });
      return json(200, rows);
    }
    if (url.pathname === '/rest/v1/rpc/inventory_pick') {
      if (!isAdmin) return json(403, { code: '42501', message: 'no' });
      // inventory_orders.sql 흉내: 모자라면 전부 취소
      const todo = body.p_items.filter(it => !tables.order_stock_picks.some(p => p.order_id === it.order_id));
      for (const it of todo) if (invOf(it.product_id).qty_a < todo.filter(t => t.product_id === it.product_id).reduce((s, t) => s + t.qty, 0)) return json(400, { code: '23514', message: '재고가 모자랍니다.' });
      todo.forEach(it => {
        invOf(it.product_id).qty_a -= it.qty;
        tables.order_stock_picks.push({ order_id: it.order_id, product_id: it.product_id, qty: it.qty, company: '', picked_at: now() });
        tables.inventory_moves.push({ kind: '출고', product_id: it.product_id, d_a: -it.qty, reason: '주문 ' + it.note });
      });
      return json(200, todo.length);
    }
    if (url.pathname === '/rest/v1/rpc/inventory_unpick') {
      const i = tables.order_stock_picks.findIndex(p => p.order_id === body.p_order_id);
      if (i < 0) return json(200, false);
      const [pk] = tables.order_stock_picks.splice(i, 1);
      invOf(pk.product_id).qty_a += pk.qty;
      return json(200, true);
    }
    const table = url.pathname.replace('/rest/v1/', '');
    if (tables[table]) {
      if (!isAdmin && ['product_aliases', 'orders'].includes(table)) return json(403, { code: '42501', message: 'no' });
      if (method === 'GET') return json(200, applyFilters(tables[table], url));
      if (table === 'product_aliases' && method === 'POST') {
        if (tables.product_aliases.some(a => norm(a.company) === norm(body.company) && norm(a.alias) === norm(body.alias))) return json(409, { code: '23505', message: 'dup' });
        const r = { id: aliasId++, ...body }; tables.product_aliases.push(r);
        return json(201, wantsObject ? r : [r]);
      }
      if (table === 'orders' && method === 'PATCH') { const hit = applyFilters(tables.orders, url); hit.forEach(r => Object.assign(r, body)); return json(200, hit); }
      if (table === 'product_aliases' && method === 'PATCH') {
        const hit = applyFilters(tables.product_aliases, url); hit.forEach(r => Object.assign(r, body));
        return json(200, wantsObject ? hit[0] : hit);
      }
      return json(403, { code: '42501', message: 'permission denied' });
    }
    return json(404, { message: 'unmocked ' + url.pathname });
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', e => { pageErrors.push(e.message); console.log('PAGE ERROR:', e.message); });
  page.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
  const lastDialog = () => dialogs[dialogs.length - 1] || '';
  const results = [];
  const check = (name, cond, extra = '') => { const l = `${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  -- ' + extra : ''}`; results.push(l); console.log(l); };
  const flat = async sel => (await page.innerText(sel)).replace(/\s+/g, ' ');

  // ---------- 관리자 탭 ----------
  await page.goto(INDEX); await page.waitForTimeout(800);
  await page.click('#tab-btn-admin');
  await page.fill('#login-email', 'admin@x.com'); await page.fill('#login-pw', 'adminpass1');
  await page.click('#btn-login'); await page.waitForTimeout(1500);
  check('admin dashboard', await page.isVisible('#admin-dashboard'));
  // 메뉴 묶음
  const vis = sel => page.isVisible(sel);
  check('4 groups shown, 주문/송장관리 active with its 3 tabs only', (await vis('#admin-group-order')) && (await vis('#admin-group-stock')) && (await vis('#admin-group-settle')) && (await vis('#admin-group-sellers'))
    && (await vis('#admin-tab-orders')) && (await vis('#admin-tab-pickup')) && (await vis('#admin-tab-ship')) && !(await vis('#admin-tab-stock')) && !(await vis('#admin-tab-settle')));
  await page.screenshot({ path: path.join(__dirname, 'out', 'shot-tabs-order.png'), clip: { x: 0, y: 0, width: 1400, height: 420 } });
  await page.click('#admin-group-settle'); await page.waitForTimeout(500);
  check('single-tab group (정산) hides sub-tab row, shows panel', !(await vis('#admin-subtabs')) && (await vis('#admin-settle-panel')));
  await page.click('#admin-group-sellers'); await page.waitForTimeout(500);
  check('거래처 group opens 셀러 관리', await vis('#admin-sellers-panel'));
  await page.click('#admin-group-stock'); await page.waitForTimeout(300);
  check('재고 group: 재고관리 first, 4 tabs', (await vis('#admin-stock-panel')) && (await vis('#admin-tab-products')) && (await vis('#admin-tab-inventory')) && (await vis('#admin-tab-picking')) && !(await vis('#admin-tab-orders')));
  await page.click('#admin-tab-picking'); await page.waitForTimeout(2000);
  const frame = page.frame({ url: /picking\.html\?embed=1/ });
  check('재고 출고 tab loads picking.html', !!frame && (await frame.textContent('#pick-list')).includes('P000002'));
  await page.screenshot({ path: path.join(__dirname, 'out', 'shot-admin-tabs.png') });

  // ---------- 계산 (2026-12-05 한 표: 출고 가능 / 재고 못 찾음 / 재고 없음) ----------
  await page.goto(PAGE); await page.waitForTimeout(1500);
  const rowOf = no => page.locator('#pick-list tr').filter({ hasText: new RegExp(`(^|\\s)${no}-1 받는${no}$`) });
  const rowText = async no => (await rowOf(no).innerText()).replace(/\s+/g, ' ');
  const filters = await flat('#filters');
  check('chips: 전체 7 · 출고 가능 2 · 재고 못 찾음 3 · 재고 없음 2', /전체 7/.test(filters) && /출고 가능 2/.test(filters) && /재고 못 찾음 3/.test(filters) && /재고 없음 2/.test(filters), filters);
  check('o1 (no 킵, stock) 출고 가능 + (킵) 붙는다는 안내', /출고 가능.*\(킵\) 없이 접수/.test(await rowText(1)), await rowText(1));
  check('o3 출고 가능 x2', /출고 가능.*A-1.*2/.test(await rowText(3)));
  check('k1 재고 없음 (먼저 들어온 주문이 씀)', /재고 없음.*먼저 들어온 주문이 씀/.test(await rowText(11)), await rowText(11));
  check('k2 재고 못 찾음', /재고 못 찾음/.test(await rowText(12)));
  check('o6 (no 킵, 후보 2개 재고 있음) 재고 못 찾음', /재고 못 찾음.*비슷한 재고 2개/.test(await rowText(6)), await rowText(6));
  check('non-킵 orders without stock (o2,o4,o5) not in table', !(await flat('#pick-list')).match(/받는2 |받는4 |받는5 /));
  check('only 출고 가능 rows have checkbox', (await page.locator('.pick-check').count()) === 2);
  let buy = (await page.locator('#buy-list').textContent()).replace(/\s+/g, ' ');
  check('buy list still has 청바지·못 찾은 상품', buy.includes('청바지') && buy.includes('모르는상품') && buy.includes('재고에서 못 찾음'), buy);
  await page.click('#filters button:has-text("재고 없음")'); await page.waitForTimeout(200);
  check('filter chip shows only 재고 없음', (await page.locator('#pick-list tr').count()) === 2);
  await page.click('#filters button:has-text("전체")'); await page.waitForTimeout(200);

  // ---------- 재고 검색 · 연결 ----------
  await page.fill('#search-q', '도매C'); await page.waitForTimeout(200);
  check('free search finds 목걸이 by 도매처 (no link button)', (await flat('#search-result')).includes('P000004') && !(await page.locator('#search-result button').count()));
  await rowOf(13).locator('button').click(); await page.waitForTimeout(300);
  check('link target shown, search prefilled with order name', (await flat('#search-target')).includes('딴이름 체인') && (await page.inputValue('#search-q')).includes('딴이름'));
  check('different name -> nothing found', (await flat('#search-result')).includes('찾는 상품이 없습니다'));
  await page.fill('#search-q', '꽃니트'); await page.waitForTimeout(200);
  check('target company only (가나샵 꽃니트 hidden for 다라상회)', !(await flat('#search-result')).includes('P000001'));
  await page.fill('#search-q', '목걸이'); await page.waitForTimeout(200);
  await page.click('#search-result button'); await page.waitForTimeout(800);
  check('alias saved (company 다라상회, alias without (킵))', tables.product_aliases.some(a => a.company === '다라상회' && a.alias === '딴이름 체인' && a.product_id === 4), JSON.stringify(tables.product_aliases));
  check('k3 now 출고 가능 with 이름 다름 표시', /출고 가능.*P000004.*이름 다름 · 직접 연결/.test(await rowText(13)), await rowText(13));
  await rowOf(6).locator('button').click(); await page.waitForTimeout(300);
  await page.fill('#search-q', '아이보리'); await page.waitForTimeout(200);
  await page.click('#search-result button'); await page.waitForTimeout(800);
  check('o6 linked -> (킵) added to order name', tables.orders.find(o => o.id === 'o6').product === '(킵)플라워 니트', tables.orders.find(o => o.id === 'o6').product);
  check('o6 now 출고 가능', /출고 가능/.test(await rowText(6)));
  check('search cleared after link', !(await page.isVisible('#search-result')) && !(await page.isVisible('#search-target')));
  await page.screenshot({ path: path.join(__dirname, 'out', 'shot-picking.png'), fullPage: true });

  // ---------- 인쇄 · 엑셀 · 복사 ----------
  await page.click('#buy-box summary');
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.click('button[onclick="printList(\'buy\')"]')]);
  await popup.waitForLoadState().catch(() => {});
  check('print window has buy table', (await popup.textContent('body')).includes('청바지'));
  await popup.close();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button[onclick="excelList(\'pick\')"]')]);
  const xPath = path.join(__dirname, 'out', 'pick.xlsx'); await dl.saveAs(xPath);
  const xrows = XLSX.utils.sheet_to_json(XLSX.readFile(xPath).Sheets['재고출고가능 리스트'], { header: 1 });
  check('pick excel = checked rows (4)', xrows.length === 5 && xrows[0][0] === '위치', JSON.stringify(xrows));
  await page.click('button[onclick="copyList(\'buy\')"]'); await page.waitForTimeout(300);
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  check('buy text copy grouped by 도매처', clip.includes('■ 도매B') && clip.includes('청바지'), clip);

  // ---------- 출고확정: 체크한 줄만 빠짐 ----------
  await rowOf(1).locator('.pick-check').uncheck();
  check('button shows 3건', (await page.textContent('#pick-btn')).includes('3건'));
  const before = { a2: invOf(2).qty_a, a1: invOf(1).qty_a, a4: invOf(4).qty_a };
  await page.click('#pick-btn'); await page.waitForTimeout(1200);
  check('picked o3, o6, k3 only', tables.order_stock_picks.map(p => p.order_id).sort().join() === 'k3,o3,o6', JSON.stringify(tables.order_stock_picks));
  check('stock deducted only for checked (아이보리 -3, 목걸이 -1, 검정 그대로)', invOf(2).qty_a === before.a2 - 3 && invOf(4).qty_a === before.a4 - 1 && invOf(1).qty_a === before.a1);
  check('unchecked o1 stays, name unchanged', /출고 가능/.test(await rowText(1)) && tables.orders.find(o => o.id === 'o1').product === '플라워 니트 검정');
  check('picked section lists 3', (await page.textContent('#picked-count')).includes('3건'));
  await page.click('#picked-box summary');
  await page.locator('#picked-list tr', { hasText: '받는3' }).locator('button').click(); await page.waitForTimeout(1200);
  check('unpick o3 -> stock back', invOf(2).qty_a === before.a2 - 1 && !tables.order_stock_picks.some(p => p.order_id === 'o3'));

  // ---------- 관리자 엑셀 '킵출고리스트'에 재고 상품 · 이름 다름 표시 ----------
  await page.goto(INDEX); await page.waitForTimeout(1500);
  await page.evaluate(() => { adminQuery.status = 'ALL'; adminFrom = ''; adminTo = ''; });
  const dlP = page.waitForEvent('download', { timeout: 15000 }); page.evaluate(() => downloadMasterExcel()).catch(e => console.log('EVAL', e.message));
  const mdl = await dlP.catch(e => { console.log('DIALOGS', dialogs.slice(-3)); throw e; });
  const mPath = path.join(__dirname, 'out', 'master.xlsx'); await mdl.saveAs(mPath);
  const kws = XLSX.readFile(mPath, { cellStyles: true }).Sheets['킵출고리스트'];
  const krows = kws ? XLSX.utils.sheet_to_json(kws, { header: 1, defval: '' }) : [];
  const kh = krows[0] || [];
  const kr = name => krows.find(r => r.includes(name)) || [];
  check('킵출고리스트 has 재고 columns', kh.includes('확인') && kh.includes('재고 상품코드') && kh.includes('재고 위치'), JSON.stringify(kh));
  check('k3: 재고 P000004 + 이름 다름 표시', kr('(킵)딴이름 체인').includes('P000004') && kr('(킵)딴이름 체인').some(v => String(v).includes('이름 다름')), JSON.stringify(kr('(킵)딴이름 체인')));
  check('k2: 재고 못 찾음', kr('(킵)없는상품').some(v => String(v).includes('재고 못 찾음')));
  // 재고표에서 찾았지만 현재 상품화재고 0 → 확인 칸 '재고없음' + 줄 전체 빨간색 (2026-12-09)
  const kRowIdx = krows.findIndex(r => r.includes('(킵)와이드 데님 S'));
  const kz = krows[kRowIdx] || [];
  check('k4: 재고 0 → 확인 칸 재고없음', kz[kh.indexOf('확인')] === '재고없음' && kz[kh.indexOf('현재 상품화재고')] === 0, JSON.stringify(kz));
  const redCell = kws[XLSX.utils.encode_cell({ r: kRowIdx, c: 0 })];
  const redStyle = JSON.stringify(redCell && redCell.s || {});
  check('k4: 줄 빨간색', /FFC7CE/i.test(redStyle), redStyle);
  const okCell = kws[XLSX.utils.encode_cell({ r: krows.findIndex(r => r.includes('(킵)딴이름 체인')), c: 0 })];
  check('k3: 재고 있는 줄은 빨간색 아님', !/FFC7CE/i.test(JSON.stringify(okCell && okCell.s || {})));
  check('k1: 재고 상품 P000001 (이름 같음 → 확인 칸 비움)', kr('(킵)플라워 니트 검정').includes('P000001') && kr('(킵)플라워 니트 검정')[kh.indexOf('확인')] === '');

  // ---------- 셀러는 못 씀 ----------
  await page.goto(INDEX); await page.waitForTimeout(800);
  await page.evaluate(() => logout()); await page.waitForTimeout(800);
  await page.click('#tab-btn-seller');
  await page.fill('#login-email', 'seller@x.com'); await page.fill('#login-pw', 'password1');
  await page.click('#btn-login'); await page.waitForTimeout(1500);
  check('seller dashboard still works', await page.isVisible('#seller-dashboard'));
  await page.goto(PAGE); await page.waitForTimeout(1200);
  check('seller blocked from picking page', (await page.textContent('#state')).includes('관리자만'));

  check('no page script errors', pageErrors.length === 0, pageErrors.join(' | '));
  const fails = results.filter(r => r.startsWith('FAIL'));
  console.log(`\nRESULT: ${results.length - fails.length}/${results.length} passed`);
  await browser.close();
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
