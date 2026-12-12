// =====================================================================
// 상세페이지 자동 제작 화면 동작
//  - 입력한 내용과 사진은 이 브라우저(IndexedDB)에 자동 저장되어, 새로고침해도 남아 있습니다.
//  - 미리보기는 render.js 가 그린 그림을 그대로 보여 줍니다.
//  - 최종 확인 체크를 모두 해야 [완성본 내려받기]가 켜지고, 내용이 바뀌면 체크가 풀립니다.
// =====================================================================
(function () {
  const $ = (id) => document.getElementById(id);
  const BRAND_ID = 'pleatsmom';
  const BRAND_KEY = `detail_brand_${BRAND_ID}`;
  const SESSION_KEY = 'detail_admin_session';
  const SECTIONS = [['none', '어디에 넣을까요?'], ['model', 'AI 모델컷'], ['detail', '마네킹·원단'], ['hanger', '행거컷']];

  // 시험 재료: 플리츠맘 '오색링 가오리 플리츠티' 실제 상세페이지 (사진은 네이버 쇼핑 사진 서버)
  const SAMPLE = {
    product: {
      name: '오색링 가오리 플리츠티', colors: ['아이보리', '블랙', '옐로우', '그레이'],
      sheer: '약간', sheerNote: '아이보리는 조금 더 비쳐요', fit: '55~88', origin: '중국',
      memo: '오색 링 무늬가 들어간 플리츠 원단, 보트넥(입술 모양 넥라인), 가오리 래글런 소매로 어깨·뱃살을 자연스럽게 가려 줌, 가볍고 구김 걱정 적음, 모임·여행·데일리',
      sizes: [{ label: 'FREE', values: { 총장: '49', 가슴: '52', 밑단: '35', 소매기장: '32', 소매통: '15' } }],
    },
    images: [
      '20260624_83/1782271829033Vyvp7_PNG/KakaoTalk_20260622_143940588.png',
      '20260624_109/1782271829062i3QNP_PNG/KakaoTalk_20260622_143940588_01.png',
      '20260624_94/178227182903509F4V_PNG/KakaoTalk_20260622_143940588_02.png',
      '20260624_146/1782271828878OTRPD_PNG/KakaoTalk_20260622_143940588_03.png',
      '20260624_161/1782271829004VvFd9_PNG/KakaoTalk_20260622_143940588_04.png',
      '20260624_275/1782271829144YYTnT_PNG/KakaoTalk_20260622_143940588_05.png',
      '20260624_257/1782271829277xhB4T_PNG/KakaoTalk_20260622_143940588_06.png',
      '20260624_106/1782271828995idLSe_PNG/KakaoTalk_20260622_143940588_07.png',
      '20260624_65/1782271862802r1oSo_PNG/KakaoTalk_20260622_143940588_22.png',
      '20260624_219/1782271872481qmMz3_PNG/KakaoTalk_20260622_143940588_10.png',
      '20260624_276/1782271872610fjnIe_PNG/KakaoTalk_20260622_143940588_15.png',
      '20260624_103/1782271872735pFbFk_PNG/KakaoTalk_20260622_143940588_16.png',
      '20260624_209/1782271872786sg1AM_PNG/KakaoTalk_20260622_143940588_17.png',
      '20260624_125/1782271872516i73VB_PNG/KakaoTalk_20260622_143940588_18.png',
      '20260624_196/1782271872730CSdSp_PNG/KakaoTalk_20260622_143940588_21.png',
    ].map(p => `https://shop-phinf.pstatic.net/${p}`),
  };

  // ---------- 상태 ----------
  const base = window.DETAIL_BRANDS[BRAND_ID];
  let brand = loadBrand();
  let state = emptyState();
  const bitmaps = new Map();   // 사진 id → 그림
  const urls = new Map();      // 사진 id → 작은 미리보기 주소

  function emptyState() {
    return {
      product: { name: '', colors: [], sheer: '약간', sheerNote: '', fit: base.fit, origin: base.origin, memo: '', mdComment: '',
        sizeKeys: [...base.sizeKeys], sizes: [{ label: 'FREE', values: {} }] },
      photos: [],   // { id, blob, section, color, isAi }
    };
  }
  function loadBrand() {
    try { return { ...base, ...JSON.parse(localStorage.getItem(BRAND_KEY) || '{}') }; } catch { return { ...base }; }
  }

  // ---------- 저장 (IndexedDB) ----------
  const dbp = new Promise((res, rej) => {
    const r = indexedDB.open('detail-maker', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('drafts');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  async function dbGet(key) { const db = await dbp; return new Promise((res, rej) => { const q = db.transaction('drafts').objectStore('drafts').get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
  async function dbPut(key, val) { const db = await dbp; return new Promise((res, rej) => { const t = db.transaction('drafts', 'readwrite'); t.objectStore('drafts').put(val, key); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  let saveTimer;
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => dbPut(`${BRAND_ID}:current`, state).catch(e => console.warn('저장 실패', e)), 300); }

  // ---------- 알림 ----------
  let toastTimer;
  function toast(msg, ms = 2600) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms); }

  // ---------- 상품 정보 입력칸 ----------
  const fields = { 'f-name': 'name', 'f-sheer': 'sheer', 'f-sheer-note': 'sheerNote', 'f-fit': 'fit', 'f-origin': 'origin', 'f-memo': 'memo', 'f-md': 'mdComment' };
  function fillForm() {
    for (const [id, k] of Object.entries(fields)) $(id).value = state.product[k] || '';
    $('f-colors').value = (state.product.colors || []).join(', ');
    renderSizeTable(); renderPhotos();
  }
  for (const [id, k] of Object.entries(fields)) {
    $(id).addEventListener('input', () => { state.product[k] = $(id).value; changed(k !== 'memo'); });
  }
  $('f-colors').addEventListener('input', () => {
    state.product.colors = $('f-colors').value.split(/[,，\/]/).map(s => s.trim()).filter(Boolean);
    renderPhotos(); changed();
  });

  // ---------- 사이즈 표 ----------
  function renderSizeTable() {
    const p = state.product; const t = $('size-table');
    const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    t.innerHTML = `<tr><th>사이즈</th>${p.sizeKeys.map(k => `<th>${esc(k)}</th>`).join('')}<th></th></tr>` +
      p.sizes.map((r, i) => `<tr><td><input data-r="${i}" data-label value="${esc(r.label)}"></td>${p.sizeKeys.map(k =>
        `<td><input data-r="${i}" data-k="${esc(k)}" inputmode="decimal" value="${esc(r.values[k])}"></td>`).join('')}
        <td class="del">${p.sizes.length > 1 ? `<button type="button" data-del="${i}" title="줄 지우기">✕</button>` : ''}</td></tr>`).join('');
  }
  $('size-table').addEventListener('input', (e) => {
    const el = e.target; const r = state.product.sizes[+el.dataset.r]; if (!r) return;
    if ('label' in el.dataset) r.label = el.value; else r.values[el.dataset.k] = el.value;
    changed();
  });
  $('size-table').addEventListener('click', (e) => {
    const d = e.target.dataset.del; if (d === undefined) return;
    state.product.sizes.splice(+d, 1); renderSizeTable(); changed();
  });
  $('btn-size-add').onclick = () => { state.product.sizes.push({ label: '', values: {} }); renderSizeTable(); changed(); };
  $('btn-key-edit').onclick = () => {
    const v = prompt('사이즈 항목 이름을 쉼표로 나눠 적어 주세요.', state.product.sizeKeys.join(', '));
    if (v == null) return;
    const keys = v.split(',').map(s => s.trim()).filter(Boolean).slice(0, 8);
    if (keys.length) { state.product.sizeKeys = keys; renderSizeTable(); changed(); }
  };

  // ---------- 사진 ----------
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

  // 사진을 가로 최대 1000px JPG 로 맞춤 (투명 배경은 흰색)
  async function normalize(blob) {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, 1000 / bmp.width);
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    return new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
  }
  async function addBlobs(blobs, guess = {}) {
    let added = 0;
    for (const b of blobs) {
      try {
        const blob = await normalize(b);
        state.photos.push({ id: uid(), blob, section: guess.section || 'none', color: '', isAi: false });
        added++;
      } catch (e) { console.warn('사진 읽기 실패', e); }
    }
    await prepareBitmaps(); renderPhotos(); changed();
    return added;
  }
  async function prepareBitmaps() {
    for (const ph of state.photos) {
      if (!bitmaps.has(ph.id)) bitmaps.set(ph.id, await createImageBitmap(ph.blob));
      if (!urls.has(ph.id)) urls.set(ph.id, URL.createObjectURL(ph.blob));
    }
  }
  $('btn-file').onclick = () => $('file').click();
  $('file').onchange = async () => { const n = await addBlobs([...$('file').files]); $('file').value = ''; if (n) toast(`사진 ${n}장을 넣었어요. 사진마다 어디에 넣을지 골라 주세요.`); };
  const drop = $('drop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async e => {
    e.preventDefault(); drop.classList.remove('over');
    const files = [...e.dataTransfer.files].filter(f => f.type.startsWith('image/'));
    const n = await addBlobs(files); if (n) toast(`사진 ${n}장을 넣었어요.`);
  });

  function renderPhotos() {
    const colors = state.product.colors || [];
    $('photos').innerHTML = state.photos.map((ph, i) => {
      const colorSel = ph.section === 'model'
        ? `<select data-color="${ph.id}"><option value="">컬러 고르기</option>${[...new Set([...colors, ph.color].filter(Boolean))].map(c =>
            `<option ${c === ph.color ? 'selected' : ''}>${c.replace(/</g, '&lt;')}</option>`).join('')}</select>` : '';
      const aiChk = ph.section === 'detail' || ph.section === 'hanger'
        ? `<label title="이 사진도 AI 로 만든 경우 체크하면 'AI 생성 이미지' 표시가 붙어요"><input type="checkbox" data-ai="${ph.id}" ${ph.isAi ? 'checked' : ''}>AI사진</label>` : '<span></span>';
      return `<div class="ph ${ph.section}">
        <img src="${urls.get(ph.id) || ''}" alt="">
        <div class="ctl">
          <select data-sec="${ph.id}">${SECTIONS.map(([v, l]) => `<option value="${v}" ${v === ph.section ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ${colorSel}
          <div class="mini">
            <button type="button" data-up="${i}" title="앞으로">◀</button>${aiChk}
            <button type="button" data-down="${i}" title="뒤로">▶</button>
            <button type="button" data-rm="${ph.id}" title="빼기">✕</button>
          </div>
        </div></div>`;
    }).join('');
  }
  const find = id => state.photos.find(p => p.id === id);
  $('photos').addEventListener('change', e => {
    const d = e.target.dataset;
    if (d.sec) { const ph = find(d.sec); ph.section = e.target.value; if (ph.section !== 'model') ph.color = ''; renderPhotos(); changed(); }
    if (d.color) { find(d.color).color = e.target.value; renderPhotos(); changed(); }
    if (d.ai) { find(d.ai).isAi = e.target.checked; changed(); }
  });
  $('photos').addEventListener('click', e => {
    const d = e.target.dataset; const arr = state.photos;
    if (d.up !== undefined && +d.up > 0) { [arr[+d.up - 1], arr[+d.up]] = [arr[+d.up], arr[+d.up - 1]]; }
    else if (d.down !== undefined && +d.down < arr.length - 1) { [arr[+d.down + 1], arr[+d.down]] = [arr[+d.down], arr[+d.down + 1]]; }
    else if (d.rm) { const i = arr.findIndex(p => p.id === d.rm); if (i >= 0) arr.splice(i, 1); }
    else return;
    renderPhotos(); changed();
  });

  // ---------- 미리보기 ----------
  let pages = []; let renderTimer; let renderSeq = 0;
  function schedulePreview() { clearTimeout(renderTimer); renderTimer = setTimeout(renderPreview, 250); }
  async function renderPreview() {
    const seq = ++renderSeq;
    await prepareBitmaps();
    const result = await window.buildDetailPages(state, brand, ph => bitmaps.get(ph.id));
    if (seq !== renderSeq) return;
    pages = result;
    const box = $('preview'); box.innerHTML = '';
    for (const pg of pages) {
      const wrap = document.createElement('div'); wrap.className = 'pg';
      const lbl = document.createElement('span'); lbl.className = 'lbl'; lbl.textContent = pg.label;
      wrap.append(lbl, pg.canvas); box.append(wrap);
    }
    const unplaced = state.photos.filter(p => p.section === 'none').length;
    const noColor = state.photos.filter(p => p.section === 'model' && !p.color).length;
    $('preview-info').textContent = `그림 ${pages.length}장` + (unplaced ? ` · 자리 안 고른 사진 ${unplaced}장(빠짐)` : '') + (noColor ? ` · 컬러 안 고른 모델컷 ${noColor}장` : '');
  }

  // ---------- 최종 확인 ----------
  const checks = [...document.querySelectorAll('[data-review]')];
  function reviewProblems() {
    const p = state.photos; const out = [];
    if (!state.product.name.trim()) out.push('상품명을 적어 주세요.');
    if (!state.product.mdComment.trim()) out.push('MD COMMENT(소개글)를 적거나 AI로 써 주세요.');
    if (!state.product.sizes.some(r => Object.values(r.values).some(v => String(v).trim()))) out.push('사이즈 숫자를 적어 주세요.');
    if (p.some(x => x.section === 'model' && !x.color)) out.push('컬러를 안 고른 AI 모델컷이 있어요.');
    if (p.some(x => x.section === 'none')) out.push('어디에 넣을지 안 고른 사진은 완성본에서 빠져요.');
    return out;
  }
  function updateReview() {
    const all = checks.every(c => c.checked) && $('f-reviewer').value.trim();
    const probs = reviewProblems(); const blocking = probs.filter(m => !m.includes('빠져요'));
    $('btn-download').disabled = !all || blocking.length > 0;
    $('review-msg').hidden = probs.length === 0;
    $('review-msg').innerHTML = probs.map(m => `· ${m}`).join('<br>');
  }
  checks.forEach(c => c.addEventListener('change', updateReview));
  $('f-reviewer').addEventListener('input', updateReview);

  // 내용이 바뀌면: 저장, 미리보기 다시 그림, (확인 뒤 바뀌었으면) 확인 체크 풀기
  function changed(affectsOutput = true) {
    save();
    if (affectsOutput) {
      schedulePreview();
      if (checks.some(c => c.checked)) { checks.forEach(c => (c.checked = false)); toast('내용이 바뀌어서 최종 확인 체크를 다시 해 주세요.'); }
    }
    updateReview();
  }

  // ---------- 완성본 내려받기 ----------
  $('btn-download').onclick = async () => {
    const btn = $('btn-download'); btn.disabled = true; btn.textContent = '만드는 중…';
    try {
      await renderPreview();
      const files = [];
      for (const pg of pages) {
        const blob = await new Promise(res => pg.canvas.toBlob(res, 'image/jpeg', 0.92));
        files.push({ name: pg.file, data: new Uint8Array(await blob.arrayBuffer()) });
      }
      const name = state.product.name.trim() || '상세페이지';
      const reviewer = $('f-reviewer').value.trim();
      const when = new Date().toLocaleString('ko-KR');
      const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      const html = `<!-- ${esc(name)} 상세페이지 · ${esc(brand.name)} · 최종 확인: ${esc(reviewer)} (${esc(when)}) -->\n` +
        `<!-- 사진을 쇼핑몰 이미지 저장소에 올린 뒤, 아래 src 의 파일 이름을 올린 사진 주소로 바꿔 쓰세요. -->\n` +
        `<div style="max-width:1000px;margin:0 auto;">\n` +
        pages.map(pg => `  <img src="${pg.file}" alt="${esc(pg.label)}" style="width:100%;display:block;">`).join('\n') + `\n</div>\n`;
      const log = [`상품명: ${name}`, `쇼핑몰: ${brand.name}`, `최종 확인한 사람: ${reviewer}`, `확인 시각: ${when}`,
        '확인 항목:', ...checks.map(c => `  [v] ${c.parentElement.textContent.trim()}`), '', '그림 순서:', ...pages.map(pg => `  ${pg.file}  ${pg.label}`)].join('\r\n');
      const enc = new TextEncoder();
      files.push({ name: '상세페이지.html', data: enc.encode(html) }, { name: '최종확인기록.txt', data: enc.encode('﻿' + log) });
      const zip = window.makeZip(files);
      const a = document.createElement('a'); a.href = URL.createObjectURL(zip);
      a.download = `${name.replace(/[\\/:*?"<>|]/g, '_')}_상세페이지.zip`; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast('완성본을 내려받았어요.');
    } catch (e) { console.error(e); toast('완성본을 만들지 못했어요: ' + e.message, 5000); }
    btn.textContent = '완성본 내려받기 (ZIP)'; updateReview();
  };

  // ---------- 관리자 로그인 (AI 소개글용) ----------
  function getSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; } }
  async function authCall(grant, body) {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.access_token) throw new Error(d.error_description || d.msg || '로그인하지 못했어요.');
    const s = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + (d.expires_in || 3600) * 1000 };
    localStorage.setItem(SESSION_KEY, JSON.stringify(s)); return s;
  }
  async function token() {
    let s = getSession(); if (!s) return null;
    if (s.expires_at - Date.now() < 60_000) { try { s = await authCall('refresh_token', { refresh_token: s.refresh_token }); } catch { localStorage.removeItem(SESSION_KEY); return null; } }
    return s.access_token;
  }
  function askLogin() {
    return new Promise(resolve => {
      const dlg = $('dlg-login'); $('l-msg').hidden = true; dlg.showModal();
      $('l-go').onclick = async () => {
        try { await authCall('password', { email: $('l-email').value.trim(), password: $('l-pw').value }); dlg.close(); resolve(true); }
        catch (e) { $('l-msg').textContent = '이메일 또는 비밀번호를 확인해 주세요.'; $('l-msg').hidden = false; }
      };
      dlg.onclose = () => resolve(false);
    });
  }

  // ---------- AI 소개글 ----------
  async function smallJpeg(bmp) {
    const s = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }
  $('btn-ai').onclick = async () => {
    const p = state.product;
    if (!p.name.trim() && !p.memo.trim()) { toast('상품명이나 특징 메모를 먼저 적어 주세요.'); return; }
    let t = await token();
    if (!t) { if (!(await askLogin())) return; t = await token(); }
    const btn = $('btn-ai'); btn.disabled = true; $('ai-status').textContent = 'AI 가 쓰는 중… (10~30초)';
    try {
      await prepareBitmaps();
      // 실제 상품 사진(마네킹·원단 → 행거) 최대 3장을 함께 보내 사실대로 쓰게 함. AI 모델컷은 보내지 않음
      const real = [...state.photos.filter(x => x.section === 'detail'), ...state.photos.filter(x => x.section === 'hanger')].slice(0, 3);
      const images = await Promise.all(real.map(x => smallJpeg(bitmaps.get(x.id))));
      const r = await fetch('/api/detail/md-comment', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ brand: brand.name, product: p, images }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 401) localStorage.removeItem(SESSION_KEY);
      if (!r.ok) throw new Error(d.error || `오류 (${r.status})`);
      if (p.mdComment.trim() && !confirm('지금 적힌 소개글을 AI 가 쓴 글로 바꿀까요?')) { $('ai-status').textContent = ''; return; }
      p.mdComment = d.text; $('f-md').value = d.text;
      $('ai-status').textContent = '다 썼어요. 사실과 다른 표현이 없는지 읽어 보고 고쳐 주세요.';
      changed();
    } catch (e) { $('ai-status').textContent = e.message; }
    finally { btn.disabled = false; }
  };

  // ---------- 쇼핑몰 설정 ----------
  const brandFields = { 'b-name': 'name', 'b-accent': 'accent', 'b-sizenote': 'sizeNote', 'b-notice': 'noticeText', 'b-legal': 'legalText' };
  function fillBrand(b) { for (const [id, k] of Object.entries(brandFields)) $(id).value = b[k] || ''; }
  $('btn-brand').onclick = () => { fillBrand(brand); $('dlg-brand').showModal(); };
  $('b-reset').onclick = () => fillBrand(base);
  $('dlg-brand').addEventListener('close', () => {
    if ($('dlg-brand').returnValue !== 'save') return;
    const custom = {}; for (const [id, k] of Object.entries(brandFields)) custom[k] = $(id).value;
    localStorage.setItem(BRAND_KEY, JSON.stringify(custom)); brand = loadBrand(); changed(); toast('쇼핑몰 설정을 저장했어요.');
  });

  // ---------- 새로 시작 / 예시 ----------
  function resetAll(next) {
    for (const b of bitmaps.values()) b.close?.(); bitmaps.clear();
    for (const u of urls.values()) URL.revokeObjectURL(u); urls.clear();
    state = next; checks.forEach(c => (c.checked = false)); fillForm(); changed();
  }
  $('btn-new').onclick = () => { if (confirm('지금 만들던 내용을 모두 지우고 새로 시작할까요?')) resetAll(emptyState()); };
  $('btn-sample').onclick = async () => {
    if ((state.photos.length || state.product.name) && !confirm('지금 내용을 지우고 예시(오색링 가오리 플리츠티)로 채울까요?')) return;
    const s = emptyState(); Object.assign(s.product, JSON.parse(JSON.stringify(SAMPLE.product)));
    resetAll(s);
    toast('예시 사진을 가져오는 중…', 20000);
    const blobs = [];
    for (const u of SAMPLE.images) {
      try { const r = await fetch(`/api/detail/image?url=${encodeURIComponent(u)}`); if (r.ok) blobs.push(await r.blob()); } catch { /* 건너뜀 */ }
    }
    const n = await addBlobs(blobs);
    toast(n ? `예시 사진 ${n}장을 넣었어요. 사진마다 어디에 넣을지 골라 주세요.` : '예시 사진을 가져오지 못했어요. (테스트 사이트에서 다시 해 보세요)', 5000);
  };

  // ---------- 시작 ----------
  (async () => {
    try {
      const saved = await dbGet(`${BRAND_ID}:current`);
      if (saved && saved.product) {
        state = { ...emptyState(), ...saved, product: { ...emptyState().product, ...saved.product } };
        await prepareBitmaps();
      }
    } catch (e) { console.warn('저장된 내용을 못 읽음', e); }
    fillForm(); schedulePreview(); updateReview();
  })();
})();
