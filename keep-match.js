// =====================================================================
// 주문 상품명 → 재고(상품관리) 상품 찾기 · 재고출고 화면(picking.html)과 관리자 엑셀 '킵출고리스트'가 같이 씁니다.
//   1) 관리자가 직접 연결한 이름(product_aliases)  2) 상품코드  3) 쇼핑몰상품명  4) 도매처·도매상품명  5) 쇼핑몰상품명이 들어 있음
//   여러 개면 주문 상품명에 들어 있는 컬러·사이즈로 좁힙니다.  (color-words.js, company-unify.js 필요)
//   결과: { product, how: '지정'(직접 연결) | '상품코드' | '자동' } 또는 { candidates: [...] }
// =====================================================================
const keepNorm = v => String(v ?? '').replace(/\s+/g, '').toLowerCase();
const keepStrip = v => String(v ?? '').replace(/\((합|킵)\)/g, '').trim();
function keepMatchOrder(o, ctx) {
    const { products, byId, aliases } = ctx;
    const norm = keepNorm;
    const main = v => (window.COMPANY_UNIFY ? COMPANY_UNIFY.main(v) : v);
    const company = norm(main(o.seller_company));
    // (합)·(킵) 표시는 빼고 비교 (상품명 앞에 (킵)이 붙어도 같은 상품으로 찾음)
    const text = norm(String(o.product || '').replace(/\((합|킵)\)/g, ''));
    const alias = aliases.get(company + '|' + norm(o.product)) || aliases.get(company + '|' + text);
    if (alias && byId.has(alias.product_id)) return { product: byId.get(alias.product_id), how: '지정' };
    const mine = products.filter(p => norm(p.company) === company);
    const code = (String(o.product || '').toUpperCase().match(/P\d{6}/) || [])[0];
    if (code) { const p = mine.find(x => x.code === code); if (p) return { product: p, how: '상품코드' }; }
    // 주문에 적힌 컬러·사이즈와 다른 상품은 빼기 (2026-11-30: 상품이 하나뿐이면 블랙/XL 주문도 '블랙 L' 로 잡히던 문제)
    //  사이즈는 글자 통째로 비교 ('XL' 안의 'L' 로 잡히지 않게). 주문에 옵션 글자가 없으면 확인하지 않음
    const sizeKey = v => { const t = norm(v).replace(/사이즈$/, ''); return /^(free|f|프리|원|one)$/.test(t) ? 'free' : t; };
    const SIZE_RE = SIZE_WORD_RE;   // color-words.js
    const raw = String(o.product || '').replace(/\((합|킵)\)/g, '');
    const hasOpt = /[\/,]/.test(raw.replace(/\/\s*\d+\s*개\s*$/, ''));
    const tokens = raw.split(/[\s\/,:：()\[\]|]+/).map(sizeKey).filter(Boolean);
    const sizes = tokens.filter(t => SIZE_RE.test(t));
    const variantOk = x => { if (!hasOpt) return true; const p = productCS(x); return (!p.color || colorIn(p.color, raw)) && (!p.size || !sizes.length || tokens.includes(sizeKey(p.size))); };
    const nameText = nameKey(raw);
    const narrow = list => {
        list = list.filter(variantOk);
        if (list.length <= 1) return list;
        // 컬러가 주문 상품명에 들어 있는 것만 → 그다음 사이즈 (주문서에 사이즈가 없으면 컬러만으로)
        for (const f of ['color', 'size']) {
            const hit = list.filter(x => { const v = productCS(x)[f]; return v && (f === 'size' ? tokens.includes(sizeKey(v)) : colorIn(v, raw)); });
            if (hit.length) list = hit;
        }
        return list;
    };
    // 상품명 앞부분끼리: 상품명 칸에 '상품 / 컬러 / 사이즈 / 1개' 를 통째로 적은 재고, 쇼핑몰상품명 없이 도매상품명만 적은 재고도 찾음 (2026-12-01)
    const baseText = nameKey(baseName(raw)), bkey = v => nameKey(baseName(v));
    const steps = [
        mine.filter(p => (p.mall_names || []).some(n => nameKey(n.name) === nameText)),   // 세트·SET·셋은 같은 말로 (color-words.js)
        mine.filter(p => (p.mall_names || []).some(n => bkey(n.name) === baseText)),
        mine.filter(p => bkey(p.wholesale_product) === baseText),
        o.wholesale_product ? mine.filter(p => bkey(p.wholesale_product) === bkey(o.wholesale_product)
            && (!o.wholesale_company || norm(p.wholesale_company) === norm(o.wholesale_company))) : [],
        mine.filter(p => (p.mall_names || []).some(n => nameKey(n.name) && (nameText.includes(nameKey(n.name)) || nameKey(n.name).includes(nameText)))),
    ];
    for (const s of steps) {
        const list = narrow(s);
        if (list.length === 1) return { product: list[0], how: '자동' };
        if (list.length > 1) return { candidates: list };
    }
    return { candidates: [] };
}

// 관리자 엑셀용: 상품·재고·직접 연결 이름을 한 번에 불러옴
async function keepMatchLoad(client) {
    const all = async build => {
        let out = [];
        for (let from = 0; ; from += 1000) {
            const { data, error } = await build().range(from, from + 999);
            if (error) throw error;
            out = out.concat(data || []);
            if (!data || data.length < 1000) break;
        }
        return out;
    };
    if (window.COMPANY_UNIFY) await COMPANY_UNIFY.load(client);
    const [products, inventory, al] = await Promise.all([
        all(() => client.from('products').select('*').is('deleted_at', null).order('id')),
        all(() => client.from('inventory').select('*').order('product_id')),
        all(() => client.from('product_aliases').select('*').order('id')),
    ]);
    return {
        products, byId: new Map(products.map(p => [p.id, p])), inv: new Map(inventory.map(r => [r.product_id, r])),
        aliases: new Map(al.map(r => [keepNorm(r.company) + '|' + keepNorm(r.alias), r])),
    };
}
