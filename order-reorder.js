// =====================================================================
// 접수순서 바꾸기 (대표님 요청 2026-12-29)
//  관리자가 [접수완료] 하기 전(접수대기) 주문의 순서를 셀러·관리자가 바꿉니다.
//  - 한 업체 주문끼리만. 그 주문들이 가진 번호(NO. / 셀러 #)를 새 순서대로 다시 나눠 줍니다.
//    (다른 업체 주문 번호·위치는 그대로, 접수시간은 그대로)
//  - 합배송(같은 번호로 묶인 상품)은 한 줄로 같이 움직입니다.
//  - DB: supabase/order_reorder.sql 의 reorder_pending_orders
//  - 셀러는 택배출고 작업 시간(07~15시)에는 다른 수정과 같이 막힙니다.
// =====================================================================
let reorderSellerId = null;
let reorderGroups = [];      // 화면에 보이는 순서 (위 = 먼저)
let reorderOriginal = [];    // 처음 순서 (원래대로)
let reorderDragFrom = null;

// 그 업체의 접수대기 주문 묶음(번호별). 묶음 안 상품이 하나라도 접수완료·출고면 뺍니다.
function reorderPendingGroups(sellerId) {
    const map = new Map();
    ordersMaster.forEach(o => {
        if (o.seller_id !== sellerId || o.order_no == null) return;
        if (!map.has(o.order_no)) map.set(o.order_no, []);
        map.get(o.order_no).push(o);
    });
    const hidden = (typeof hiddenOrderIds !== 'undefined' && currentRole === 'admin') ? hiddenOrderIds : new Set();
    const out = [];
    map.forEach((items, no) => {
        const ok = items.every(o => (o.status || '접수대기') === '접수대기' && (o.ship_status || '미출고') !== '출고완료');
        if (!ok || items.every(o => hidden.has(o.id))) return;
        items.sort((a, b) => (Number(a.item_no) || 0) - (Number(b.item_no) || 0));
        out.push({ no: Number(no), items });
    });
    return out.sort((a, b) => a.no - b.no);
}

// 관리자: 접수대기 주문이 2건 이상인 업체 목록
function reorderSellerOptions() {
    const by = new Map();
    ordersMaster.forEach(o => {
        if (!o.seller_id) return;
        if (!by.has(o.seller_id)) by.set(o.seller_id, o.seller_company || '');
    });
    return [...by.entries()]
        .map(([id, company]) => ({ id, company, n: reorderPendingGroups(id).length }))
        .filter(s => s.n >= 2)
        .sort((a, b) => a.company.localeCompare(b.company, 'ko'));
}

function ensureReorderModal() {
    if (document.getElementById('reorder-modal')) return;
    const div = document.createElement('div');
    div.id = 'reorder-modal';
    div.className = 'fixed inset-0 bg-slate-900/60 backdrop-blur-sm hidden items-center justify-center p-4 z-50';
    div.innerHTML = `
        <div class="bg-white rounded-2xl shadow-2xl max-w-3xl w-full p-6 space-y-4 border border-slate-100 max-h-[90vh] flex flex-col">
            <div class="flex justify-between items-center border-b border-slate-100 pb-3">
                <div>
                    <h3 class="font-bold text-slate-900 text-base">↕️ 접수순서 바꾸기</h3>
                    <p class="text-xs text-slate-400" id="reorder-sub"></p>
                </div>
                <button type="button" onclick="closeReorderModal()" class="text-slate-400 hover:text-slate-600 text-xl leading-none">✕</button>
            </div>
            <div id="reorder-seller-box" class="hidden flex items-center gap-2">
                <span class="text-xs font-black text-slate-700">업체</span>
                <select id="reorder-seller" onchange="loadReorderSeller(this.value)" class="px-3 py-1.5 border rounded-lg text-xs font-bold"></select>
            </div>
            <p class="text-xs text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2 leading-relaxed">
                <b>위에 있을수록 먼저 접수된 주문</b>이 됩니다. <b>▲ ▼</b> 버튼(또는 줄을 끌어서)으로 옮긴 뒤 <b>[저장]</b>을 누르세요.<br>
                관리자가 <b>접수완료하기 전(접수대기)</b> 주문만 바꿀 수 있어요. 합배송으로 묶인 상품은 같이 움직입니다.
            </p>
            <div class="overflow-y-auto border border-slate-200 rounded-lg flex-1 min-h-0">
                <table class="w-full text-left text-xs">
                    <thead class="bg-slate-100 text-slate-600 font-bold sticky top-0">
                        <tr><th class="p-2 w-10">순서</th><th class="p-2 whitespace-nowrap">번호</th><th class="p-2">받는분</th><th class="p-2">상품</th><th class="p-2 whitespace-nowrap">접수시간</th><th class="p-2 text-center whitespace-nowrap">옮기기</th></tr>
                    </thead>
                    <tbody id="reorder-list" class="divide-y divide-slate-100"></tbody>
                </table>
            </div>
            <p id="reorder-empty" class="hidden text-xs font-bold text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-3 text-center">순서를 바꿀 수 있는 접수대기 주문이 2건 이상 없습니다.</p>
            <div class="flex justify-between items-center gap-2">
                <button type="button" onclick="resetReorder()" class="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 font-bold text-xs rounded-lg">원래대로</button>
                <div class="flex gap-2">
                    <button type="button" onclick="closeReorderModal()" class="px-4 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 font-bold text-xs rounded-lg">취소</button>
                    <button type="button" id="btn-reorder-save" onclick="saveReorder()" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-lg">저장</button>
                </div>
            </div>
        </div>`;
    document.body.appendChild(div);
}

