// =====================================================================
// (합) 합배송 · (킵) 재고에서 출고 표시 (2026-11-20 대표님 요청)
//  - 셀러가 상품명에 (합)/(킵)을 이미 적었으면 그대로 둡니다. (두 번 붙이지 않음)
//  - (킵): 맡긴 재고(상품화 재고)가 있는 상품은 접수할 때 (킵)을 넣을지 셀러에게 묻습니다(예/아니요).
//          재고가 모자라면 위쪽 줄(먼저 적은 주문)부터 재고를 씁니다.
//          아직 출고 안 된 내 (킵) 주문이 잡아 둔 수량은 빼고 계산합니다.
//  - (합): 같은 받는분(이름·연락처·주소) 주문이 2건 이상인데 (합)이 없을 때만 체크칸으로 물어봅니다.
//  쓰는 곳: 우리 양식 엑셀 올리기(확인표), 쇼핑몰 주문서 그대로 올리기(order-ai.js), 단건 접수
//  order-ai.js 의 aiOrder.products / aiOrder.stock / aiMatch / aiNorm / aiEsc 를 같이 씁니다.
// =====================================================================
const HK_HAP = /\(합\)/;
const HK_KEEP = /\(킵\)/;
const hkStrip = s => String(s || '').replace(/\((합|킵)\)/g, '').trim();
// 상품명 앞에 표시 붙이기: 이미 있으면 그대로. 둘 다 붙이면 (합)(킵)상품명
function hkMark(text, hap, keep) {
    const t = String(text || '').trim();
    const lead = t.match(/^((?:\((?:합|킵)\))*)/)[1];
    const rest = t.slice(lead.length);
    const h = (hap || HK_HAP.test(lead)) && !HK_HAP.test(rest);
    const k = (keep || HK_KEEP.test(lead)) && !HK_KEEP.test(rest);
    return (h ? '(합)' : '') + (k ? '(킵)' : '') + rest;
}
// 셀러가 (킵)을 적었어도 맞는 재고가 없으면 (킵)을 뺍니다 (2026-12-10 대표님 요청) → 상품명에서 (킵) 지우기
const hkUnkeep = s => String(s || '').replace(/\(킵\)\s*/g, '').trim();
// 접수될 상품명 (r.hkDrop 이면 셀러가 적은 (킵)도 뺌)
const hkFinal = (r, text, hap) => hkMark(r.hkDrop ? hkUnkeep(text) : text, hap, !!r.hkKeep);
// 도매거래처명에 '킵건'이라고 적은 주문도 셀러가 재고 출고를 적은 것으로 봅니다.
const hkSellerKeep = (product, wholesaleCompany) => HK_KEEP.test(product || '') || /킵건/.test(wholesaleCompany || '');

async function hkEnsureProducts() {
    if (aiOrder.products === null || !aiOrder.products) await aiLoadProducts();
}

// 주문 상품명 → 우리 상품관리 상품과의 일치 등급 (쇼핑몰상품명 → 도매처·도매상품명 순서, color-words.js stockMatch)
function hkGradeOf(product, wholesaleCompany, wholesaleProduct) {
    return aiGrade({ mallProduct: hkStrip(product), option: '' }, { wholesale_company: wholesaleCompany, wholesale_product: wholesaleProduct });
}
// 확실할 때만 그 상품 (확인 필요·다른 상품이면 null)
function hkMatch(product, wholesaleCompany, wholesaleProduct) {
    const g = hkGradeOf(product, wholesaleCompany, wholesaleProduct);
    return g.grade === 'sure' ? g.product : null;
}
// 한 번 "이 재고가 맞아요"라고 고른 것은 이 브라우저에 기억해 두고 다음부터 묻지 않음
//  후보가 하나뿐인 경우만 기억 (후보가 여러 개인 주문은 그때그때 컬러·사이즈가 다를 수 있어 매번 물음)
const hkMemoKey = () => 'hkPickMemo:' + (typeof currentUserId !== 'undefined' && currentUserId ? currentUserId : '');
function hkMemoAll() { try { return JSON.parse(localStorage.getItem(hkMemoKey()) || '{}'); } catch (e) { return {}; } }
function hkMemoGet(text, g) {
    if (!g || g.grade !== 'check' || g.widened || g.candidates.length !== 1) return undefined;
    const id = hkMemoAll()[aiNorm(text)];
    return id && id === g.candidates[0].product.id ? id : undefined;
}
function hkMemoSet(text, g, id) {
    if (!g || g.grade !== 'check' || g.widened || g.candidates.length !== 1) return;
    try { const m = hkMemoAll(); if (id) m[aiNorm(text)] = id; else delete m[aiNorm(text)]; localStorage.setItem(hkMemoKey(), JSON.stringify(m)); } catch (e) { /* 저장 못 해도 접수에는 지장 없음 */ }
}
// 셀러가 확인 필요 줄에서 직접 고른 재고는 접수 상품명 뒤에 상품코드를 붙임 → 재고출고 화면이 그 재고로 찾음
const hkPickTag = r => (r.pickId > 0 && r.hkProduct && r.hkKeep && r.pickId !== r.hkSureId && !/P\d{6}/i.test(r.product || '') ? ` [${r.hkProduct.code}]` : '');
// 재고 한 개를 사람이 알아보게: 도매처 · 도매상품명 [컬러] [사이즈] / 쇼핑몰상품명 / 상품코드(작게)
function hkStockLabel(p, diffReason) {
    const chip = (v, bad) => (v ? ` <span class="px-1 rounded font-bold ${bad ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-700'}">${aiEsc(v)}</span>` : '');
    const cs = gradeProductCS(p);
    const mall = (p.mall_names || []).map(n => n && n.name).filter(Boolean)[0] || '';
    return `<b class="text-slate-900">${aiEsc([p.wholesale_company, baseName(p.wholesale_product)].filter(Boolean).join(' · '))}</b>`
        + chip(cs.color, /컬러 다름/.test(diffReason || '')) + chip(cs.size, /(사이즈|길이) 다름/.test(diffReason || ''))
        + `<br><span class="text-[11px] text-slate-500">${aiEsc(mall)}</span> <span class="text-[10px] text-slate-300">${aiEsc(p.code)}</span>`;
}
// 재고 표시 (2026-12-10 대표님: 초록·노랑만): 🟢 재고에서 출고 확실 / 🟡 셀러 확인 필요 / 그 외는 표시 없음
function hkGradeBadge(r) {
    if (r.hkAsk || r.hkAsk2) return '<div class="mb-1"><span class="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[11px] font-black whitespace-nowrap">🟡 확인 필요</span></div>';
    if (r.hkKeep && r.hkProduct) return `<div class="mb-1"><span class="inline-block px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[11px] font-black whitespace-nowrap">🟢 ${r.pickId > 0 && r.pickId !== r.hkSureId ? '직접 고름' : '확실'}</span></div>`;
    return '';
}

