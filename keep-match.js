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
    // 일치 등급 (color-words.js stockMatch, 2026-12-10): 확실할 때만 자동. 비슷하기만 하거나 컬러·사이즈를 못 읽으면 후보로 보여 주고,
    //  컬러·사이즈가 다르게 적힌 재고는 연결하지 않음
    const raw = String(o.product || '').replace(/\((합|킵)\)/g, '');
    const g = stockMatch({ product: raw, option: '', wholesale_company: o.wholesale_company, wholesale_product: o.wholesale_product }, mine);
    if (g.grade === 'sure') return { product: g.product, how: '자동' };
    if (g.grade === 'check') return { candidates: g.candidates.map(c => c.product), graded: g.candidates, reason: g.reason, grade: 'check' };
    return { candidates: [], graded: g.candidates, reason: g.reason, grade: g.grade };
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
