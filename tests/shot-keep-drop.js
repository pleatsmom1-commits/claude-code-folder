// (킵) 빼기 전/후 그림용 (2026-12-10)  node shot-keep-drop.js (SHOT=출력파일)
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path'); const fs = require('fs');
const XLSX = require('./node_modules/xlsx-js-style');
const G = require('./guide-shots.js');
(async () => {
  const S = '밤낮딜리버리(예시샵)';
  const rows = [['풀필먼트 엑셀양식'],
    ['송화인명', 'C/S연락처', '수화인명', '주소', '상품명', '도매거래처명', '도매상품명', '받는사람 연락처', '배송메세지', '밤낮 전달메세지', '수량'],
    [S, '010-1234-5678', '박미연', '서울 강남구 1', '(합)(킵)울 와이드 팬츠 / 그레이 / 1개', '청평화 가나', '울PT', '010-2222-3333', '', '', 1],
    [S, '010-1234-5678', '김영희', '부산 5', '(킵)린넨 셔츠 / 1개', '가나', '린넨S', '010-5555-6666', '', '', 1],
    [S, '010-1234-5678', '최지은', '광주 6', '(킵)울 와이드 팬츠 / 블랙 / 2개', '청평화 가나', '울PT', '010-6666-7777', '', '', 2],
    [S, '010-1234-5678', '정하나', '대구 7', '울 와이드 팬츠 / 블랙 / 1개', '청평화 가나', '울PT', '010-7777-8888', '', '', 1],
    [S, '010-1234-5678', '이수진', '대전 8', '린넨 팬츠 / 1개', '가나', '린넨P', '010-8888-9999', '', '', 1]];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '풀필먼트 엑셀양식');
  const f = '/tmp/shots/x.xlsx'; XLSX.writeFile(wb, f);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, deviceScaleFactor: 2, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await G.setup(ctx);
  const page = await G.newPage(ctx);
  page.on('dialog', d => d.accept().catch(() => {}));
  await G.login(page, 'seller@x.com', 'password1');
  await page.evaluate(() => { keepConfirmed = '없음'; keepConfirmedDate = kstDateKey(); switchSellerMode('fulfillment'); });
  await page.click('#reg-tab-batch'); await page.waitForTimeout(300);
  const b64 = fs.readFileSync(f).toString('base64');
  await page.evaluate(b64 => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); handleFileUpload({ target: { files: [new File([bin], 'x.xlsx')], value: '' } }); }, b64);
  await page.waitForTimeout(2500);
  if (process.env.SHOTYES) { await page.locator('#hk-excel-modal button', { hasText: '모두 (킵)으로' }).click(); await page.waitForTimeout(300); }
  await page.locator('#hk-excel-modal > div').screenshot({ path: process.env.SHOT });
  if (process.env.SHOT2) {   // 김영희 줄에서 [다른 재고 찾기] '울' 입력한 모습
    await page.locator('#hk-excel-modal tbody tr').nth(1).locator('input[placeholder*="맞는 재고 찾아보기"]').fill('울');
    await page.waitForTimeout(300);
    await page.locator('#hk-excel-modal tbody tr').nth(1).screenshot({ path: process.env.SHOT2 });
  }
  await browser.close();
})();
