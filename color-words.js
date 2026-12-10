// 같은 색을 다른 말로 적은 것 묶기 (2026-11-30 대표님 요청)
//  "확실히 같은 색"만 같은 말로 봄. 뜻이 조금이라도 다르면 다른 색 (예: 그레이 ≠ 연회색, 블루 ≠ 스카이)
//  쓰는 곳: order-ai.js(사입할 상품 목록·쇼핑몰 주문서 올리기), hap-keep.js((킵)), picking.html(재고출고)
const COLOR_SAME = [
    ['블랙', '검정', '검정색', '검은색', '검은', '흑색', 'black', 'blk'],
    ['화이트', '흰색', '하양', '하얀색', '하얀', '백색', 'white', 'wht'],
    ['그레이', '회색', '그래이', 'gray', 'grey'],
    ['네이비', '곤색', '남색', 'navy'],
    ['블루', '파랑', '파란', '파란색', '파랑색', 'blue'],
    ['옐로우', '옐로', '노랑', '노란', '노란색', '노랑색', 'yellow'],
    ['레드', '빨강', '빨간', '빨간색', '빨강색', 'red'],
    ['그린', '초록', '초록색', '녹색', 'green'],
    ['핑크', '분홍', '분홍색', 'pink'],
    ['브라운', '갈색', 'brown'],
    ['퍼플', '보라', '보라색', 'purple'],
    ['오렌지', '주황', '주황색', 'orange'],
    ['베이지', 'beige'],
    ['아이보리', 'ivory'],
    ['카키', 'khaki'],
    ['민트', 'mint'],
    ['차콜', '챠콜', 'charcoal'],
];
const COLOR_KEY = new Map();
COLOR_SAME.forEach(g => g.forEach(w => COLOR_KEY.set(w, g[0])));
const colorNorm = v => String(v ?? '').replace(/\s+/g, '').toLowerCase();
// 같은 색이면 같은 글자로: '검정' → '블랙', '곤색' → '네이비'. 모르는 색은 띄어쓰기·대소문자만 정리
const colorKey = v => { const t = colorNorm(v); return COLOR_KEY.get(t) || t; };
// 상품관리 컬러(color)가 주문 글자(raw: "상품명 / 블랙 / XL" 또는 옵션 칸)에 적혀 있는지
//  "/"·","로 나눈 조각, 띄어쓰기로 나눈 낱말을 하나씩 통째로 비교 ('그레이' 는 '연그레이' 와 다름)
function colorIn(color, raw) {
    const want = colorKey(color);
    if (!want) return true;
    const s = String(raw ?? '');
    const parts = s.split(/[\/,\n]+/).concat(s.split(/[\s\/,:：()\[\]|\n]+/))
        .map(t => t.replace(/^\s*(컬러|색상|색깔|color|colour|옵션|선택)\s*[:：=]?\s*/i, ''))
        .map(colorKey).filter(Boolean);
    if (parts.includes(want)) return true;
    // 띄어 쓴 두 낱말 색 ('다크 그레이') 도 이어 붙여 비교
    const words = s.split(/[\s\/,:：()\[\]|\n]+/).filter(Boolean);
    for (let i = 0; i + 1 < words.length; i++) if (colorKey(words[i] + words[i + 1]) === want) return true;
    return false;
}

// 상품명에서 같은 뜻 다른 표기 묶기 (2026-11-30 대표님 요청): 세트 = SET = 셋
//  '셋' 은 따로 떨어진 낱말일 때만 (셋업·리셋 같은 다른 낱말은 그대로). 'SET' 은 한글 바로 뒤에 붙어도 세트로 봄 (아노락SET)
const nameKey = v => colorNorm(String(v ?? '')
    .replace(/(^|[\s\/,()\[\]+])(\d*)\s*(set|셋|세트)(?=$|[\s\/,()\[\]+])/gi, '$1$2세트')
    .replace(/([가-힣])set(?=$|[\s\/,()\[\]+\d])/gi, '$1세트'));

