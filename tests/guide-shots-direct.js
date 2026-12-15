// 설명서 그림: 엑셀 일괄 등록 탭(바로 접수 버튼 포함) → guide/img/batch.webp 원본 png. 사용: cd tests && node guide-shots-direct.js
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const path = require('path');
const G = require('./guide-shots.js');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1180, height: 1000 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', deviceScaleFactor: 1 });
  await G.setup(ctx);
  await ctx.addInitScript(() => { const D = Date; const off = new D('2026-12-15T19:00:00+09:00').getTime() - D.now(); globalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + off])); } static now() { return D.now() + off; } }; });
  const page = await G.newPage(ctx);
  await G.login(page, 'seller@x.com', 'password1');
  await page.evaluate(() => { keepConfirmed = '없음'; keepConfirmedDate = kstDateKey(); switchSellerMode('fulfillment'); });
  await page.click('#reg-tab-batch'); await page.waitForTimeout(300);
  await page.locator('#fulfillment-section').screenshot({ path: path.join(G.OUT, 'batch-direct.png') });
  console.log(G.pageErrors.length ? G.pageErrors.join('\n') : 'no page errors');
  await b.close();
})();
