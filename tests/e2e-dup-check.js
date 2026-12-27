// 중복 접수 확인 점검 (가짜 Supabase). 사용: cd tests && node e2e-dup-check.js [사이트폴더] [그림접두어]
//  셀러: 엑셀·단건 접수 때 이미 접수된 같은 주문 알림창 + [중복 빼고 접수]
//  관리자: [🔍 중복 접수 확인] 창(접수대기 중 / 전체) + 목록 '중복?' 표시 + 체크한 주문 삭제
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const fs = require('fs');
const XLSX = require('./node_modules/xlsx-js-style');
const G = require('./guide-shots.js');
const ROOT = process.argv[2] || path.join(__dirname, '..');
const PRE = process.argv[3] || 'after';
const OUT = path.join(__dirname, 'out', 'dup-check'); fs.mkdirSync(OUT, { recursive: true });
let fail = 0; const ok = (c, m, extra = '') => { console.log((c ? '✅ ' : '❌ ') + m + (c || !extra ? '' : '  -- ' + extra)); if (!c) fail++; };
const ADMIN = '00000000-0000-0000-0000-0000000000ad';
const SELLER = '00000000-0000-0000-0000-00000000000a';
G.users['admin@x.com'] = { id: ADMIN, pw: 'adminpass1', profile: { id: ADMIN, email: 'admin@x.com', company: '밤낮', name: '관리', phone: '', role: 'admin', status: 'approved', created_at: '2026-08-01T00:00:00Z' } };
const NOW = new Date('2026-12-27T21:00:00+09:00').getTime();
const at = h => new Date(NOW - h * 3600000).toISOString();
const O = (n, x) => ({ id: 'ORD-D' + n, seller_id: SELLER, seller_company: '예시샵', sender_name: '밤낮딜리버리(예시샵)', cs_phone: '010-1234-5678', status: '접수대기', ship_status: '미출고', order_type: 'fulfillment', order_no: 8400 + n, item_no: 1, seller_order_no: 210 + n, qty: 1, address: '서울 강남구 1', wholesale_company: '누넬', wholesale_product: '엘사 퍼 OPS', bamnat_memo: '', ...x });
G.tables.orders = [
  O(1, { recipient: '황민경', phone: '010-5849-0695', product: '크림 드 프린세스 쥬얼 퍼 플레어 코트 / 아이보리 / FREE / 1개', status: '접수완료', accepted_at: at(28), created_at: at(30) }),
  O(2, { recipient: '강선애', phone: '010-8680-8556', product: '헤이즐 블러쉬 레이스 오프숄더 니트 롱원피스 / 브라운 / FREE / 1개', created_at: at(30) }),
  O(3, { recipient: '여주연', phone: '010-2709-5871', product: '로제트 플라워 오프숄더 니트 스커트 투피스 / 크림 / FREE / 1개', created_at: at(21) }),
  O(4, { recipient: '여주연', phone: '01027095871', product: '(킵)로제트 플라워 오프숄더 니트 스커트 투피스 / 크림 / FREE / 1개', created_at: at(2) }),   // 접수대기끼리 중복
  O(5, { recipient: '최은선', phone: '010-7295-7291', product: '크림 드 프린세스 쥬얼 퍼 플레어 코트 / 아이보리 / FREE / 1개', created_at: at(2) }),
  O(6, { recipient: '김여진', phone: '010-9323-7072', product: '로제트 플라워 투피스 / 크림 / FREE / 1개', status: '접수완료', ship_status: '출고완료', tracking_no: '6091111222233', created_at: at(60) }),
  O(7, { recipient: '김여진', phone: '010-9323-7072', product: '로제트 플라워 투피스 / 크림 / FREE / 1개', created_at: at(2) }),   // 출고된 주문과 중복
  O(8, { recipient: '오래전', phone: '010-1000-2000', product: '코트 / 블랙 / 1개', status: '접수완료', created_at: at(24 * 40) }),
  O(9, { recipient: '오래전', phone: '010-1000-2000', product: '코트 / 블랙 / 1개', created_at: at(3) }),   // 40일 전 → 중복 아님
  O(10, { recipient: '재접수손님', phone: '010-3000-4000', product: '니트 / 1개', status: '접수완료', created_at: at(30) }),
  O(11, { recipient: '재접수손님', phone: '010-3000-4000', product: '니트 / 1개', bamnat_memo: '[재접수] ', created_at: at(2) }),   // [재접수] → 중복 아님
  O(12, { recipient: '황민경', phone: '010-5849-0695', product: '크림 드 프린세스 쥬얼 퍼 플레어 코트 / 아이보리 / FREE / 1개', created_at: at(2) }),   // 접수완료 주문과 중복
];
G.tables.address_book = []; G.tables.pickup_requests = [];

