// =====================================================================
// 상세페이지 그림 만들기
//  - 입력한 정보와 사진으로 정해진 순서(틀)대로 그림(가로 1000px)을 차례로 만듭니다.
//    1. MD COMMENT  2. SIZE·비침·원산지  3. 컬러별 AI 모델컷  4. 마네킹·원단 확대컷
//    5. 행거 전체 컬러컷  6. 안내사항(AI 이미지 안내)  7. LEGAL NOTICE
//  - 미리보기와 완성본(내려받기)이 같은 함수로 그려지므로, 보이는 그대로 받아집니다.
//  - AI 모델컷에는 "AI 생성 이미지" 표시를 자동으로 넣습니다 (AI 기본법 표시 의무 대비).
// =====================================================================
(function () {
  const W = 1000;
  const FONT = "'Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR','Noto Sans CJK KR','WenQuanYi Zen Hei',sans-serif";
  const INK = '#2f2a26', SUB = '#7a716a', LINE = '#e6dfd8', SOFT = '#f7f3ef';
  const SHEER_LEVELS = ['없음', '약간', '보통', '많음'];

  const font = (size, weight = 400) => `${weight} ${size}px ${FONT}`;
  function spacing(ctx, px) { if ('letterSpacing' in ctx) ctx.letterSpacing = `${px}px`; }

  // 글을 주어진 너비에 맞게 줄바꿈 (한글은 띄어쓰기 단위, 너무 긴 낱말은 글자 단위)
  function wrap(ctx, text, maxW) {
    const out = [];
    for (const para of String(text || '').split('\n')) {
      if (!para.trim()) { out.push(''); continue; }
      let line = '';
      for (const word of para.split(/(\s+)/)) {
        const tryLine = line + word;
        if (ctx.measureText(tryLine).width <= maxW) { line = tryLine; continue; }
        if (line.trim()) { out.push(line.trim()); line = ''; }
        let w = word.trimStart();
        while (ctx.measureText(w).width > maxW) {
          let i = 1; while (i < w.length && ctx.measureText(w.slice(0, i + 1)).width <= maxW) i++;
          out.push(w.slice(0, i)); w = w.slice(i);
        }
        line = w;
      }
      if (line.trim()) out.push(line.trim());
    }
    return out;
  }

  // 높이를 먼저 재고(measure) 그 높이로 캔버스를 만들어 다시 그림
  function page(draw) {
    const probe = document.createElement('canvas').getContext('2d');
    const h = Math.ceil(draw(probe, true));
    const c = document.createElement('canvas'); c.width = W; c.height = Math.max(1, h);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, c.height);
    draw(ctx, false);
    return c;
  }

  function title(ctx, y, en, ko, accent, dry) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    if (!dry) {
      ctx.fillStyle = accent; ctx.font = font(30, 600); spacing(ctx, 8);
      ctx.fillText(en, W / 2, y + 30); spacing(ctx, 0);
      ctx.fillStyle = accent; ctx.fillRect(W / 2 - 20, y + 52, 40, 2);
      if (ko) { ctx.fillStyle = INK; ctx.font = font(24, 500); ctx.fillText(ko, W / 2, y + 96); }
    }
    return y + (ko ? 110 : 60);
  }

  function mdCommentPage(p, brand) {
    return page((ctx, dry) => {
      let y = title(ctx, 100, 'MD COMMENT', '', brand.accent, dry) + 40;
      if (p.name) {
        ctx.font = font(32, 700); ctx.textAlign = 'center';
        for (const l of wrap(ctx, p.name, 820)) { if (!dry) { ctx.fillStyle = INK; ctx.fillText(l, W / 2, y + 32); } y += 48; }
        y += 30;
      }
      ctx.font = font(24); ctx.textAlign = 'center';
      const lines = wrap(ctx, p.mdComment || '(MD COMMENT 를 적거나 [AI로 쓰기]를 눌러 주세요)', 780);
      for (const l of lines) { if (!dry && l) { ctx.fillStyle = p.mdComment ? '#4a433d' : '#b9b0a8'; ctx.fillText(l, W / 2, y + 26); } y += l ? 46 : 24; }
      return y + 110;
    });
  }

  function sizePage(p, brand) {
    const keys = (p.sizeKeys || brand.sizeKeys).filter(Boolean);
    const rows = (p.sizes || []).filter(r => keys.some(k => String(r.values?.[k] ?? '').trim()));
    return page((ctx, dry) => {
      let y = title(ctx, 100, 'SIZE', '', brand.accent, dry) + 40;
      const cols = ['사이즈', ...keys]; const x0 = 80, tw = W - 160, cw = tw / cols.length, rh = 72;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (!dry) {
        ctx.fillStyle = SOFT; ctx.fillRect(x0, y, tw, rh);
        ctx.font = font(22, 600); ctx.fillStyle = INK;
        cols.forEach((c, i) => ctx.fillText(c, x0 + cw * i + cw / 2, y + rh / 2));
        ctx.fillStyle = INK; ctx.fillRect(x0, y, tw, 2);
      }
      y += rh;
      const list = rows.length ? rows : [{ label: 'FREE', values: {} }];
      for (const r of list) {
        if (!dry) {
          ctx.fillStyle = LINE; ctx.fillRect(x0, y, tw, 1);
          ctx.font = font(22, 600); ctx.fillStyle = INK; ctx.fillText(r.label || 'FREE', x0 + cw / 2, y + rh / 2);
          ctx.font = font(24); ctx.fillStyle = '#4a433d';
          keys.forEach((k, i) => ctx.fillText(String(r.values?.[k] ?? '').trim() || '-', x0 + cw * (i + 1) + cw / 2, y + rh / 2));
        }
        y += rh;
      }
      if (!dry) { ctx.fillStyle = LINE; ctx.fillRect(x0, y, tw, 1); }
      y += 22;
      ctx.textBaseline = 'alphabetic'; ctx.font = font(18); ctx.textAlign = 'left';
      for (const l of wrap(ctx, '* ' + (brand.sizeNote || ''), tw)) { if (!dry) { ctx.fillStyle = SUB; ctx.fillText(l, x0, y + 18); } y += 30; }
      y += 50;

      // 비침 · 추천 · 원산지
      const info = [];
      info.push({ k: '비침', sheer: true });
      if (p.fit) info.push({ k: '추천', v: p.fit });
      if (p.origin) info.push({ k: '원산지', v: p.origin });
      for (const it of info) {
        const rowH = it.sheer && p.sheerNote ? 112 : 76;
        if (!dry) {
          ctx.fillStyle = LINE; ctx.fillRect(x0, y, tw, 1);
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.font = font(22, 600); ctx.fillStyle = INK; ctx.fillText(it.k, x0 + 20, y + 38);
          if (it.sheer) {
            SHEER_LEVELS.forEach((lv, i) => {
              const cx = x0 + 230 + i * 150; const on = lv === p.sheer;
              ctx.beginPath(); ctx.arc(cx, y + 38, 9, 0, Math.PI * 2);
              ctx.fillStyle = on ? brand.accent : '#fff'; ctx.fill();
              ctx.strokeStyle = on ? brand.accent : '#cfc6be'; ctx.lineWidth = 2; ctx.stroke();
              ctx.font = font(22, on ? 700 : 400); ctx.fillStyle = on ? INK : '#a59b93'; ctx.fillText(lv, cx + 20, y + 39);
            });
            if (p.sheerNote) { ctx.font = font(19); ctx.fillStyle = SUB; ctx.fillText(p.sheerNote.slice(0, 60), x0 + 220, y + 84); }
          } else {
            ctx.font = font(22); ctx.fillStyle = '#4a433d'; ctx.fillText(it.v, x0 + 220, y + 39);
          }
        }
        y += rowH;
      }
      if (!dry) { ctx.fillStyle = LINE; ctx.fillRect(x0, y, tw, 1); }
      return y + 100;
    });
  }

  function stripPage(en, ko, brand) {
    return page((ctx, dry) => title(ctx, 70, en, ko, brand.accent, dry) + 50);
  }

  function photoPage(bitmap, badge) {
    const h = Math.round(bitmap.height * (W / bitmap.width));
    const c = document.createElement('canvas'); c.width = W; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, h);
    ctx.drawImage(bitmap, 0, 0, W, h);
    if (badge) {
      ctx.font = font(20, 600); const tw = ctx.measureText(badge).width;
      const bw = tw + 32, bh = 40, bx = W - bw - 24, by = h - bh - 24;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 20) : ctx.rect(bx, by, bw, bh); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(badge, bx + bw / 2, by + bh / 2 + 1);
    }
    return c;
  }

  function textBoxPage(en, text, brand) {
    return page((ctx, dry) => {
      let y = title(ctx, 90, en, '', brand.accent, dry) + 40;
      const x0 = 110, bw = W - 220;
      ctx.font = font(22); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      const lines = wrap(ctx, text, bw - 80);
      const boxH = lines.length * 42 + 70;
      if (!dry) {
        ctx.fillStyle = SOFT; ctx.fillRect(x0, y, bw, boxH);
        ctx.fillStyle = '#4a433d';
        lines.forEach((l, i) => ctx.fillText(l, W / 2, y + 35 + 28 + i * 42));
      }
      return y + boxH + 90;
    });
  }

  // 사진 묶기: 모델컷은 컬러 목록 순서대로 묶고, 목록에 없는 색은 뒤에 붙임
  function groupModels(photos, colors) {
    const models = photos.filter(ph => ph.section === 'model');
    const order = [...colors.filter(Boolean)];
    for (const m of models) if (m.color && !order.includes(m.color)) order.push(m.color);
    const groups = order.map(c => ({ color: c, items: models.filter(m => m.color === c) })).filter(g => g.items.length);
    const noColor = models.filter(m => !m.color);
    if (noColor.length) groups.push({ color: '', items: noColor });
    return groups;
  }

  // 결과: [{ file, label, canvas }]
  window.buildDetailPages = async function (state, brand, getBitmap) {
    const p = state.product; const out = []; let n = 0;
    const push = (slug, label, canvas) => { n++; out.push({ file: `${String(n).padStart(2, '0')}_${slug}.jpg`, label, canvas }); };
    const b = { ...brand, legalText: (brand.legalText || '').replaceAll('{name}', brand.name || '') };

    push('md_comment', 'MD COMMENT', mdCommentPage(p, b));
    push('size', 'SIZE · 비침 · 원산지', sizePage(p, b));

    const groups = groupModels(state.photos, p.colors || []);
    groups.forEach((g, gi) => {
      push(`color${gi + 1}`, `컬러 제목: ${g.color || '컬러 미지정'}`, stripPage('COLOR', g.color || '', b));
      g.items.forEach((ph, i) => push(`model_c${gi + 1}_${i + 1}`, `AI 모델컷 ${g.color} ${i + 1}`, photoPage(getBitmap(ph), b.aiBadge)));
    });

    const details = state.photos.filter(ph => ph.section === 'detail');
    if (details.length) {
      push('detail_title', '제목: DETAIL', stripPage('DETAIL', '마네킹 · 원단 확대', b));
      details.forEach((ph, i) => push(`detail_${i + 1}`, `마네킹·원단 ${i + 1}`, photoPage(getBitmap(ph), ph.isAi ? b.aiBadge : '')));
    }
    const hangers = state.photos.filter(ph => ph.section === 'hanger');
    if (hangers.length) {
      push('allcolor_title', '제목: ALL COLOR', stripPage('ALL COLOR', (p.colors || []).filter(Boolean).join(' · '), b));
      hangers.forEach((ph, i) => push(`allcolor_${i + 1}`, `행거 컬러컷 ${i + 1}`, photoPage(getBitmap(ph), ph.isAi ? b.aiBadge : '')));
    }
    const hasAi = state.photos.some(ph => ph.section !== 'none' && (ph.section === 'model' || ph.isAi));
    if (hasAi || b.noticeAlways) push('notice', '안내사항 (AI 이미지 안내)', textBoxPage('NOTICE', b.noticeText, b));
    push('legal_notice', 'LEGAL NOTICE', textBoxPage('LEGAL NOTICE', b.legalText, b));
    return out;
  };
})();