// 지금 쓸 수 있는 재고 = 상품화 재고 - 아직 출고 안 된 내 (킵) 주문 수량
// 재고를 누가 먼저 쓰는지 (재고 id → [{ who, qty }]) — 셀러 화면에 "누가 쓰고 있는지" 보여 줌 (2026-12-14)
let hkUsers = new Map();
const hkUserAdd = (id, who, qty) => { if (!hkUsers.has(id)) hkUsers.set(id, []); hkUsers.get(id).push({ who, qty }); };
// 재고를 쓰고 있는 주문 (받는분·날짜) 작은 글씨로 (2026-12-14 대표님)
const hkUsedBy = id => (hkUsers.get(id) || []).length ? `<div class="text-[10px] text-amber-700 mt-0.5">사용 중: ${aiEsc(hkUsersText(id))}</div>` : '';
const hkUsersText = id => (hkUsers.get(id) || []).map(u => `${u.who} ${u.qty}개`).join(', ');
function hkAvailMap() {
    const avail = new Map(aiOrder.stock || []);
    hkUsers = new Map();
    (typeof ordersMaster !== 'undefined' ? ordersMaster : []).forEach(o => {
        if (o.seller_id !== currentUserId || (o.order_type || 'fulfillment') !== 'fulfillment') return;
        if ((o.ship_status || '미출고') !== '미출고' || !HK_KEEP.test(o.product || '')) return;
        const p = hkMatch(o.product, o.wholesale_company, o.wholesale_product);
        if (p && avail.has(p.id)) {
            avail.set(p.id, Math.max(0, avail.get(p.id) - (Number(o.qty) || 1)));
            hkUserAdd(p.id, `먼저 접수한 주문(${o.recipient || '받는분 없음'}${o.created_at && !isNaN(new Date(o.created_at)) ? ' · ' + new Date(new Date(o.created_at).getTime() + 9 * 3600e3).toISOString().slice(5, 10).replace('-', '/') : ''})`, Number(o.qty) || 1);
        }
    });
    return avail;
}

// 셀러가 (킵)을 적었는데 짝지을 재고를 못 찾았거나 컬러·사이즈가 다른 재고뿐일 때 (2026-12-10):
//  같은 도매처의 재고가 남은 상품을 후보로 보여 줘서 셀러가 맞는 재고를 직접 고르게 함 (상품명이 조금 달라도 고를 수 있게).
//  고르면 (킵) 유지, 안 고르면 (킵)을 뺌
function hkWidenForKeep(g, r, skipId) {
    const list = aiOrder.products || [];
    const stockOf = p => (aiOrder.stock ? aiOrder.stock.get(p.id) || 0 : 0);
    const wc = colorNorm(r.wholesaleCompany || r.wholesale_company || '');
    const seen = new Set(), cands = [];
    const add = (p, reason) => { if (p && !seen.has(p.id)) { seen.add(p.id); cands.push({ product: p, grade: 'check', reason }); } };
    if (skipId) seen.add(skipId);
    (g.candidates || []).forEach(c => { if (stockOf(c.product) > 0) add(c.product, c.reason); });
    if (wc) list.filter(p => colorNorm(p.wholesale_company) === wc && stockOf(p) > 0).forEach(p => add(p, '같은 도매처 재고'));
    if (!cands.length) return g;
    return { grade: 'check', candidates: cands, reason: (g.reason ? g.reason + ' · ' : '') + '맞는 재고를 골라 주세요', widened: true, from: g.grade || '' };
}

