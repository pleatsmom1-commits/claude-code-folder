// 상세페이지 자동 제작 화면(detail/) 점검. 사용: node tests/e2e-detail.js
// 가짜 서버: 사이트 파일은 저장소에서, /api/detail/* 와 로그인은 가짜 응답(시험용 색 사진)으로 대신합니다.
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..'); const OUT = path.join(__dirname, 'out'); fs.mkdirSync(OUT, { recursive: true });
const ok = (c, m, x = '') => { console.log(c ? 'PASS' : 'FAIL', m, x); if (!c) process.exitCode = 1; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  let aiBody = null; let imgCount = 0;
  // 시험용 사진: 색 네모 + 번호 (브라우저에서 만들어 둠)
  const blank = await browser.newPage();
  const colors = ['#9a9a9a', '#9a9a9a', '#f3eee2', '#f3eee2', '#e8c94a', '#e8c94a', '#e8c94a', '#222', '#c7bfb5', '#c7bfb5', '#c7bfb5', '#c7bfb5', '#d9d2c8', '#d9d2c8', '#bbb'];
  const imgs = [];
  for (let i = 0; i < colors.length; i++) {
    const b64 = await blank.evaluate(([c, i]) => { const cv = document.createElement('canvas'); cv.width = 1000; cv.height = 1000; const x = cv.getContext('2d');
      x.fillStyle = c; x.fillRect(0, 0, 1000, 1000); x.fillStyle = '#c33'; x.font = 'bold 200px sans-serif'; x.fillText(String(i + 1), 380, 560); return cv.toDataURL('image/png').split(',')[1]; }, [colors[i], i]);
    imgs.push(Buffer.from(b64, 'base64'));
  }
  await blank.close();

  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/detail/image') return route.fulfill({ body: imgs[imgCount++ % imgs.length], contentType: 'image/png' });
    if (url.pathname === '/api/detail/md-comment') {
      aiBody = JSON.parse(route.request().postData());
      if (route.request().headers().authorization !== 'Bearer tok') return route.fulfill({ status: 401, json: { error: '로그인이 필요합니다.' } });
      return route.fulfill({ json: { text: '(시험용 가짜 응답) 오색 링 무늬가 돋보이는 플리츠 티셔츠예요.\n가볍고 편안해서 모임과 데일리 모두 잘 어울려요.' } });
    }
    if (url.hostname.endsWith('supabase.co') && url.pathname.startsWith('/auth/v1/token')) return route.fulfill({ json: { access_token: 'tok', refresh_token: 'r', expires_in: 3600 } });
    if (url.hostname !== 'test.local') return route.abort();
    const f = path.join(ROOT, decodeURIComponent(url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname));
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) return route.fulfill({ status: 404, body: 'nf' });
    return route.fulfill({ body: fs.readFileSync(f), contentType: TYPES[path.extname(f)] || 'application/octet-stream' });
  });

  await page.goto('http://test.local/detail/');
  await page.waitForSelector('#preview .pg');
  ok(await page.locator('#test-site-banner').isVisible(), 'test-site banner shown');
  ok(await page.locator('#preview canvas').count() === 3, 'empty: MD/SIZE/LEGAL pages', await page.locator('#preview canvas').count());

  page.once('dialog', d => d.accept());
  await page.click('#btn-sample');
  await page.waitForFunction(() => document.querySelectorAll('#photos .ph').length === 15, null, { timeout: 20000 });
  ok(await page.inputValue('#f-name') === '오색링 가오리 플리츠티', 'sample fills product');
  ok(await page.inputValue('#size-table input[data-k="총장"]') === '49', 'sample fills sizes');

  // 사진 자리 고르기: 1~7 모델컷(그레이2, 아이보리2, 옐로우3), 8 빼기, 9~14 마네킹·원단, 15 행거
  const plan = [['model', '그레이'], ['model', '그레이'], ['model', '아이보리'], ['model', '아이보리'], ['model', '옐로우'], ['model', '옐로우'], ['model', '옐로우'], ['none'],
    ['detail'], ['detail'], ['detail'], ['detail'], ['detail'], ['detail'], ['hanger']];
  for (let i = 0; i < plan.length; i++) {
    const card = page.locator('#photos .ph').nth(i);
    await card.locator('select[data-sec]').selectOption(plan[i][0]);
    if (plan[i][1]) await page.locator('#photos .ph').nth(i).locator('select[data-color]').selectOption(plan[i][1]);
  }
  await page.waitForTimeout(800);
  const labels = await page.locator('#preview .lbl').allTextContents();
  console.log(labels.join(' | '));
  ok(labels[0] === 'MD COMMENT' && labels[1].startsWith('SIZE'), 'order: MD, SIZE first');
  ok(labels.indexOf('컬러 제목: 아이보리') < labels.indexOf('컬러 제목: 옐로우') && labels.indexOf('컬러 제목: 옐로우') < labels.indexOf('컬러 제목: 그레이'), 'model groups follow color list order');
  ok(labels.filter(l => l.startsWith('AI 모델컷')).length === 7 && labels.filter(l => l.startsWith('마네킹')).length === 6 && labels.filter(l => l.startsWith('행거')).length === 1, 'photo counts');
  ok(labels.at(-2).startsWith('안내사항') && labels.at(-1) === 'LEGAL NOTICE', 'notice + legal at end');
  ok((await page.textContent('#preview-info')).includes('자리 안 고른 사진 1장'), 'unplaced photo warning');

  // AI 소개글: 로그인 창 → 로그인 → 실제 사진(마네킹·원단) 3장 함께 보냄
  await page.click('#btn-ai');
  await page.waitForSelector('#dlg-login[open]');
  await page.fill('#l-email', 'a@b.c'); await page.fill('#l-pw', 'x'); await page.click('#l-go');
  await page.waitForFunction(() => document.querySelector('#f-md').value.includes('오색 링'));
  ok(aiBody && aiBody.images.length === 3 && aiBody.product.name === '오색링 가오리 플리츠티', 'AI request has 3 real photos + product');

  // 최종 확인 전에는 내려받기 꺼짐
  ok(await page.isDisabled('#btn-download'), 'download locked before review');
  for (const c of await page.locator('[data-review]').all()) await c.check();
  ok(await page.isDisabled('#btn-download'), 'still locked without reviewer name');
  await page.fill('#f-reviewer', '대표님');
  ok(!(await page.isDisabled('#btn-download')), 'unlocked after review');
  // 내용 바꾸면 체크 풀림
  await page.fill('#f-origin', '중국 ');
  ok(await page.isDisabled('#btn-download') && !(await page.locator('[data-review]').first().isChecked()), 'edit resets review');
  for (const c of await page.locator('[data-review]').all()) await c.check();

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-download')]);
  const zipPath = path.join(OUT, 'detail.zip'); await dl.saveAs(zipPath);
  const JSZip = require('jszip'); const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
  const names = Object.keys(zip.files);
  ok(names.includes('상세페이지.html') && names.includes('최종확인기록.txt') && names.filter(n => n.endsWith('.jpg')).length === labels.length, 'zip contents', names.length);
  const log = await zip.file('최종확인기록.txt').async('string');
  ok(log.includes('최종 확인한 사람: 대표님'), 'review log saved');
  for (const n of ['01_md_comment.jpg', '02_size.jpg', '04_model_c1_1.jpg']) fs.writeFileSync(path.join(OUT, 'detail_' + n), await zip.file(n).async('nodebuffer'));
  const last = names.filter(n => n.endsWith('.jpg')).sort(); for (const n of last.slice(-2)) fs.writeFileSync(path.join(OUT, 'detail_' + n), await zip.file(n).async('nodebuffer'));

  // 새로고침해도 남아 있음
  await page.reload(); await page.waitForSelector('#preview .pg');
  await page.waitForTimeout(800);
  ok(await page.locator('#photos .ph').count() === 15 && (await page.inputValue('#f-md')).includes('오색 링'), 'draft survives reload');
  await page.screenshot({ path: path.join(OUT, 'detail-page.png') });
  ok(errors.length === 0, 'no page errors', errors.join(' / '));
  await browser.close();
})();
