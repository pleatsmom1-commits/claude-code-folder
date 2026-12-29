// 접수순서 바꾸기 점검 (가짜 Supabase). 사용: cd tests && node e2e-reorder.js
//  셀러: [↕️ 접수순서 바꾸기] → 접수대기 주문만 보임, ▲▼로 옮기고 저장 → 번호 다시 매겨짐
//  관리자: 업체 고르기 + 저장, 다른 업체 번호는 그대로
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const fs = require('fs');
const G = require('./guide-shots.js');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'out', 'reorder'); fs.mkdirSync(OUT, { recursive: true });
let fail = 0; const ok = (c, m, extra = '') => { console.log((c ? '✅ ' : '❌ ') + m + (c || !extra ? '' : '  -- ' + extra)); if (!c) fail++; };
const ADMIN = '00000000-0000-0000-0000-0000000000ad';
const SELLER = '00000000-0000-0000-0000-00000000000a';
const OTHER = '00000000-0000-0000-0000-0000000000b2';
G.users['admin@x.com'] = { id: ADMIN, pw: 'adminpass1', profile: { id: ADMIN, email: 'admin@x.com', company: '밤낮', name: '관리', phone: '', role: 'admin', status: 'approved', created_at: '2026-08-01T00:00:00Z' } };
const NOW = new Date('2026-12-29T18:00:00+09:00').getTime();
const at = m => new Date(NOW - m * 60000).toISOString();
const O = (no, sno, x) => ({ id: 'ORD-' + no + '-' + (x.item_no || 1), seller_id: SELLER, seller_company: '예시샵', sender_name: '밤낮딜리버리(예시샵)', status: '접수대기', ship_status: '미출고', order_type: 'fulfillment', order_no: no, item_no: 1, seller_order_no: sno, qty: 1, address: '서울 1', bamnat_memo: '', phone: '010-1111-2222', ...x });
G.tables.orders = [
  O(9200, 250, { recipient: '접수완료손님', product: '코트 / 1개', status: '접수완료', created_at: at(300) }),
  O(9226, 262, { recipient: '설이', product: '로엘린 쥬얼 플리츠 원피스 / 아이보리 / S / 1개', created_at: at(80) }),
  O(9227, 263, { recipient: '동생집', product: '슬립 비즈 쥬얼 원피스 가디건 SET / 아이보리 / M / 1개', created_at: at(80) }),
  O(9228, 264, { recipient: '김윤정', product: '(합)로제트 플라워 니트 투피스 / 크림 / 1개', created_at: at(80) }),
  O(9228, 264, { recipient: '김윤정', product: '(합)밀크티 쥬얼 퍼 가디건 / 베이지 / 1개', item_no: 2, created_at: at(80) }),
  O(9229, 265, { recipient: '안의향', product: '로제트 플라워 니트 투피스 / 크림 / 1개', created_at: at(80) }),
  { ...O(9250, 40, { recipient: '다른업체손님', product: '니트 / 1개', created_at: at(60) }), seller_id: OTHER, seller_company: '유리나', sender_name: '밤낮딜리버리(유리나)' },
  O(9272, 266, { recipient: '홍빛나', product: '밀크티 쥬얼 글리터 퍼 가디건 / 베이지 / 1개', bamnat_memo: '[재접수] ', created_at: at(10) }),
  O(9273, 267, { recipient: 'LIJINSONG', product: '플로에르 초커 니트 원피스 / 아이보리 / 1개', bamnat_memo: '[재접수] ', created_at: at(10) }),
  O(9274, 268, { recipient: '나연지', product: '로제트 플라워 오프숄더 니트 스커트 / 크림 / 1개', bamnat_memo: '[재접수] ', created_at: at(10) }),
];
G.tables.address_book = []; G.tables.pickup_requests = [];
const J = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
const nosOf = (rows) => rows.map(o => `${o.recipient}:${o.order_no}/${o.seller_order_no}`).join(' ');