// 줄마다 재고 배정. rows: [{ product, wholesaleCompany, wholesaleProduct, qty, pickId(고른 재고 id, 0 = 재고 안 씀) }]
//  결과(줄에 씀): hkProduct(상품명), hkStock(남은 재고), hkKeep('seller'|'auto'|''), hkShort(모자란 수량), hkUsedUp(위 줄이 다 씀)
// 이번 접수로 쓰는 재고 (셀러 화면에 실시간으로 보여 줌, 2026-12-10 대표님). 실제 차감은 출고확정 때 관리자가 함
let hkUsage = { start: new Map(), used: new Map() };
function hkAllocate(rows) {
    const avail = hkAvailMap();
    hkUsage = { start: new Map(avail), used: new Map() };
    rows.forEach(r => {
        const qty = Math.max(1, Number(r.qty) || 1);
        r.hkQty = qty;
        r.hkAvailSnap = new Map(avail);   // 이 줄 바로 앞까지 쓰고 남은 재고
        // 쇼핑몰 주문서 올리기 줄은 이미 찾아 둔 상품(match)을 그대로 씀
        // 일치 등급: 확실하면 그 상품, 확인 필요면 셀러가 고른 것(r.pickId)만
        let g = r.match !== undefined && r.grade ? r.grade : hkGradeOf(r.product, r.wholesaleCompany, r.wholesaleProduct);
        const keepText = HK_KEEP.test(r.product || '');
        r.hkSureId = g.grade === 'sure' ? g.product.id : 0;
        // 처음부터 확실한 재고가 있고 남은 수량도 있음 (고르지 않아도 되는 경우)
        const natural = g.grade === 'sure' && (avail.get(g.product.id) || 0) > 0;
        // 확인 필요(이름이 1~2글자 다름 등) 후보 중 남은 재고가 있는 것
        const candStock = g.grade === 'check' && g.candidates.some(c => (avail.get(c.product.id) || 0) > 0);
        // 셀러가 (킵)을 적었는데 맞는 재고가 없거나(다른 상품·못 찾음) 남은 수량이 없으면, 고를 수 있는 재고 후보를 넓혀서 보여 줌
        if (HK_KEEP.test(r.product || '')) {
            if (g.grade !== 'sure' && g.grade !== 'check') g = hkWidenForKeep(g, r);
            else if (g.grade === 'sure' && r.match === undefined && !((avail.get(g.product.id) || 0) > 0)) {
                const w = hkWidenForKeep({ candidates: [], reason: '이 재고는 남은 수량이 없음' }, r, g.product.id);
                if (w.widened) { w.candidates.unshift({ product: g.product, grade: 'check', reason: '남은 수량 없음' }); g = w; }
            }
        }
        if (keepText && r.match === undefined && r.pickId === undefined) { const m = hkMemoGet(hkStrip(r.product), g); if (m) { r.pickId = m; r.pickMemo = true; } }
        // 셀러가 고른 재고: 후보 중에서 고른 것 또는 [다른 재고 찾기]로 직접 찾은 것 (2026-12-10 대표님)
        const cands0 = g.candidates || [];
        let picked = r.pickId > 0 ? ((cands0.find(c => c.product.id === r.pickId) || {}).product || (aiOrder.products || []).find(x => x.id === r.pickId) || null) : null;
        if (picked && picked.id !== r.hkSureId && (g.grade !== 'check' || !cands0.some(c => c.product.id === picked.id))) {
            // 후보에 없던 재고를 찾아 골랐으면 그 재고를 맨 위에 보여 줌
            g = { grade: 'check', candidates: [{ product: picked, grade: 'check', reason: '직접 찾음' }].concat(cands0.filter(c => c.product.id !== picked.id && c.grade !== 'diff')),
                reason: '직접 찾은 재고', widened: true, searched: true, from: g.grade || '' };
        }
        r.hkGrade = g;
        if (r.pickId > 0 && !picked && r.match === undefined) r.pickId = undefined;
        const p = r.match !== undefined ? r.match : (picked || (g.grade === 'sure' ? g.product : null));
        r.hkProduct = p;
        r.hkStock = p ? (aiOrder.stock.get(p.id) || 0) : null;
        r.hkShort = 0; r.hkUsedUp = false; r.hkDrop = ''; r.hkAsk = ''; r.hkForce = false; r.hkAsk2 = false; r.hkC1 = false; r.hkC2 = false;
        const left = p ? (avail.get(p.id) || 0) : 0;
        r.hkLeft = left;
        if (hkSellerKeep(r.product, r.wholesaleCompany)) {
            // 도매거래처명에만 '킵건'이라고 적은 줄은 상품명에 (킵)이 없으므로 예전처럼 그대로 둠
            if (!keepText || (natural && r.pickId === undefined)) {
                r.hkKeep = 'seller';
                if (p) r.hkShort = Math.max(0, qty - left);
            } else {
                // 노랑 1: (킵)을 적었는데 맞는 재고가 없음 → 셀러가 정함: 예상 재고 고르기 / 재고 찾기 / (킵) 빼고 사입
                r.hkC1 = !natural;
                // 셀러가 직접 고른 재고는 남은 수량이 0이어도 고를 수 있음 (전체 재고가 있으면). 출고 때 재고가 없으면 사입 (2026-12-14 대표님)
                if (r.pickId > 0 && p && (left > 0 || (!r.pickMemo && !r.pickBulk && r.hkStock > 0))) { r.hkKeep = 'seller'; r.hkShort = Math.max(0, qty - left); r.hkForce = left <= 0; }
                else {
                    r.hkUsedUp = !!(p && r.hkStock > 0 && left <= 0);
                    const why = p ? (r.hkStock <= 0 ? (r.pickId > 0 ? '고른 재고는 남은 수량이 없어요' : '찾은 재고는 남은 수량이 없어요')
                            : `재고 ${r.hkStock}개를 ${hkUsersText(p.id) || '먼저 적은 줄·먼저 접수한 (킵) 주문'}가 쓰고 있어요. 그래도 이 재고가 맞으면 눌러서 고르세요`)
                        : g.widened ? (g.from === 'diff' ? '컬러·사이즈가 맞는 재고가 없어요' : g.from === 'sure' || /남은 수량/.test(g.reason) ? '찾은 재고는 남은 수량이 없어요' : '상품관리에서 맞는 재고를 바로 찾지 못했어요')
                        : g.grade === 'check' ? '이름이 조금 다른 재고가 있어요. 맞는지 골라 주세요'
                        : g.grade === 'diff' ? '컬러·사이즈가 맞는 재고가 없어요'
                        : '상품관리에서 맞는 재고를 찾지 못했어요';
                    r.hkKeep = '';
                    if (r.pickId === 0) r.hkDrop = why; else r.hkAsk = why;
                }
            }
        } else {
            // 노랑 2: (킵)을 안 적었는데 밤낮창고에 재고가 있음 → "재고를 사용하고 (킵)을 표시할까요?" (고른 재고 = 예, 0 = 아니요·사입)
            r.hkC2 = natural || candStock || r.pickId > 0;
            if (r.pickId === 0) r.hkKeep = '';
            else if (r.pickId > 0 && !r.pickMemo && p && (left > 0 || (!r.pickBulk && r.hkStock > 0))) { r.hkKeep = 'auto'; r.hkShort = Math.max(0, qty - left); r.hkForce = left <= 0; }
            else if (natural || candStock) { r.hkKeep = ''; r.hkAsk2 = true; }
            else { r.hkKeep = ''; r.hkUsedUp = !!(p && r.hkStock > 0 && left <= 0); }
        }
        if (p && r.hkKeep) {
            avail.set(p.id, Math.max(0, left - qty));
            hkUsage.used.set(p.id, (hkUsage.used.get(p.id) || 0) + Math.min(qty, left));
            if (left > 0) hkUserAdd(p.id, `이번 접수 위쪽 줄(${r.recipient || ''})`, Math.min(qty, left));
        }
    });
    return rows;
}