function openReorderModal() {
    if (currentRole === 'seller') {
        if (typeof canModifyOrders === 'function' && !canModifyOrders()) { alert('승인된 셀러만 할 수 있습니다.'); return; }
        if (typeof blockEditIfShipClosed === 'function' && blockEditIfShipClosed()) return;
    }
    ensureReorderModal();
    const box = document.getElementById('reorder-seller-box');
    if (currentRole === 'admin') {
        const opts = reorderSellerOptions();
        // 기본 업체: 체크한 주문의 업체 → 위에서 고른 거래처 → 첫 업체
        const checked = Array.from(document.querySelectorAll('.admin-chk-item:checked'))
            .map(c => ordersMaster.find(o => o.id === c.value)).filter(Boolean);
        const pick = (checked[0] && opts.find(s => s.id === checked[0].seller_id))
            || (typeof adminQuery !== 'undefined' && opts.find(s => s.company === adminQuery.seller))
            || opts[0];
        const sel = document.getElementById('reorder-seller');
        sel.innerHTML = opts.length
            ? opts.map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.company || '(상호 없음)')} · 접수대기 ${s.n}건</option>`).join('')
            : '<option value="">접수대기 주문이 2건 이상인 업체가 없습니다</option>';
        if (pick) sel.value = pick.id;
        box.classList.remove('hidden');
        box.classList.add('flex');
        loadReorderSeller(pick ? pick.id : null);
    } else {
        box.classList.add('hidden');
        box.classList.remove('flex');
        loadReorderSeller(currentUserId);
    }
    const m = document.getElementById('reorder-modal');
    m.classList.remove('hidden');
    m.classList.add('flex');
}
function closeReorderModal() {
    const m = document.getElementById('reorder-modal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
}

function loadReorderSeller(sellerId) {
    reorderSellerId = sellerId || null;
    reorderGroups = sellerId ? reorderPendingGroups(sellerId) : [];
    reorderOriginal = reorderGroups.slice();
    renderReorderList();
}
function resetReorder() {
    reorderGroups = reorderOriginal.slice();
    renderReorderList();
}
function moveReorder(i, to) {
    if (to < 0 || to >= reorderGroups.length || to === i) return;
    const [g] = reorderGroups.splice(i, 1);
    reorderGroups.splice(to, 0, g);
    renderReorderList();
}

function reorderNoLabel(g, slotIdx) {
    // 새 순서에서 받을 번호 = 이 업체 묶음 번호들 중 slotIdx 번째로 작은 것
    const o = g.items[0];
    const multi = g.items.length > 1;
    const asSeller = currentRole === 'seller';
    const cur = asSeller ? (o.seller_order_no ?? o.order_no) : o.order_no;
    const src = reorderOriginal[slotIdx] && reorderOriginal[slotIdx].items[0];
    const next = src ? (asSeller ? (src.seller_order_no ?? src.order_no) : src.order_no) : cur;
    const fmt = n => `${n}${multi ? '-1~' + g.items.length : ''}`;
    return String(cur) === String(next)
        ? `<span class="font-mono font-black text-slate-700">${escapeHtml(fmt(cur))}</span>`
        : `<span class="font-mono text-slate-400 line-through">${escapeHtml(fmt(cur))}</span> → <span class="font-mono font-black text-indigo-700">${escapeHtml(fmt(next))}</span>`;
}

function renderReorderList() {
    const tbody = document.getElementById('reorder-list');
    const n = reorderGroups.length;
    const sellerName = (reorderGroups[0] && reorderGroups[0].items[0].seller_company) || '';
    document.getElementById('reorder-sub').innerText = n ? `${sellerName ? sellerName + ' · ' : ''}접수대기 ${n}건` : '';
    document.getElementById('reorder-empty').classList.toggle('hidden', n >= 2);
    const changed = reorderGroups.some((g, i) => g !== reorderOriginal[i]);
    const save = document.getElementById('btn-reorder-save');
    save.disabled = !changed || n < 2;
    save.classList.toggle('opacity-40', save.disabled);
    const btn = (label, title, i, to, dis) => `<button type="button" title="${title}" onclick="moveReorder(${i}, ${to})" ${dis ? 'disabled' : ''}
        class="w-7 h-7 rounded border text-xs font-black ${dis ? 'border-slate-100 text-slate-300' : 'border-slate-300 text-slate-700 hover:bg-indigo-50 hover:border-indigo-400'}">${label}</button>`;
    tbody.innerHTML = n < 2 ? '' : reorderGroups.map((g, i) => {
        const o = g.items[0];
        const moved = g !== reorderOriginal[i];
        const products = g.items.map(x => escapeHtml(x.product || '')).join('<br>');
        return `<tr draggable="true" data-i="${i}" class="reorder-row cursor-move ${moved ? 'bg-amber-50' : 'bg-white'}"
                    ondragstart="reorderDragFrom=${i}; this.classList.add('opacity-50')" ondragend="this.classList.remove('opacity-50')"
                    ondragover="event.preventDefault()" ondrop="event.preventDefault(); moveReorder(reorderDragFrom, ${i})">
            <td class="p-2 font-black text-slate-500 text-center">${i + 1}</td>
            <td class="p-2 whitespace-nowrap">${reorderNoLabel(g, i)}</td>
            <td class="p-2 font-semibold whitespace-nowrap">${escapeHtml(o.recipient || '')}${String(o.bamnat_memo || '').startsWith('[재접수]') ? ' <span class="text-[10px] font-bold text-orange-600">[재접수]</span>' : ''}</td>
            <td class="p-2 text-indigo-600">${products}</td>
            <td class="p-2 whitespace-nowrap text-slate-500">${escapeHtml(typeof formatKstDateTime === 'function' ? formatKstDateTime(o.created_at) : (o.created_at || ''))}</td>
            <td class="p-2 whitespace-nowrap text-center space-x-0.5">
                ${btn('⤒', '맨 위로', i, 0, i === 0)}${btn('▲', '한 칸 위로', i, i - 1, i === 0)}${btn('▼', '한 칸 아래로', i, i + 1, i === n - 1)}${btn('⤓', '맨 아래로', i, n - 1, i === n - 1)}
            </td>
        </tr>`;
    }).join('');
}

async function saveReorder() {
    if (!reorderSellerId || reorderGroups.length < 2) return;
    if (currentRole === 'seller' && typeof blockEditIfShipClosed === 'function' && blockEditIfShipClosed()) return;
    if (!confirm('바꾼 순서대로 저장할까요?\n\n주문 번호가 새 순서대로 다시 매겨집니다. (접수시간은 그대로)')) return;
    const { data, error } = await supabaseClient.rpc('reorder_pending_orders', {
        p_seller: reorderSellerId,
        p_order_nos: reorderGroups.map(g => g.no)
    });
    if (error) {
        const notReady = error.code === 'PGRST202' || /reorder_pending_orders|schema cache/i.test(error.message || '');
        alert(notReady
            ? (currentRole === 'seller'
                ? '이 기능은 아직 준비 중입니다. 밤낮딜리버리에 문의해 주세요.'
                : '접수순서 바꾸기 DB 설정이 아직 적용되지 않았습니다.\n(Supabase SQL Editor 에서 supabase/order_reorder.sql 을 실행해주세요)')
            : '저장 중 오류가 발생했습니다.\n\n' + (typeof dbErrorMessage === 'function' ? dbErrorMessage(error) : error.message));
        if (!notReady && typeof fetchOrdersFromDB === 'function') { await fetchOrdersFromDB(); if (document.getElementById('reorder-modal').classList.contains('flex')) loadReorderSeller(reorderSellerId); }
        return;
    }
    replaceOrders(data || []);
    if (typeof sortOrdersMaster === 'function') sortOrdersMaster();
    closeReorderModal();
    if (currentRole === 'admin' && typeof renderAdminTable === 'function') renderAdminTable();
    if (currentRole === 'seller' && typeof renderSellerTable === 'function') renderSellerTable();
    alert('접수순서를 바꿨습니다.');
}