// 이름이 1~2글자만 다른지 (2026-12-10 대표님): 완전히 같으면 자동, 조금 다르면 "이 재고가 맞나요?"로 셀러에게 물어봄
//  예) 골지브이넥니트 ↔ 골지V넥니트, 골지유넥 ↔ 골지U넥 (브이=V, 유=U 는 한 글자로 봄)
function nameEdit(a, b) {
    const m = a.length, n = b.length;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[n];
}
function nameNear(a, b) {
    const k = v => String(v || '').replace(/브이(?=넥)/g, 'v').replace(/유(?=넥)/g, 'u');
    a = k(a); b = k(b);
    if (!a || !b || a === b) return a === b && !!a;
    const len = Math.min(a.length, b.length);
    if (len < 4) return false;
    return nameEdit(a, b) <= (len >= 8 ? 2 : 1);
}

// 상품관리 상품의 컬러·사이즈 (2026-12-01): 컬러·사이즈 칸이 비어 있고 도매상품명·쇼핑몰상품명에
//  "12번면슬렉스 / 블랙 / M" 처럼 적혀 있으면 그 글자를 컬러·사이즈로 봄
//  (예전엔 칸이 비었다고 모든 컬러·사이즈 주문과 짝지어서, 화이트/M 주문이 블랙/M 상품·재고로 잡혔음)
// 사이즈로 보는 글자: S·M·L·XL·FREE·55·66, '1번·2번' (2026-12-01 대표님 재고 예시 '어니언 레이어드니트 / 블랙 / 2번')
const SIZE_WORD_RE = /^(\d?x{0,3}[sml]|xs|xxs|\d?xl|free|f|프리|프리사이즈|원사이즈|onesize|\d{2,3}(호|cm|mm)?|\d{1,2}번)$/i;
const PRODUCT_SIZE_RE = { test: v => SIZE_WORD_RE.test(String(v).replace(/\(.*\)$/, '')) };
// 상품명 앞부분만: "12번면슬렉스 / 블랙 / M / 1개" → "12번면슬렉스" (컬러·사이즈를 상품명 칸에 같이 적은 재고도 찾게)
const baseName = v => String(v ?? '').split(/\s*\/\s*/)[0].trim();
function productCS(p) {
    if (!p) return { color: '', size: '' };
    if (p.color && p.size) return { color: p.color, size: p.size };
    const texts = [p.wholesale_product].concat((p.mall_names || []).map(n => n && n.name));
    for (const t of texts) {
        const parts = String(t || '').split(/\s*\/\s*/).slice(1).map(x => x.trim()).filter(x => x && !/^\d+\s*개$/.test(x));
        if (!parts.length) continue;
        const size = parts.find(x => PRODUCT_SIZE_RE.test(colorNorm(x)));
        const color = parts.find(x => x !== size);
        return { color: p.color || color || '', size: p.size || size || '' };
    }
    return { color: p.color || '', size: p.size || '' };
}

// 사이즈 같은 말 (2026-12-01 점검): FREE=F=프리, XXL=2XL, XXXL=3XL. 'M(55-66)' 처럼 괄호가 붙은 사이즈는 괄호 앞(M)으로도 비교
const sizeKey = v => {
    const t = colorNorm(v).replace(/사이즈$/, '');
    if (/^(free|f|프리|원|one|onesize|원사이즈|프리사이즈)$/.test(t)) return 'free';
    const m = t.match(/^(x{2,4})l$/);
    return m ? m[1].length + 'xl' : t;
};
// 상품관리 사이즈(size)가 주문 낱말(tokens: sizeKey 로 정리한 것)에 있는지
const sizeIn = (size, tokens) => tokens.includes(sizeKey(size)) || tokens.includes(sizeKey(String(size ?? '').replace(/\s*\(.*\)\s*$/, '')));