async function login(page, email, pw) {
  await G.go(page, 'file://' + path.join(ROOT, 'index.html'));
  await page.fill('#login-email', email); await page.fill('#login-pw', pw);
  await page.click('#btn-login'); await page.waitForTimeout(1500); await page.addStyleTag({ content: G.HIDE });
}
(async () => {
  const browser = await chromium.launch();
  const calls = [];
  const mk = async (admin) => {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', deviceScaleFactor: 2 });
  await G.setup(ctx);
  await ctx.route('**/rest/v1/rpc/mfa_status', r => r.fulfill({ status: 200, headers: J, body: '{"state":"ok"}' }));
  // 가짜 reorder_pending_orders: supabase/order_reorder.sql 과 같은 규칙
  await ctx.route('**/rest/v1/rpc/reorder_pending_orders', route => {
    const { p_seller, p_order_nos } = route.request().postDataJSON();
    calls.push({ p_seller, p_order_nos });
    const rows = G.tables.orders.filter(o => p_order_nos.includes(o.order_no));
    if (rows.some(o => o.seller_id !== p_seller || o.status !== '접수대기'))
      return route.fulfill({ status: 400, headers: J, body: JSON.stringify({ code: 'P0001', message: '다른 업체 또는 접수완료 주문' }) });
    const slots = [...new Set(rows.map(o => o.order_no))].sort((a, b) => a - b);
    const sslots = slots.map(n => rows.find(o => o.order_no === n).seller_order_no).sort((a, b) => a - b);
    const map = new Map(p_order_nos.map((n, i) => [n, i]));
    rows.forEach(o => { const i = map.get(o.order_no); o._n = slots[i]; o._s = sslots[i]; });
    rows.forEach(o => { o.order_no = o._n; o.seller_order_no = o._s; delete o._n; delete o._s; });
    route.fulfill({ status: 200, headers: J, body: JSON.stringify(rows) });
  });
  await ctx.addInitScript(t => { const D = Date; const off = t - D.now(); globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + off])); } static now() { return D.now() + off; } }; }, NOW);
  if (admin) await ctx.route('**/rest/v1/orders?*', r => r.request().method() === 'GET'
    ? r.fulfill({ status: 200, headers: { ...J, 'content-range': '0-99/' + G.tables.orders.length }, body: JSON.stringify(G.tables.orders.slice().sort((a, b) => b.order_no - a.order_no || a.item_no - b.item_no)) })
    : r.fallback());
  return ctx; };
  const page = await G.newPage(await mk());
  page.removeAllListeners('dialog');
  const dialogs = []; page.on('dialog', d => { dialogs.push(d.message()); d.accept().catch(() => {}); });
  const errs = []; page.on('pageerror', e => errs.push(e.message));

  // ---- 셀러 ----
  await login(page, 'seller@x.com', 'password1');
  ok(await page.isVisible('#btn-seller-reorder'), '셀러 [접수순서 바꾸기] 버튼 보임');
  await page.locator('#btn-seller-reorder').scrollIntoViewIfNeeded();
  await page.locator('#btn-seller-reorder').evaluate(el => el.closest('.seller-work').querySelector('.flex.justify-between')).catch(() => {});
  await page.locator('.seller-work >> nth=-1').screenshot({ path: path.join(OUT, '0_셀러_목록_버튼.png') }).catch(() => {});
  await page.click('#btn-seller-reorder'); await page.waitForTimeout(300);
  const rowsTxt = await page.$$eval('#reorder-list tr', trs => trs.map(t => t.innerText.replace(/\s+/g, ' ')));
  ok(rowsTxt.length === 7, '셀러 창: 접수대기 7묶음만(접수완료·다른 업체 빠짐)', rowsTxt.length);
  ok(/설이/.test(rowsTxt[0]) && /나연지/.test(rowsTxt[6]), '위 = 먼저 접수(작은 번호)');
  ok(/밀크티 쥬얼 퍼/.test(rowsTxt[2]), '합배송 2개 상품이 한 줄');
  ok(await page.isDisabled('#btn-reorder-save'), '안 바꾸면 [저장] 꺼짐');
  await page.screenshot({ path: path.join(OUT, '1_셀러_창_처음.png') });
  // 재접수 3건(맨 아래 3줄)을 맨 위로
  for (let k = 0; k < 3; k++) await page.click(`#reorder-list tr:nth-child(${5 + k}) button[title="맨 위로"]`).catch(() => {});
  // 위 클릭은 매번 다시 그리므로 결과 확인
  let order = await page.$$eval('#reorder-list tr td:nth-child(3)', t => t.map(x => x.innerText.split(' ')[0].trim()));
  console.log('   셀러 새 순서:', order.join(', '));
  await page.click('#reorder-list tr:nth-child(1) button[title="한 칸 아래로"]');
  order = await page.$$eval('#reorder-list tr td:nth-child(3)', t => t.map(x => x.innerText.split(/\s/)[0].trim()));
  console.log('   ▼ 뒤:', order.join(', '));
  ok(!(await page.isDisabled('#btn-reorder-save')), '바꾸면 [저장] 켜짐');
  ok(await page.$eval('#reorder-list', el => /→/.test(el.innerText)), '바뀔 번호(→) 표시');
  await page.screenshot({ path: path.join(OUT, '2_셀러_창_바꾼뒤.png') });
  await page.click('#btn-reorder-save'); await page.waitForTimeout(600);
  const c1 = calls[0];
  ok(c1 && c1.p_seller === SELLER && c1.p_order_nos.length === 7, '셀러 저장 요청(내 업체, 7묶음)', JSON.stringify(c1));
  const exp = order.map(n => G.tables.orders.find(o => o.recipient === n));
  const sorted = exp.every((o, i) => i === 0 || o.order_no > exp[i - 1].order_no);
  ok(sorted, '저장 후 번호가 새 순서대로 커짐', nosOf(exp));
  const other = G.tables.orders.find(o => o.seller_id === OTHER);
  ok(other.order_no === 9250, '다른 업체 번호 그대로');
  const top = await page.$$eval('#seller-order-list tr', trs => trs.slice(0, 3).map(t => t.innerText.replace(/\s+/g, ' ').slice(0, 60)));
  console.log('   셀러 목록 위 3줄:', top);
  await page.screenshot({ path: path.join(OUT, '3_셀러_저장후_목록.png'), clip: { x: 0, y: 0, width: 1400, height: 950 } });

  // 출고 작업 시간에는 막힘
  await page.evaluate(() => { currentSimulatedMinutes = 9 * 60; });
  dialogs.length = 0;
  await page.click('#btn-seller-reorder'); await page.waitForTimeout(200);
  ok(dialogs.some(d => /택배출고 작업 시간/.test(d)), '셀러 07~15시엔 막힘 안내');
  await page.evaluate(() => { currentSimulatedMinutes = null; closeReorderModal(); });

  // ---- 관리자 ----
  const p2 = await G.newPage(await mk(true));
  p2.removeAllListeners('dialog'); p2.on('dialog', d => d.accept().catch(() => {}));
  p2.on('pageerror', e => errs.push(e.message));
  await login(p2, 'admin@x.com', 'adminpass1');
  await p2.waitForTimeout(800);
  await p2.locator('button[onclick="openReorderModal()"]:not(#btn-seller-reorder)').evaluate(el => el.parentElement.parentElement.scrollIntoView());
  await p2.locator('button[onclick="openReorderModal()"]:not(#btn-seller-reorder)').evaluate(el => el.style.outline = '3px solid #f43f5e');
  await p2.screenshot({ path: path.join(OUT, '3b_관리자_버튼.png') });
  await p2.locator('button[onclick="openReorderModal()"]:not(#btn-seller-reorder)').evaluate(el => el.style.outline = '');
  await p2.click("#admin-view button:has-text(\"접수순서 바꾸기\"), button[onclick=\"openReorderModal()\"]:not(#btn-seller-reorder)"); await p2.waitForTimeout(300);
  const opts = await p2.$$eval('#reorder-seller option', os => os.map(o => o.textContent));
  ok(opts.length === 1 && /예시샵/.test(opts[0]), '관리자 업체 목록: 접수대기 2건 이상 업체만', opts.join('|'));
  ok(await p2.$$eval('#reorder-list tr', t => t.length) === 7, '관리자 창 7묶음');
  await p2.click('#reorder-list tr:nth-child(7) button[title="맨 위로"]');
  await p2.screenshot({ path: path.join(OUT, '4_관리자_창.png') });
  await p2.click('#btn-reorder-save'); await p2.waitForTimeout(600);
  ok(calls.length === 2 && calls[1].p_seller === SELLER, '관리자 저장 요청');
  await p2.screenshot({ path: path.join(OUT, '5_관리자_저장후.png') });
  ok(errs.length === 0, '화면 오류 없음', errs.join(' | '));
  await browser.close();
  console.log(fail ? `\n❌ ${fail}개 실패` : '\n✅ 모두 통과');
  process.exit(fail ? 1 : 0);
})();