// 같은 받는분 묶음. rows: [{ recipient, phone, address, product }] → r.hkGroup, r.hkGroupSize, r.hkSellerHap
function hkGroups(rows) {
    const key = r => aiNorm(r.recipient) + '|' + aiNorm(String(r.phone || '').replace(/\D/g, '')) + '|' + aiNorm(r.address);
    const count = new Map();
    rows.forEach(r => count.set(key(r), (count.get(key(r)) || 0) + 1));
    rows.forEach(r => {
        r.hkGroup = key(r);
        r.hkGroupSize = count.get(r.hkGroup);
        r.hkSellerHap = HK_HAP.test(r.product || '');
    });
    // 같은 받는분 중 한 줄이라도 셀러가 (합)을 적었으면 나머지 줄도 처음엔 체크해 둡니다.
    rows.forEach(r => {
        if (r.hap === undefined) r.hap = r.hkSellerHap || rows.some(x => x.hkGroup === r.hkGroup && x.hkSellerHap);
    });
    return rows;
}

// 셀러가 적은 (킵)을 뺀 줄: 이유 표시
const HK_ASK_TEXT = '재고가 없는 제품으로 나옵니다.';
const HK_ASK2_TEXT = '밤낮창고에 유사한 재고가 있습니다.';
// [맞는 재고 찾아보기] (2026-12-10 대표님): 내 재고에서 바로 찾아 고르기. folded 면 버튼만 보이고 누르면 검색칸이 열림
const hkSearchQ = {};   // 화면을 다시 그려도 찾던 글자·결과가 남게
function hkSearchBox(name, onpick, folded) {
    const q = hkSearchQ[name] || '';
    const inner = `<input type="text" placeholder="🔍 맞는 재고 찾아보기 (상품명·도매처·컬러)" value="${aiEsc(q)}" oninput="event.stopPropagation(); hkSearch(this)" onchange="event.stopPropagation()" onkeydown="if (event.key === 'Enter') event.preventDefault()"
        data-name="${name}" data-onpick="${onpick}" class="w-full px-2 py-1 border border-slate-300 rounded text-[11px] bg-white"><div id="hksr-${name}">${hkSearchList(q, onpick, name)}</div>`;
    if (folded && !q) return `<div class="mt-1"><button type="button" onclick="this.classList.add('hidden'); this.nextElementSibling.classList.remove('hidden'); this.nextElementSibling.querySelector('input').focus()"
        class="text-[11px] text-indigo-600 font-bold hover:underline whitespace-nowrap">🔍 맞는 재고 찾아보기</button><div class="hidden">${inner}</div></div>`;
    return `<div class="mt-1.5">${inner}</div>`;
}
function hkSearchList(q, onpick, name) {
    const words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return '';
    const stockOf = p => (aiOrder.stock ? aiOrder.stock.get(p.id) || 0 : 0);
    const text = p => [p.code, p.company, p.wholesale_company, p.wholesale_product, p.color, p.size].concat((p.mall_names || []).map(n => n && n.name)).join(' ').toLowerCase();
    const near = v => nameKey(v);
    const hits = (aiOrder.products || []).filter(p => { const t = text(p), t2 = near(t); return words.every(w => t.includes(w) || t2.includes(near(w))); })
        .sort((a, b) => stockOf(b) - stockOf(a));
    // 맞는 것은 모두 보여 줌 (많으면 칸 안에서 위아래로 넘겨 봄)
    return hits.length ? `<div class="text-[10px] text-slate-400 mt-1">${hits.length}개 찾음 · 재고 많은 순 · 누르면 그 재고로 출고</div><div class="max-h-60 overflow-y-auto">` + hits.map(p => `<button type="button" value="${p.id}" onclick="hkSearchQ['${name}'] = ''; ${onpick}" class="w-full text-left flex items-start gap-1.5 px-2 py-1 mt-1 border border-indigo-200 rounded-lg bg-indigo-50/40 hover:bg-indigo-50"><span class="flex-1">${hkStockLabel(p)}${hkUsedBy(p.id)}</span>${hkLeftTag(hkUsage.start.has(p.id) ? hkUsage.start.get(p.id) : stockOf(p), stockOf(p))}</button>`).join('') + '</div>'
        : '<div class="text-[11px] text-slate-400 mt-1">찾는 재고가 없어요</div>';
}
function hkSearch(el) {
    hkSearchQ[el.dataset.name] = el.value;
    const box = document.getElementById('hksr-' + el.dataset.name);
    if (box) box.innerHTML = hkSearchList(el.value, el.dataset.onpick, el.dataset.name);
}
// 남은 재고 표시: 남은 2개 (전체 3)
const hkLeftTag = (left, total) => `<b class="${left > 0 ? 'text-emerald-700' : 'text-slate-400'} whitespace-nowrap">남은 ${left}개${total !== left ? `<span class="block text-[10px] font-normal text-slate-400">전체 ${total}</span>` : ''}</b>`;
// 이 줄이 재고를 쓰면: 이 주문 n개 사용 · 남은 재고 a개 → b개
const hkUseNote = r => (r.hkKeep && r.hkProduct && r.hkForce ? `<div class="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-1">이 재고는 남은 수량이 0개예요${hkUsersText(r.hkProduct.id) ? ` (${aiEsc(hkUsersText(r.hkProduct.id))}가 사용)` : ''}. (킵)은 남기고, 출고 때 재고가 없으면 사입해서 보내요.</div>`
    : r.hkKeep && r.hkProduct ? `<div class="text-[11px] text-emerald-800 bg-emerald-50 rounded px-1.5 py-0.5 mt-1 inline-block">이 주문 <b>${Math.min(r.hkQty || 1, r.hkLeft)}개</b> 사용 · 남은 재고 ${r.hkLeft}개 → <b>${Math.max(0, r.hkLeft - (r.hkQty || 1))}개</b></div>` : '');