// =====================================================================
// 재고 일치 등급 (2026-12-10 대표님 요청): 주문 상품 ↔ 상품관리 상품이 같은 물건인지 3단계로 판단
//   'sure'  확실      : 상품명(또는 도매처·도매상품명)이 똑같고 컬러·사이즈도 같음 → 자동 연결
//   'check' 확인 필요 : 상품명이 비슷하기만 함, 또는 컬러·사이즈를 읽어내지 못함 → 사람이 확인
//   'diff'  다른 상품 : 컬러나 사이즈가 서로 다르게 적혀 있음 → 연결하지 않음
//  글자 모양만 다른 것은 같게 봄: "색상=네이비, 사이즈=L" = "네이비, L" = 컬러 칸 "네이비 L",
//  전각 쉼표·괄호, "L(90-95)"·"100(3XL)" 같은 괄호 사이즈, "3.진청" = "3진청", 검정 = 블랙, F = FREE
// =====================================================================
const GRADE_LABEL_RE = /[가-힣a-z]*(컬러|색상|색깔|colour|color|사이즈|size|선택|길이|기장|옵션)\s*[:：=]\s*/gi;
const GRADE_LEN = new Map([['숏', '숏'], ['short', '숏'], ['롱', '롱'], ['long', '롱'], ['기본', '기본'], ['베이직', '기본'], ['basic', '기본']]);
const gradeClean = v => String(v ?? '').replace(/，/g, ',').replace(/（/g, '(').replace(/）/g, ')').replace(/\((합|킵)\)/g, '').trim();
// 상품명 통째 비교용: 옵션 머리글자(색상=·사이즈=)와 맨 뒤 "1개"는 떼고 비교
const gradeFullKey = v => nameKey(gradeClean(v).replace(GRADE_LABEL_RE, '').replace(/[\/,]?\s*\d+\s*개\s*$/, '')).replace(/[\/,()\[\]:.]/g, '');
// 상품명 앞부분: "/" · "(색상" · "색상=" 앞까지
const gradeBase = v => gradeClean(v).split(/\s*\/\s*|\s*\(\s*(?:컬러|색상|색깔)|(?:컬러|색상|색깔|사이즈)\s*[:：=]/i)[0].trim();
const gradeBaseKey = v => nameKey(gradeBase(v)).replace(/[,()\[\]:.]/g, '');
// 컬러 비교용 글자: 같은 색 다른 말은 같게, 앞 번호("3.진청"의 3.)와 점은 떼고
const gradeColorKey = v => colorKey(colorNorm(v).replace(/[.\-_·]/g, '').replace(/^\d+(?=[가-힣a-z])/, ''));
const gradeIsSize = t => SIZE_WORD_RE.test(t);
// 글자 뭉치 → 낱말. 한글과 영문·숫자가 붙어 있으면 떼어 줌 ("L숏" → L, 숏 / "스커트M" → 스커트, M / "L1개" → L)
function gradeTokens(text) {
    return gradeClean(text).replace(GRADE_LABEL_RE, ' ').split(/[\s\/,:()\[\]|=]+/).filter(Boolean)
        .map(t => t.replace(/\d+개$/, '')).filter(Boolean)
        .flatMap(t => [t].concat(t.split(/(?<=[가-힣])(?=[a-z0-9])|(?<=[a-z0-9])(?=[가-힣])/i)))
        .filter((t, i, a) => t && a.indexOf(t) === i);
}
// 상품관리 상품의 컬러·사이즈·길이. 컬러 칸에 "네이비 L"·"그레이M기본"처럼 합쳐 적은 것도 나눠 읽음
function gradeProductCS(p) {
    let color = String(p.color ?? '').trim(), size = String(p.size ?? '').trim();
    let extra = '';
    if (color && !size) {
        const words = gradeClean(color).split(/[\s,]+/).filter(Boolean);
        const sz = words.filter(w => gradeIsSize(sizeKey(w.replace(/\(.*\)$/, ''))) || GRADE_LEN.has(colorNorm(w)));
        if (words.length > 1 && sz.length && sz.length < words.length) {
            color = words.filter(w => !sz.includes(w)).join(' ');
            size = sz.join(' ');
        } else {
            const m = gradeClean(color).match(/^(.*[가-힣])\(?(숏|롱|기본)?\)?(\d?x{0,3}[sml]|free|f)\(?([가-힣]*)\)?$/i);
            if (m && m[1].length > 1) { color = m[1]; size = m[3]; extra = (m[2] || '') + ' ' + m[4]; }
        }
    }
    const st = gradeTokens(size + ' ' + extra).map(colorNorm);
    let sizes = st.map(sizeKey).filter(gradeIsSize), lens = st.map(t => GRADE_LEN.get(t)).filter(Boolean);
    // 컬러·사이즈 칸이 비어 있으면 상품명 뒤에 적힌 옵션("/ 색상=블랙, 사이즈=M")에서 읽음
    if (!color || !size) {
        for (const t of (p.mall_names || []).map(n => n && n.name).concat([p.wholesale_product])) {
            const d = gradeOrderOpt({ product: t });
            if (!d.hasOpt) continue;
            if (!color && d.color) color = d.color;
            if (!size && d.sizes.length) { size = d.sizeText; sizes = d.sizes; lens = lens.concat(d.lens); }
            break;
        }
    }
    return { color, size, sizes: sizes.filter((t, i, a) => a.indexOf(t) === i), lens };
}
// 주문에 적힌 옵션 (상품명 뒷부분 + 옵션 칸): 컬러 후보·사이즈·길이
function gradeOrderOpt(o) {
    const full = gradeClean(o.product), base = gradeBase(o.product);
    const optText = full.slice(full.indexOf(base) + base.length) + ' / ' + gradeClean(o.option);
    const labeled = [];
    optText.replace(/(?:컬러|색상|색깔|colour|color)\s*[:：=]\s*([^\/,()\[\]|]+)/gi, (_, v) => { labeled.push(v.trim()); return ''; });
    const tokens = gradeTokens(optText).map(colorNorm);
    const parts = optText.replace(GRADE_LABEL_RE, '').split(/[\/,()\[\]|]+/).map(t => t.replace(/\d+\s*개\s*$/, '').trim()).filter(Boolean);
    const words = gradeClean(optText).replace(GRADE_LABEL_RE, ' ').split(/[\s\/,:()\[\]|=]+/).filter(Boolean);
    const pairs = words.slice(0, -1).map((w, i) => w + words[i + 1]);
    // 컬러로 보이는 글자 하나: 색상= 으로 적은 것 → 사이즈가 적힌 조각("네이비, L")의 사이즈 아닌 부분 → 아는 색 이름
    const isOpt = t => { const k = colorNorm(t); return gradeIsSize(sizeKey(k.replace(/\(.*\)$/, ''))) || GRADE_LEN.has(k) || /^\d+$/.test(k); };
    const segs = optText.split('/').map(seg => seg.replace(GRADE_LABEL_RE, '').split(/[,()\[\]|]+/).map(t => t.replace(/\d+\s*개\s*$/, '').trim()).filter(Boolean)).filter(seg => seg.length);
    const withSize = segs.find(seg => seg.some(isOpt) && seg.some(t => !isOpt(t)));
    const known = tokens.find(t => COLOR_KEY.has(gradeColorKey(t)));
    // "/ 크림 / 2번" 처럼 조각마다 나눠 적은 것: 사이즈 바로 앞 조각, 조각이 하나뿐이면 그 조각
    const flat = segs.flat(), si = flat.findIndex(isOpt);
    const beforeSize = si > 0 && !isOpt(flat[si - 1]) ? flat[si - 1] : '';
    const only = flat.filter(t => !isOpt(t)).length === 1 ? flat.find(t => !isOpt(t)) : '';
    const color = labeled[0] || (withSize ? withSize.find(t => !isOpt(t)) : '') || beforeSize || known || only || '';
    const sizeToks = tokens.filter(t => gradeIsSize(sizeKey(t)) || GRADE_LEN.has(t));
    return {
        color,
        sizeText: sizeToks.join(' ').toUpperCase(),
        hasOpt: tokens.length > 0,
        colorKeys: labeled.concat(parts, words, pairs, tokens).map(gradeColorKey).filter(Boolean),
        // 주문이 컬러를 분명히 적었는지: 색상= 으로 적었거나, 아는 색 이름이 낱말로 있음
        saysColor: !!color,
        sizes: tokens.map(sizeKey).filter(gradeIsSize),
        lens: tokens.map(t => GRADE_LEN.get(t)).filter(Boolean),
    };
}
// 주문 1건 ↔ 상품 1개. o: { product, option, wholesale_company, wholesale_product }
//  결과: { grade: 'sure'|'check'|'diff'|'', name: 'exact'|'similar', reason }
function stockGrade(o, p, opt) {
    opt = opt || gradeOrderOpt(o);
    const full = gradeFullKey(o.product), base = gradeBaseKey(o.product);
    const malls = (p.mall_names || []).map(n => n && n.name).filter(Boolean);
    const wp = gradeBaseKey(p.wholesale_product);
    let name = '', near = false;
    if (malls.some(n => gradeFullKey(n) === full || (base && gradeBaseKey(n) === base)) || (base && wp === base)) name = 'exact';
    else if (o.wholesale_product && wp && wp === gradeBaseKey(o.wholesale_product)
        && (!o.wholesale_company || colorNorm(p.wholesale_company) === colorNorm(o.wholesale_company))) name = 'exact';
    else if (base.length >= 2 && malls.some(n => { const k = gradeBaseKey(n); return k.length >= 2 && (base.includes(k) || k.includes(base)); })) name = 'similar';
    // 도매처가 같고 도매상품명이 서로 들어 있거나 1~2글자만 다르면 비슷한 상품 → 사람이 확인 (2026-12-10)
    else if (o.wholesale_product && o.wholesale_company && wp.length >= 2 && colorNorm(p.wholesale_company) === colorNorm(o.wholesale_company)
        && (() => { const k = gradeBaseKey(o.wholesale_product); return k.length >= 2 && (wp.includes(k) || k.includes(wp) || nameNear(k, wp)); })()) { name = 'similar'; near = true; }
    // 쇼핑몰상품명이 1~2글자만 다름 → 사람이 확인
    else if (base.length >= 4 && malls.some(n => nameNear(gradeBaseKey(n), base))) { name = 'similar'; near = true; }
    const cs = gradeProductCS(p);
    // "플라워 니트 검정 F" 처럼 상품명 뒤에 컬러·사이즈를 띄어쓰기로 이어 적은 주문: 뒤에 붙은 낱말이 모두 컬러·사이즈면 같은 상품명으로 봄
    if (name !== 'exact') {
        const words = gradeBase(o.product).split(/\s+/).filter(Boolean);
        const keys = malls.map(gradeBaseKey).concat([wp]).filter(k => k.length >= 2);
        const want = gradeColorKey(cs.color);
        const optWord = w => { const k = colorNorm(w); return gradeIsSize(sizeKey(k.replace(/\(.*\)$/, ''))) || GRADE_LEN.has(k) || COLOR_KEY.has(gradeColorKey(w)) || (want && gradeColorKey(w) === want); };
        for (let i = 1; i < words.length; i++) {
            if (!keys.includes(gradeBaseKey(words.slice(0, i).join(' ')))) continue;
            const tail = words.slice(i);
            if (!tail.every((w, j) => optWord(w) || (want && (gradeColorKey(w + (tail[j + 1] || '')) === want || gradeColorKey((tail[j - 1] || '') + w) === want)))) continue;
            const full0 = gradeClean(o.product), base0 = gradeBase(o.product);
            name = 'exact';
            opt = gradeOrderOpt({ product: words.slice(0, i).join(' ') + ' / ' + tail.join(' ') + full0.slice(full0.indexOf(base0) + base0.length), option: o.option });
            break;
        }
    }
    if (!name) return { grade: '', name, reason: '' };
    const why = [];
    let unknown = false, differ = false, fuzzy = false;
    if (cs.color) {
        const want = gradeColorKey(cs.color);
        if (opt.colorKeys.includes(want)) { /* 같음 */ }
        // "리우리우블랙"처럼 상품명과 컬러가 붙어 있으면 같은지 다른지 알 수 없음 → 사람이 확인
        else if (opt.colorKeys.some(k => k.length > want.length && k.endsWith(want))) { unknown = true; fuzzy = true; why.push(`컬러 확인 (재고 ${cs.color})`); }
        else if (opt.saysColor) { differ = true; why.push(`컬러 다름 (재고 ${cs.color})`); }
        else { unknown = true; why.push(opt.hasOpt ? `주문에 컬러가 없음 (재고 ${cs.color})` : '주문에 컬러·사이즈가 없음'); }
    }
    if (cs.sizes.length) {
        if (opt.sizes.some(t => cs.sizes.includes(t))) { /* 같음 */ }
        else if (opt.sizes.length) { differ = true; why.push(`사이즈 다름 (재고 ${cs.size})`); }
        else if (cs.sizes.length === 1 && cs.sizes[0] === 'free') { /* 프리사이즈 하나뿐인 상품: 주문에 사이즈를 안 적어도 같음 */ }
        else { unknown = true; why.push(opt.hasOpt ? `주문에 사이즈가 없음 (재고 ${cs.size})` : '주문에 컬러·사이즈가 없음'); }
    } else if (cs.size && opt.hasOpt && !gradeTokens(cs.size).map(colorNorm).some(t => opt.colorKeys.includes(gradeColorKey(t)))) {
        unknown = true; fuzzy = true; why.push(`사이즈 확인 (재고 ${cs.size})`);
    }
    if (cs.lens.length && opt.lens.length && !opt.lens.some(t => cs.lens.includes(t))) { differ = true; why.push(`길이 다름 (재고 ${cs.size})`); }
    if (differ) return { grade: 'diff', name, reason: why.filter(w => /다름/.test(w)).join(' · ') };
    if (name === 'similar') return { grade: 'check', name, reason: [near ? '상품명이 조금 다름' : '상품명이 비슷함'].concat(why).join(' · ') };
    if (!cs.color && !cs.size && opt.hasOpt) return { grade: 'check', name, reason: '재고표에 컬러·사이즈가 없음', missing: true };
    if (unknown) return { grade: 'check', name, reason: why.filter((w, i, a) => a.indexOf(w) === i).join(' · '), missing: !fuzzy };
    return { grade: 'sure', name, reason: '' };
}
const GRADE_SINGLE_OK = true;
// 주문 1건 ↔ 그 업체 상품들. 결과: { grade, product(확실할 때만), candidates: [{ product, grade, reason }], reason }
function stockMatch(o, products) {
    const opt = gradeOrderOpt(o);
    const all = products.map(p => ({ product: p, ...stockGrade(o, p, opt) })).filter(x => x.grade);
    const sure = all.filter(x => x.grade === 'sure'), check = all.filter(x => x.grade === 'check'), diff = all.filter(x => x.grade === 'diff');
    if (sure.length === 1) return { grade: 'sure', product: sure[0].product, candidates: sure, reason: '' };
    if (sure.length > 1) {
        const full = gradeFullKey(o.product);
        const same = sure.filter(x => (x.product.mall_names || []).some(n => n && gradeFullKey(n.name) === full));
        if (same.length === 1) return { grade: 'sure', product: same[0].product, candidates: same, reason: '' };
        return { grade: 'check', candidates: sure.concat(check), reason: '같은 조건의 재고가 여러 개' };
    }
    // 주문(또는 재고표)에 컬러·사이즈가 안 적혀 있을 뿐이고, 상품명이 똑같은 재고가 하나뿐이면 그 재고 (예전과 같은 동작).
    //  false 로 바꾸면 이런 주문도 모두 '확인 필요'로 물어봄
    const exact = all.filter(x => x.name === 'exact' && x.grade !== 'diff');
    if (GRADE_SINGLE_OK && exact.length === 1 && exact[0].missing && !check.some(x => x !== exact[0] && x.name === 'exact'))
        return { grade: 'sure', product: exact[0].product, candidates: exact, reason: '', single: true };
    if (check.length) return { grade: 'check', candidates: check, reason: check.length === 1 ? check[0].reason : '확인이 필요한 재고가 여러 개' };
    if (diff.length) return { grade: 'diff', candidates: diff, reason: diff.length === 1 ? diff[0].reason : '컬러·사이즈가 맞는 재고가 없음' };
    return { grade: '', candidates: [], reason: '' };
}