function excelFile() {
  const S = '밤낮딜리버리(예시샵)';
  const rows = [['풀필먼트 엑셀양식'],
    ['송화인명', 'C/S연락처', '수화인명', '주소', '상품명', '도매거래처명', '도매상품명', '받는사람 연락처', '배송메세지', '밤낮 전달메세지', '수량'],
    [S, '010-1234-5678', '황민경', '경기 화성시 1', '크림 드 프린세스 쥬얼 퍼 플레어 코트 / 아이보리 / FREE / 1개', '누넬', '엘사 퍼 OPS', '010-5849-0695', '', '', 1],
    [S, '010-1234-5678', '강선애', '광주 서구 2', '(킵)헤이즐 블러쉬 레이스 오프숄더 니트 롱원피스 / 브라운 / FREE / 1개', '블리스', '브릿지', '01086808556', '', '', 1],
    [S, '010-1234-5678', '하채연', '서울 강남구 3', '메리골드 플라워 레이스 홀터넥 나시 / 베이지 / FREE / 1개', '비엔', '레이스나시', '010-5830-1661', '', '', 1]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['안내']]), '풀필먼트 엑셀양식 작성안내');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '풀필먼트 엑셀양식');
  const f = path.join(OUT, 'dup.xlsx'); XLSX.writeFile(wb, f); return f;
}
async function login(page, email, pw) {
  await G.go(page, 'file://' + path.join(ROOT, 'index.html'));
  await page.fill('#login-email', email); await page.fill('#login-pw', pw);
  await page.click('#btn-login'); await page.waitForTimeout(1500); await page.addStyleTag({ content: G.HIDE });
}
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', deviceScaleFactor: 2 });
  await G.setup(ctx);
  await ctx.route('**/rest/v1/rpc/mfa_status', r => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"state":"ok"}' }));
  const trashed = [];
  await ctx.route('**/rest/v1/rpc/admin_trash_orders', async route => {
    const ids = route.request().postDataJSON().p_ids;
    trashed.push(...ids);
    G.tables.orders = G.tables.orders.filter(o => !ids.includes(o.id));
    route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(ids.length) });
  });
  await ctx.addInitScript(t => { const D = Date; const off = t - D.now(); globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + off])); } static now() { return D.now() + off; } }; }, NOW);
  const page = await G.newPage(ctx);
  page.removeAllListeners('dialog');
  const dialogs = []; page.on('dialog', d => { dialogs.push(d.message()); d.accept().catch(() => {}); });
  await login(page, 'seller@x.com', 'password1');
  await page.evaluate(() => { keepConfirmed = '없음'; keepConfirmedDate = kstDateKey(); switchSellerMode('fulfillment'); });
  await page.click('#reg-tab-batch'); await page.waitForTimeout(300);

  // ---- 셀러 엑셀: 3건 중 2건이 이미 접수된 주문 ----
  const f = excelFile();
  const b64 = fs.readFileSync(f).toString('base64');
  const upload = async () => {
    await page.evaluate(b64 => { excelSkipStockCheck = true; const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); handleFileUpload({ target: { files: [new File([bin], 't.xlsx')], value: '' } }); }, b64);
    await page.waitForTimeout(1200);
  };
  const before = G.tables.orders.length;
  await upload();
  const modal = page.locator('#dup-seller-modal');
  ok(await modal.count() === 1, '엑셀: 중복 알림창 뜸');
  const txt = await modal.innerText().catch(() => '');
  ok(txt.includes('이미 접수된 같은 주문이 2건') && txt.includes('엑셀 3행') && txt.includes('엑셀 4행') && !txt.includes('하채연'), '엑셀: 3·4행(황민경·강선애)만 중복으로 표시', txt.slice(0, 300));
  ok(txt.includes('중복 2건 빼고 접수 (1건)') && txt.includes('중복 포함 모두 접수 (3건)'), '엑셀: 버튼 문구');
  await modal.locator('div.rounded-2xl').screenshot({ path: path.join(OUT, PRE + '_1_셀러_엑셀_중복알림.png') });
  await page.click('#dup-seller-modal [data-a="skip"]');
  await page.waitForTimeout(1200);
  let added = G.tables.orders.slice(before);
  ok(added.length === 1 && added[0].recipient === '하채연', '엑셀: 중복 빼고 1건만 저장', added.map(o => o.recipient).join(','));
  await page.evaluate(() => { if (typeof closeLeftoverModal === 'function') closeLeftoverModal(); }); await page.waitForTimeout(300);

  // 다시 올리고 [취소] → 아무것도 저장 안 됨
  const b2 = G.tables.orders.length;
  await upload();
  await page.click('#dup-seller-modal [data-a="cancel"]'); await page.waitForTimeout(600);
  ok(G.tables.orders.length === b2, '엑셀: 취소면 저장 안 됨');
  ok(dialogs.some(m => m.includes('업로드가 취소')), '엑셀: 취소 안내');

  // ---- 셀러 단건 접수 ----
  await page.evaluate(() => { ordersMaster = ordersMaster; });
  await page.click('#reg-tab-single').catch(() => {}); await page.waitForTimeout(300);
  await page.evaluate(() => {
    document.getElementById('so-recipient').value = '최은선';
    document.getElementById('so-phone').value = '010-7295-7291';
    document.getElementById('so-address').value = '울산 동구 1';
    document.getElementById('so-product').value = '크림 드 프린세스 쥬얼 퍼 플레어 코트 / 아이보리 / FREE / 1개';
    document.getElementById('so-wholesale-company').value = '누넬';
    document.getElementById('so-wholesale-product').value = '엘사 퍼 OPS';
  });
  const b3 = G.tables.orders.length;
  await page.evaluate(() => { handleSingleOrderSubmit({ preventDefault() {}, target: document.getElementById('single-order-form') }); });
  await page.waitForTimeout(800);
  ok(await page.locator('#dup-seller-modal').count() === 1, '단건: 중복 알림창 뜸');
  await page.locator('#dup-seller-modal div.rounded-2xl').screenshot({ path: path.join(OUT, PRE + '_2_셀러_단건_중복알림.png') });
  await page.click('#dup-seller-modal [data-a="cancel"]'); await page.waitForTimeout(600);
  ok(G.tables.orders.length === b3, '단건: [접수 안 함]이면 저장 안 됨');

  // ---- 관리자 ----
  G.tables.orders.forEach(o => { if (o.seller_id) delete o.seller_id; o.seller_company = o.seller_company || '예시샵'; });
  G.tables.orders.forEach((o, i) => { if (!o.order_no) { o.order_no = 8500 + i; o.item_no = 1; } });
  await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
  const p2 = await G.newPage(ctx);
  p2.removeAllListeners('dialog'); const d2 = []; p2.on('dialog', d => { d2.push(d.message()); d.accept().catch(() => {}); });
  await login(p2, 'admin@x.com', 'adminpass1');
  await p2.waitForTimeout(800);
  await p2.evaluate(() => { const s = document.getElementById('admin-status-filter'); s.value = 'ALL'; s.dispatchEvent(new Event('change')); if (typeof setAdminPreset === 'function') setAdminPreset('all'); });
  await p2.waitForTimeout(500);
  const cnt = await p2.locator('#dup-admin-count').innerText().catch(() => '');
  ok(cnt === '3', '관리자: 버튼 숫자 = 접수대기 포함 중복 3묶음', cnt);
  const badges = await p2.locator('#admin-order-list button:has-text("중복?")').count();
  ok(badges === 6, '관리자 목록: 중복? 표시 6줄', badges);
  await p2.locator('#admin-order-list').locator('xpath=ancestor::table[1]').screenshot({ path: path.join(OUT, PRE + '_3_관리자목록_중복표시.png') });
  const tb = p2.locator('button:has-text("중복 접수 확인")').first();
  await tb.locator('xpath=ancestor::div[1]').screenshot({ path: path.join(OUT, PRE + '_4_관리자_버튼.png') });

  await tb.click(); await p2.waitForTimeout(500);
  const mtxt = await p2.locator('#dup-admin-modal').innerText();
  ok(mtxt.includes('같은 주문 3묶음') && !mtxt.includes('오래전') && !mtxt.includes('재접수손님'), '관리자 창(접수대기): 3묶음, 40일 전·[재접수] 제외', mtxt.slice(0, 200));
  const checked = await p2.$$eval('.dup-admin-chk:checked', a => a.map(x => x.value).sort());
  ok(JSON.stringify(checked) === JSON.stringify(['ORD-D12', 'ORD-D4', 'ORD-D7']), '관리자 창: 나중 접수대기만 미리 체크', checked.join(','));
  await p2.locator('#dup-admin-modal div.rounded-2xl').first().screenshot({ path: path.join(OUT, PRE + '_5_관리자_중복확인창.png') });
  await p2.click('#dup-scope-all'); await p2.waitForTimeout(300);
  ok((await p2.locator('#dup-admin-modal').innerText()).includes('같은 주문 3묶음'), '관리자 창(전체 14일): 3묶음');
  await p2.click('#dup-scope-pending'); await p2.waitForTimeout(300);
  await p2.click('#btn-dup-trash'); await p2.waitForTimeout(800);
  ok(JSON.stringify(trashed.sort()) === JSON.stringify(['ORD-D12', 'ORD-D4', 'ORD-D7']), '관리자: 체크한 3건 휴지통으로', trashed.join(','));
  ok((await p2.locator('#dup-admin-modal').innerText()).includes('중복으로 보이는 주문이 없어요'), '관리자: 삭제 후 중복 없음');
  await p2.locator('#dup-admin-modal div.rounded-2xl').first().screenshot({ path: path.join(OUT, PRE + '_6_관리자_삭제후.png') });

  console.log('page errors:', G.pageErrors);
  ok(!G.pageErrors.length, '화면 오류 없음', G.pageErrors.join(' | '));
  await browser.close();
  console.log(fail ? `❌ ${fail}개 실패` : '✅ 모두 통과');
  process.exit(fail ? 1 : 0);
})();