// 이번 접수 전체: 상품마다 지금 쓸 수 있는 재고 → 이번에 쓰는 수량 → 남는 재고
function hkUsageBox() {
    const byId = new Map((aiOrder.products || []).map(p => [p.id, p]));
    const items = [...hkUsage.used.entries()].filter(([, n]) => n > 0).map(([id, n]) => ({ p: byId.get(id), n, start: hkUsage.start.get(id) || 0, total: aiOrder.stock ? aiOrder.stock.get(id) || 0 : 0 })).filter(x => x.p);
    if (!items.length) return '';
    return `<div class="text-xs bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2"><div class="font-bold text-emerald-900">📦 이번 접수로 쓰는 재고 <span class="font-normal text-emerald-700">(실제 재고 차감은 출고할 때 밤낮에서 해요)</span></div>`
        + items.map(x => `<div class="flex flex-wrap items-center gap-x-2 mt-1"><span>${hkStockLabel(x.p).replace(/<br>.*$/, '')}</span><span class="text-slate-600">쓸 수 있는 재고 <b>${x.start}개</b>${x.total !== x.start ? ` <span class="text-slate-400">(전체 ${x.total}개 중 먼저 접수한 (킵) 주문 ${x.total - x.start}개)</span>` : ''} → 이번 접수 <b class="text-emerald-700">${x.n}개 사용</b> → 남는 재고 <b>${Math.max(0, x.start - x.n)}개</b></span></div>`).join('')
        + '</div>';
}
const hkShortNote = r => (r.hkShort && !r.hkForce ? `<div class="text-[11px] text-amber-700 font-bold mt-0.5">재고가 모자라요 → 모자란 ${r.hkShort}개는 사입해서 함께 출고</div>` : '');
// (킵) 칸: 🟢 재고에서 출고 / 🟡 노랑1·노랑2 고르기 / 그 외는 [맞는 재고 찾아보기]만
const hkKeepCell = (r, onchange, onpick, name) => {
    const g = r.hkGrade || { grade: '', candidates: [] };
    const stockOf = p => (aiOrder.stock ? aiOrder.stock.get(p.id) || 0 : 0);
    const radio = (v, html, right) => `<label class="flex items-start gap-1.5 px-2 py-1 mt-1 border ${r.pickId === v ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-white'} rounded-lg cursor-pointer"><input type="radio" name="hkpick-${name}" value="${v}" ${r.pickId === v ? 'checked' : ''} onclick="${onpick}" class="mt-0.5"><span class="flex-1">${html}</span>${right || ''}</label>`;
    const leftOf = p => (r.hkAvailSnap ? r.hkAvailSnap.get(p.id) || 0 : stockOf(p));
    const stockRadio = (p, label) => radio(p.id, (label ? `<div class="text-[10px] font-bold text-indigo-700">${label}</div>` : '') + hkStockLabel(p) + (leftOf(p) < stockOf(p) ? hkUsedBy(p.id) : ''), hkLeftTag(leftOf(p), stockOf(p)));
    // 고를 재고 후보: 확실한 재고, 또는 확인 필요 후보(재고 많은 순)
    const cands = g.grade === 'sure' ? [g.product] : g.grade === 'check' ? g.candidates.map(c => c.product).sort((a, b) => stockOf(b) - stockOf(a)).slice(0, 8) : [];
    if (r.hkC1 && onpick) {
        const box = r.hkAsk ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200';
        return `<div class="px-2 py-1.5 rounded-lg border ${box} text-[11px]"><b class="text-amber-800">⚠️ (킵)을 적으셨지만 ${HK_ASK_TEXT}</b>`
            + (r.hkAsk || r.hkDrop ? `<div class="text-slate-600">${aiEsc(r.hkAsk || r.hkDrop)}</div>` : '')
            + (cands.length ? `<div class="text-slate-500 mt-1">예상 재고</div>` + cands.map(p => stockRadio(p)).join('') : '')
            + hkSearchBox(name, onpick)
            + radio(0, '<b class="text-rose-700">맞는 재고가 없어요 → (킵) 빼고 사입</b>')
            + (r.hkKeep ? hkUseNote(r) + hkShortNote(r) : '') + '</div>';
    }
    if (r.hkC2 && onpick) {
        const box = r.hkAsk2 ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200';
        return `<div class="px-2 py-1.5 rounded-lg border ${box} text-[11px]"><b class="text-indigo-800">📦 ${HK_ASK2_TEXT}</b><div class="text-slate-600">재고를 사용하고 상품명 앞에 (킵)을 표시할까요?</div>`
            + (g.grade === 'check' ? '<div class="text-slate-500 mt-1">이름이 조금 달라요. 맞는 재고를 골라 주세요</div>' : '')
            + cands.map(p => stockRadio(p, g.grade === 'sure' ? '예, 이 재고 사용 (킵) 넣기' : '')).join('')
            + (r.pickId > 0 && !cands.some(p => p.id === r.pickId) && r.hkProduct ? stockRadio(r.hkProduct, '직접 찾은 재고') : '')
            + radio(0, '아니요, 사입으로 보내기')
            + hkSearchBox(name, onpick, true)
            + (r.hkKeep ? hkUseNote(r) + hkShortNote(r) : '') + '</div>';
    }
    if (r.hkKeep && r.hkProduct) return `<div class="text-[11px]"><b class="text-emerald-700">재고에서 출고</b>${r.hkKeep === 'seller' && HK_KEEP.test(r.product || '') ? ' <span class="text-slate-400">· 적으신 (킵) 그대로</span>' : ''}<div class="mt-0.5">${hkStockLabel(r.hkProduct)}</div>${hkUseNote(r)}${hkShortNote(r)}</div>`;
    if (r.hkKeep) return '<span class="text-[11px] text-slate-500">적으신 (킵) 그대로</span>';
    // 그 외(재고 없음): 표시 없이 사입. 필요하면 재고를 찾아 고를 수 있게
    return onpick ? hkSearchBox(name, onpick, true) : '';
};
const hkHapCell = (r, onchange) => {
    if (r.hkSellerHap) return '<span class="px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[11px] font-bold whitespace-nowrap">셀러가 적음 · 그대로</span>';
    if (r.hkGroupSize < 2) return '<span class="text-slate-300">-</span>';
    return `<label class="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"><input type="checkbox" ${r.hap ? 'checked' : ''} onchange="${onchange}" class="w-4 h-4"> (합)</label>`
        + `<div class="text-[11px] ${r.hap ? 'text-slate-400' : 'text-amber-700 font-bold'}">같은 받는분 ${r.hkGroupSize}건${r.hap ? '' : ' · (합)이 없어요. 모아서 보낼까요?'}</div>`;
};
const hkBadges = text => {
    const t = String(text || '');
    const m = t.match(/^((?:\((?:합|킵)\))+)/);
    if (!m) return aiEsc(t);
    const tags = m[1].match(/\((합|킵)\)/g).map(x => `<span class="px-1 rounded font-bold ${x === '(합)' ? 'bg-indigo-100 text-indigo-700' : 'bg-amber-100 text-amber-800'}">${x}</span>`).join('');
    return tags + ' ' + aiEsc(t.slice(m[1].length));
};

