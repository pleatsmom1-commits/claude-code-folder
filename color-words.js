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
