// 설명서 그림: 단건 (킵) 확인 질문 + 엑셀 접수 전 확인표 (가짜 데이터, 2026-12-10)  node guide-shots-keep2.js 출력폴더
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path'); const fs = require('fs');
const G = require('./guide-shots.js');
const XLSX = require(path.join(G.NM, 'xlsx-js-style'));
const OUT = process.argv[2] || G.OUT;
(async () => {
  const b = await chromium.launch();
  const c = await b.newContext({ viewport: { width: 1232, height: 900 }, deviceScaleFactor: 2, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  await G.setup(c);
  const page = await G.newPage(c);
  await G.login(page, 'seller@x.com', 'password1'); await page.waitForTimeout(800);
  await page.addStyleTag({ content: G.HIDE });
  await page.evaluate(() => { keepConfirmed = '없음'; keepConfirmedDate = kstDateKey(); switchSellerMode('fulfillment'); }); await page.waitForTimeout(300);
  await page.click('#reg-tab-single'); await page.waitForTimeout(200);
  await page.fill('#so-recipient', '홍길동'); await page.fill('#so-phone', '010-2222-3333');
  await page.fill('#so-product', '울 와이드 팬츠 / 블랙 / 1개');
  await page.fill('#so-wholesale-company', '청평화 가나'); await page.fill('#so-wholesale-product', '울PT');
  await page.evaluate(() => { document.getElementById('so-zipcode').value = '06000'; document.getElementById('so-address').value = '서울 강남구 테헤란로 1'; });
  await page.fill('#so-detail-address', '101호'); await page.fill('#so-memo', '문 앞에 놓아주세요');
  await page.waitForTimeout(1000);
  await page.locator('#fulfillment-section').screenshot({ path: path.join(OUT, 'single.png') });
  // 엑셀 접수 전 확인표
  const S = '밤낮딜리버리(예시샵)';
  const rows = [['풀필먼트 엑셀양식'],
    ['송화인명', 'C/S연락처', '수화인명', '주소', '상품명', '도매거래처명', '도매상품명', '받는사람 연락처', '배송메세지', '밤낮 전달메세지', '수량'],
    [S, '010-1234-5678', '홍길동', '서울 강남구 1', '(킵)울 와이드 팬츠 / 블랙 / 1개', '청평화 가나', '울PT', '010-2222-3333', '', '', 1],
    [S, '010-1234-5678', '김영희', '부산 5', '(킵)린넨 셔츠 / 1개', '가나', '린넨S', '010-5555-6666', '', '', 1],
    [S, '010-1234-5678', '정하나', '대구 7', '울 와이드 팬츠 / 블랙 / 1개', '청평화 가나', '울PT', '010-7777-8888', '', '', 1],
    [S, '010-1234-5678', '이수진', '대전 8', '니트 머플러 / 아이보리 / 1개', '디오트 다라', '머플러', '010-8888-9999', '', '', 1]];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), '풀필먼트 엑셀양식');
  const f = path.join(OUT, 'keep2.xlsx'); XLSX.writeFile(wb, f);
  await page.click('#reg-tab-batch'); await page.waitForTimeout(300);
  const b64 = fs.readFileSync(f).toString('base64');
  await page.evaluate(b64 => { const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); handleFileUpload({ target: { files: [new File([bin], 'x.xlsx')], value: '' } }); }, b64);
  await page.waitForTimeout(2500);
  await page.locator('#hk-excel-modal > div').screenshot({ path: path.join(OUT, 'batch-confirm.png') });
  console.log(G.pageErrors.length ? G.pageErrors.join('\n') : 'no page errors');
  await b.close();
})();