// ---------------------------------------------------------------------
// 우리 양식 엑셀 올리기: 접수 전 확인표. 확인하면 batch 의 product 를 고쳐서 true
// ---------------------------------------------------------------------
let hkExcel = null;
async function hkExcelConfirm(batch, excelRows) {
    await hkEnsureProducts();
    Object.keys(hkSearchQ).forEach(k => { hkSearchQ[k] = ''; });
    const rows = batch.map((o, i) => ({ o, excelRow: excelRows[i], recipient: o.recipient, phone: o.phone, address: o.address,
        product: o.product, wholesaleCompany: o.wholesale_company, wholesaleProduct: o.wholesale_product, qty: o.qty }));
    hkGroups(rows);
    hkExcel = { rows, resolve: null };
    let modal = document.getElementById('hk-excel-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'hk-excel-modal';
        modal.className = 'fixed inset-0 bg-slate-900/60 backdrop-blur-sm hidden items-center justify-center p-4 z-50';
        document.body.appendChild(modal);
    }
    hkExcelRender();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    return new Promise(res => { hkExcel.resolve = res; });
}
function hkExcelRender() {
    const rows = hkAllocate(hkExcel.rows);
    const ask2N = rows.filter(r => r.hkAsk2).length;
    const sureN = rows.filter(r => r.hkAsk2 && r.hkGrade && r.hkGrade.grade === 'sure').length;
    const askHap = rows.filter(r => !r.hkSellerHap && r.hkGroupSize > 1 && !r.hap).length;
    const askN = rows.filter(r => r.hkAsk).length;
    const leftN = askN + ask2N;
    const tr = rows.map((r, i) => `<tr class="border-b border-slate-100 align-top">
        <td class="px-2 py-2 text-slate-400">${r.excelRow}</td>
        <td class="px-2 py-2 font-bold whitespace-nowrap">${aiEsc(r.recipient)}</td>
        <td class="px-2 py-2 min-w-[160px]">${aiEsc(r.product)}</td>
        <td class="px-2 py-2">${hkHapCell(r, `hkExcelSet(${i}, 'hap', this.checked)`)}</td>
        <td class="px-2 py-2 min-w-[110px]">${hkGradeBadge(r) || '<span class="text-slate-300">-</span>'}</td>
        <td class="px-2 py-2 min-w-[240px]">${hkKeepCell(r, `hkExcelSet(${i}, 'keep', this.checked)`, `hkExcelSet(${i}, 'pick', this.value)`, 'x' + i)}</td>
        <td class="px-2 py-2 min-w-[160px]">${hkBadges(hkFinal(r, r.product + hkPickTag(r), r.hap))}</td>
    </tr>`).join('');
    document.getElementById('hk-excel-modal').innerHTML = `
        <div class="bg-white rounded-2xl shadow-2xl max-w-5xl w-full p-5 space-y-3 border border-slate-100 max-h-[90vh] overflow-y-auto">
            <div class="flex justify-between items-center border-b border-slate-100 pb-2">
                <div><h3 class="font-bold text-slate-900 text-base">📌 접수 전 확인 · 합배송 (합) / 재고에서 출고 (킵)</h3>
                <p class="text-xs text-slate-500">총 ${rows.length}건 · 상품명에 이미 적은 (합)·(킵)은 두 번 붙이지 않아요. 적으신 (킵)에 맞는 재고가 없으면 여쭤봐요.</p></div>
                <button onclick="hkExcelClose(false)" class="text-slate-400 hover:text-slate-700 text-xl px-2">×</button>
            </div>
            ${askN ? `<p class="text-xs text-amber-900 bg-amber-50 border border-amber-300 rounded-lg px-3 py-2">⚠️ 상품명에 (킵)을 적으셨지만 <b>${HK_ASK_TEXT} (${askN}건)</b> 맞는 재고를 골라 (킵)을 남기거나, 맞는 재고가 없으면 (킵)을 빼 주세요.</p>` : ''}
            ${ask2N ? `<div class="text-xs text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 flex flex-wrap items-center gap-2"><span class="flex-1">📦 (킵)을 적지 않았지만 <b>${HK_ASK2_TEXT.replace(/\.$/, '')} (${ask2N}건)</b> 재고를 사용하고 (킵)을 표시할지 골라 주세요.</span>${sureN ? `<button onclick="hkExcelSet(0, 'keepall', true)" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg whitespace-nowrap">재고 있는 ${sureN}건 모두 (킵)으로</button>` : ''}</div>` : ''}
            ${askHap ? `<p class="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">같은 받는분 주문인데 (합)이 없는 줄이 ${askHap}건 있어요. <b>부분출고 없이 모두 모아서 한 번에 보내길 원할 때만</b> (합)에 체크해 주세요.</p>` : ''}
            ${hkUsageBox()}
            <div class="overflow-x-auto border border-slate-200 rounded-lg">
                <table class="w-full text-xs">
                    <thead class="bg-slate-50 text-slate-500"><tr>
                        <th class="px-2 py-2 text-left">줄</th><th class="px-2 py-2 text-left">받는분</th><th class="px-2 py-2 text-left">엑셀에 적은 상품명</th>
                        <th class="px-2 py-2 text-left">(합) 합배송</th><th class="px-2 py-2 text-left">재고 일치</th><th class="px-2 py-2 text-left">(킵) 재고에서 출고</th><th class="px-2 py-2 text-left">접수될 상품명</th>
                    </tr></thead>
                    <tbody>${tr}</tbody>
                </table>
            </div>
            <div class="flex justify-end gap-2">
                <button onclick="hkExcelClose(false)" class="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-sm font-bold rounded-lg">취소</button>
                <button id="hk-excel-ok" onclick="hkExcelClose(true)" ${leftN ? 'disabled' : ''} class="px-6 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-sm font-bold rounded-lg shadow">${leftN ? `재고 확인 ${leftN}건 남음` : `이대로 주문접수 (${rows.length}건)`}</button>
            </div>
        </div>`;
}
function hkExcelSet(i, field, on) {
    const r = hkExcel.rows[i];
    if (field === 'hap') hkExcel.rows.forEach(x => { if (x.hkGroup === r.hkGroup && !x.hkSellerHap) x.hap = on; });
    else if (field === 'pick') { r.pickId = Number(on) || 0; r.pickMemo = false; r.pickBulk = false; hkMemoSet(hkStrip(r.product), r.hkGrade, r.pickId); }
    else if (field === 'keepall') hkExcel.rows.forEach(x => { if (x.hkAsk2 && x.hkGrade && x.hkGrade.grade === 'sure') x.pickId = x.hkGrade.product.id; x.pickBulk = true; });
    hkExcelRender();
}
function hkExcelClose(ok) {
    if (ok && hkExcel.rows.some(r => r.hkAsk || r.hkAsk2)) return;
    const modal = document.getElementById('hk-excel-modal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    if (ok) hkExcel.rows.forEach(r => { r.o.product = hkFinal(r, r.product + hkPickTag(r), r.hap); });
    const res = hkExcel.resolve;
    hkExcel.resolve = null;
    if (res) res(ok);
}

// ---------------------------------------------------------------------
// 단건 접수: 상품명 아래 체크칸 2개 + 접수될 상품명 미리보기
// ---------------------------------------------------------------------
let hkSingle = { timer: null, row: null, pickId: undefined, pickFor: '' };
function hkSinglePick(id) { hkSingle.pickId = Number(id) || 0; if (hkSingle.row) hkMemoSet(hkStrip(hkSingle.row.product), hkSingle.row.hkGrade, hkSingle.pickId); hkSingleUpdate(); }
function hkSingleInit() {
    const ids = ['so-product', 'so-wholesale-company', 'so-wholesale-product', 'so-recipient', 'so-phone'];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el && !el.dataset.hk) { el.dataset.hk = '1'; el.addEventListener('input', hkSingleSoon); el.addEventListener('change', hkSingleSoon); }
    });
    hkSingleReset();
}
function hkSingleSoon() {
    const sig = ['so-product', 'so-wholesale-company', 'so-wholesale-product', 'so-recipient', 'so-phone'].map(id => (document.getElementById(id) || {}).value || '').join('|');
    if (sig === hkSingle.sig) return;   // 칸을 벗어나기만 한 경우(내용 그대로)는 다시 그리지 않음 → [다른 재고 찾기]에 쓰던 글자 유지
    hkSingle.sig = sig;
    clearTimeout(hkSingle.timer); hkSingle.timer = setTimeout(hkSingleUpdate, 250);
}
function hkSingleReset() {
    hkSingle.pickId = undefined; hkSingle.pickFor = ''; hkSingle.sig = null; Object.keys(hkSearchQ).forEach(k => { hkSearchQ[k] = ''; });
    const hap = document.getElementById('so-hk-hap'), keep = document.getElementById('so-hk-keep');
    if (hap) hap.checked = false;
    if (keep) keep.checked = false;
    hkSingleUpdate();
}
function hkSingleKeepClick() { hkSingleUpdate(); }   // (킵) 체크칸은 결과 표시용 (고르기는 아래 칸)
async function hkSingleUpdate() {
    const box = document.getElementById('so-hk-box');
    if (!box) return;
    const val = id => (document.getElementById(id) || {}).value || '';
    const product = val('so-product');
    const hapEl = document.getElementById('so-hk-hap'), keepEl = document.getElementById('so-hk-keep');
    const hapInfo = document.getElementById('so-hk-hap-info'), keepInfo = document.getElementById('so-hk-keep-info');
    const sellerHap = HK_HAP.test(product), sellerKeep = hkSellerKeep(product, val('so-wholesale-company'));
    hapEl.disabled = sellerHap;
    if (sellerHap) hapEl.checked = true;
    hapInfo.textContent = sellerHap ? '상품명에 이미 (합)이 있어요 · 그대로' : '같은 받는분 상품을 모두 모아 한 번에 보내요 (부분출고 안 함)';
    if (product.trim()) await hkEnsureProducts();
    if (hkSingle.pickFor !== product) { hkSingle.pickFor = product; hkSingle.pickId = undefined; }   // 상품명을 고치면 고른 재고는 지움
    const r = { product, wholesaleCompany: val('so-wholesale-company'), wholesaleProduct: val('so-wholesale-product'), qty: 1, pickId: hkSingle.pickId };
    if (product.trim()) { hkAllocate([r]); hkSingle.pickId = r.pickId; } else { r.hkKeep = ''; r.hkProduct = null; }
    // (킵) 체크칸은 결과만 보여 줌 (고르기는 아래 칸에서)
    keepEl.disabled = true;
    keepEl.checked = !!r.hkKeep;
    keepInfo.innerHTML = !product.trim() ? '맡긴 재고가 있으면 알려 드려요'
        : r.hkAsk ? `<span class="text-amber-800 font-bold">(킵)을 적으셨지만 ${HK_ASK_TEXT}</span> 아래에서 골라 주세요`
        : r.hkDrop ? '<span class="text-rose-700 font-bold">(킵)을 빼고 사입으로 접수해요</span>'
        : r.hkAsk2 ? `<span class="text-indigo-800 font-bold">${HK_ASK2_TEXT}</span> 재고를 사용할지 아래에서 골라 주세요`
        : r.hkKeep ? '<span class="text-emerald-700 font-bold">재고에서 출고해요</span>' + (r.hkKeep === 'seller' && HK_KEEP.test(product) ? ' · 적으신 (킵) 그대로' : ' · 상품명 앞에 (킵)을 넣어요') + (r.hkProduct ? ` · 남은 재고 ${r.hkLeft}개 → ${Math.max(0, r.hkLeft - 1)}개` : '')
        : '맡긴 재고 없음 · 사입으로 접수해요';
    hkSingle.row = r;
    let gbox = document.getElementById('so-hk-grade');
    if (!gbox) { gbox = document.createElement('div'); gbox.id = 'so-hk-grade'; gbox.className = 'text-xs'; document.getElementById('so-hk-preview').before(gbox); }
    gbox.innerHTML = product.trim() ? hkGradeBadge(r) + hkKeepCell(r, '', 'hkSinglePick(this.value)', 'single') : '';
    document.getElementById('so-hk-preview').innerHTML = product.trim() ? '접수될 상품명: ' + hkBadges(hkSingleProduct()) : '';
}
const hkSingleProduct = () => { const row = hkSingle.row || {}; return hkMark((row.hkDrop ? hkUnkeep : String)((document.getElementById('so-product') || {}).value || '') + hkPickTag(row),
    (document.getElementById('so-hk-hap') || {}).checked, !!row.hkKeep); };
