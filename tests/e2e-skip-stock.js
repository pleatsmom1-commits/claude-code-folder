// 엑셀 일괄 등록 [재고 확인 없이 바로 접수] 점검 (가짜 Supabase). 사용: cd tests && node e2e-skip-stock.js [사이트폴더] [그림접두어]
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const fs = require('fs');
const XLSX = require('./node_modules/xlsx-js-style');
const G = require('./guide-shots.js');
const ROOT = process.argv[2] || path.join(__dirname, '..');
const PRE = process.argv[3] || 'after';
const OUT = path.join(__dirname, 'out', 'skip-stock'); fs.mkdirSync(OUT, { recursive: true });
let fail = 0; const ok = (c, m, extra = '') => { console.log((c ? '✅ ' : '❌ ') + m + (c || !extra ? '' : '  -- ' + extra)); if (!c) fail++; };
const ADMIN = '00000000-0000-0000-0000-0000000000ad';
G.users['admin@x.com'] = { id: ADMIN, pw: 'adminpass1', profile: { id: ADMIN, email: 'admin@x.com', company: '밤낮', name: '관리', phone: '', role: 'admin', status: 'approved', created_at: '2026-08-01T00:00:00Z' } };

function excelFile() {
  const S = '밤낮딜리버리(예시샵)';
  const rows = [['풀필먼트 엑셀양식'],
    ['송화인명', 'C/S연락처', '수화인명', '주소', '상품명', '도매거래처명', '도매상품명', '받는사람 연락처', '배송메세지', '밤낮 전달메세지', '수량'],
    [S, '010-1234-5678', '홍길동', '서울 강남구 1', '(킵)울 와이드 팬츠 / 블랙 / 1개', '청평화 가나', '울PT', '010-2222-3333', '', '', 1],
    [S, '010-1234-5678', '정하나', '대구 중구 3', '울 와이드 팬츠 / 블랙 / 1개', '청평화 가나', '울PT', '010-3333-4444', '', '', 1],
    [S, '010-1234-5678', '박민수', '인천 4', '(킵)니트 머플러 / 그레이 / 1개', '디오트 다라', '머플러', '010-4444-5555', '', '', 1]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['안내']]), '풀필먼트 엑셀양식 작성안내');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '풀필먼트 엑셀양식');
  const f = path.join(OUT, '테스트_엑셀.xlsx'); XLSX.writeFile(wb, f); return f;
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
  await ctx.addInitScript(() => { const D = Date; const fixed = new D('2026-12-15T19:00:00+09:00').getTime(); const off = fixed - D.now(); globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + off])); } static now() { return D.now() + off; } }; });
  const page = await G.newPage(ctx);
  page.removeAllListeners('dialog'); page.on('console', m => console.log('CONSOLE', m.type(), m.text().slice(0,200)));
  const dialogs = []; page.on('dialog', d => { dialogs.push(d.message()); d.accept().catch(() => {}); });
  await login(page, 'seller@x.com', 'password1');
  await page.evaluate(() => { keepConfirmed = '없음'; keepConfirmedDate = kstDateKey(); switchSellerMode('fulfillment'); });
  await page.click('#reg-tab-batch'); await page.waitForTimeout(300);
  await page.locator('#batch-order-form').screenshot({ path: path.join(OUT, PRE + '_1_엑셀일괄등록.png') });
  if (PRE !== 'after') { await browser.close(); return; }

  const f = excelFile();
  const before = G.tables.orders.length;
  const up = async (btn) => {
    await page.click(btn);   // 버튼이 표시(플래그)를 정하는지 보려고 실제로 누름 (파일창은 Playwright 가 막음)
    const b64 = fs.readFileSync(f).toString('base64');
    await page.evaluate(b64 => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); handleFileUpload({ target: { files: [new File([bin], 't.xlsx')], value: '' } }); }, b64);
    await page.waitForTimeout(1500);
  };
  page.on('filechooser', () => {});
  await up('#btn-excel-upload-direct');
  const modalOpen = await page.locator('#hk-excel-modal:not(.hidden)').count();
  console.log('DIALOGS', dialogs);
  ok(!modalOpen, '바로 접수: (합)/(킵) 확인표 안 뜸');
  ok(dialogs.some(m => m.includes('재고 확인 없이 바로 접수할까요') && m.includes('(킵) 적힌 줄 2건')), '바로 접수: 확인 한 번 물어봄', dialogs.join(' | '));
  const added = G.tables.orders.slice(before);
  ok(added.length === 3, '3건 저장', added.length);
  ok(added.map(o => o.product).join('|') === '(킵)울 와이드 팬츠 / 블랙 / 1개|울 와이드 팬츠 / 블랙 / 1개|(킵)니트 머플러 / 그레이 / 1개', '상품명 엑셀 그대로', added.map(o => o.product).join('|'));
  ok(added.every(o => o.stock_check_skipped === true), '재고확인 생략 표시 저장');
  await page.waitForTimeout(500);
  await page.locator('#leftover-modal').screenshot({ path: path.join(OUT, 'after_2_접수완료.png') }).catch(() => {});
  await page.evaluate(() => closeLeftoverModal()); await page.waitForTimeout(300);
  // 일반 [엑셀 파일 업로드]는 예전처럼 확인표
  await up('#btn-excel-upload');
  ok(await page.locator('#hk-excel-modal:not(.hidden)').count() === 1, '일반 업로드: 확인표 그대로 뜸');
  await page.evaluate(() => hkExcelClose(false)); await page.waitForTimeout(400);

  // 관리자 화면 표시
  G.tables.orders.forEach(o => { if (o.seller_id) { o.seller_company = o.seller_company || '예시샵'; delete o.seller_id; } });
  G.tables.orders.forEach((o, i) => { if (!o.order_no) { o.order_no = 900 + i; o.item_no = 1; } });
  await page.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
  const p2 = await G.newPage(ctx);
  await login(p2, 'admin@x.com', 'adminpass1');
  await p2.waitForTimeout(800);
  const badge = p2.locator('text=재고확인 생략').first();
  ok(await badge.count() > 0, '관리자 목록: 재고확인 생략 표시');
  if (await badge.count()) {
    const row = badge.locator('xpath=ancestor::tr[1]');
    const table = badge.locator('xpath=ancestor::table[1]');
    await table.screenshot({ path: path.join(OUT, 'after_3_관리자목록.png') });
  }
  console.log('page errors:', G.pageErrors);
  await browser.close();
  console.log(fail ? `❌ ${fail}개 실패` : '✅ 모두 통과');
  process.exit(fail ? 1 : 0);
})();
