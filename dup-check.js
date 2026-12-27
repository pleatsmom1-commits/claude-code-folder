// =====================================================================
// 중복 접수 확인 (대표님 요청 2026-12-27)
//  같은 주문 = 같은 업체 + 받는분 + 연락처(숫자만) + 상품명((합)·(킵)·띄어쓰기 빼고)
//  고객풀필먼트 주문만, 14일 안에 다시 들어온 것만 중복으로 봅니다.
//  - [재접수] 표시 주문(미출고 주문 다시 접수)은 일부러 다시 넣은 것이라 중복으로 보지 않습니다.
//  - 같은 주문번호(합배송 묶음) 안의 같은 상품은 한 주문이라 중복이 아닙니다.
//  관리자: 주문관리 [🔍 중복 접수 확인] 창 + 목록 NO 옆 '중복?' 표시
//  셀러: 단건·엑셀·쇼핑몰 주문서 접수 때 이미 접수된 같은 주문이 있으면 알림창 → [중복 빼고 접수]
// =====================================================================
const DUP_DAYS = 14;
const DUP_MS = DUP_DAYS * 86400000;
const dupNormText = v => String(v ?? '').replace(/\((합|킵)\)/g, '').replace(/\s/g, '').toLowerCase();
const dupDigits = v => String(v ?? '').replace(/\D/g, '');
const dupIsRedo = o => String(o.bamnat_memo || '').trim().startsWith('[재접수]');
const dupTime = o => new Date(o.created_at || 0).getTime() || 0;
function dupKey(o, sellerKey) {
    const who = sellerKey ?? (o.seller_id || dupNormText(o.seller_company));
    return [who, dupNormText(o.recipient), dupDigits(o.phone), dupNormText(o.product)].join('|');
}
// 중복 검사 대상: 고객풀필먼트 + 받는분·상품명 있음 + [재접수] 아님
const dupCheckable = o => o && (o.order_type || 'fulfillment') === 'fulfillment' && !dupIsRedo(o)
    && dupNormText(o.recipient) && dupNormText(o.product);

// ---------------------------------------------------------------------
// 관리자: 같은 주문 묶음 찾기
//  묶음 = 같은 key 주문을 접수시간 순으로 놓고, 앞 주문과 14일 넘게 벌어지면 새 묶음
// ---------------------------------------------------------------------
function dupFindClusters(list) {
    const byKey = new Map();
    list.forEach(o => {
        if (!dupCheckable(o)) return;
        if (typeof hiddenOrderIds !== 'undefined' && hiddenOrderIds.has(o.id)) return;   // 숨긴 테스트건 제외
        const k = dupKey(o);
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push(o);
    });
    const clusters = [];
    byKey.forEach(rows => {
        if (rows.length < 2) return;
        rows.sort((a, b) => dupTime(a) - dupTime(b));
        let cur = [rows[0]];
        const flush = () => {
            // 같은 주문번호(합배송 묶음)뿐이면 한 주문이므로 중복 아님
            const nos = new Set(cur.map(o => o.order_no ?? o.id));
            if (cur.length > 1 && nos.size > 1) clusters.push(cur);
        };
        for (let i = 1; i < rows.length; i++) {
            if (dupTime(rows[i]) - dupTime(rows[i - 1]) > DUP_MS) { flush(); cur = []; }
            cur.push(rows[i]);
        }
        flush();
    });
    // 남겨 둘 주문(먼저 접수완료된 것, 없으면 제일 먼저 들어온 것)
    clusters.forEach(c => { c.keep = c.find(o => o.status === '접수완료') || c[0]; });
    clusters.sort((a, b) => dupTime(b[b.length - 1]) - dupTime(a[a.length - 1]));
    return clusters;
}
// 목록 NO 옆 '중복?' 표시용 (renderAdminTable 에서 부름)
let dupAdminIdSet = new Set();
function dupRefreshAdminSet() {
    dupAdminIdSet = new Set();
    const clusters = dupFindClusters(ordersMaster);
    clusters.forEach(c => c.forEach(o => dupAdminIdSet.add(o.id)));
    const pend = clusters.filter(c => c.some(o => o.status === '접수대기')).length;
    const n = document.getElementById('dup-admin-count');
    if (n) { n.textContent = pend ? String(pend) : ''; n.classList.toggle('hidden', !pend); }
}
function dupAdminBadgeHtml(o) {
    if (!dupAdminIdSet.has(o.id)) return '';
    return ` <button type="button" data-id="${escapeHtml(o.id)}" onclick="openDupAdminModal('all', this.dataset.id)" class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold align-middle hover:bg-rose-200" title="같은 업체·받는분·연락처·상품명 주문이 ${DUP_DAYS}일 안에 또 있어요. 눌러서 같이 보기">중복?</button>`;
}

let dupAdminScope = 'pending';
let dupAdminDays = 14;
let dupAdminFocus = null;
function ensureDupAdminModal() {
    if (document.getElementById('dup-admin-modal')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
    <div id="dup-admin-modal" class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm hidden items-center justify-center p-4 z-50">
        <div class="bg-white rounded-2xl shadow-2xl max-w-6xl w-full max-h-[92vh] flex flex-col border border-slate-100">
            <div class="p-5 border-b border-slate-100 flex justify-between items-start gap-3">
                <div>
                    <h3 class="text-lg font-black text-slate-900">🔍 중복 접수 확인</h3>
                    <p class="text-xs text-slate-500 mt-1 leading-relaxed">같은 업체가 <b>받는분·연락처·상품명이 모두 같은 주문</b>을 ${DUP_DAYS}일 안에 또 접수한 것을 묶어서 보여드려요. (고객풀필먼트만 · [재접수]·합배송 묶음·숨긴 주문은 제외)<br>
                        <b class="text-rose-600">빼야 할 주문</b>은 미리 체크해 두었어요(먼저 접수완료된 주문, 없으면 제일 먼저 들어온 주문만 남김). 확인 후 [체크한 주문 삭제]를 누르면 휴지통으로 가요.</p>
                </div>
                <button type="button" onclick="closeDupAdminModal()" class="shrink-0 text-slate-400 hover:text-slate-600 text-xl font-bold leading-none">✕</button>
            </div>
            <div class="px-5 pt-3 flex flex-wrap items-center gap-2 text-xs">
                <button type="button" id="dup-scope-pending" onclick="setDupAdminScope('pending')" class="dup-scope px-3 py-1.5 rounded-lg font-bold border">접수대기 주문 중 중복 (날짜 상관없이)</button>
                <button type="button" id="dup-scope-all" onclick="setDupAdminScope('all')" class="dup-scope px-3 py-1.5 rounded-lg font-bold border">전체 주문 중 중복</button>
                <select id="dup-admin-days" onchange="dupAdminDays = Number(this.value); renderDupAdminModal()" class="px-2 py-1.5 border rounded-lg text-xs font-bold">
                    <option value="3">최근 3일</option><option value="7">최근 7일</option><option value="14" selected>최근 14일</option><option value="30">최근 30일</option><option value="0">전체 기간</option>
                </select>
                <span id="dup-admin-summary" class="ml-auto font-bold text-rose-700"></span>
            </div>
            <div class="p-5 pt-2 overflow-y-auto flex-1">
                <table class="w-full text-left text-xs">
                    <thead class="bg-slate-100 text-slate-600 font-bold sticky top-0">
                        <tr><th class="p-2 w-8"></th><th class="p-2 whitespace-nowrap">NO.</th><th class="p-2 whitespace-nowrap">상태</th><th class="p-2 whitespace-nowrap">셀러 접수시간</th><th class="p-2 whitespace-nowrap">업체</th><th class="p-2 whitespace-nowrap">받는분</th><th class="p-2 whitespace-nowrap">연락처</th><th class="p-2">상품명</th><th class="p-2">밤낮 전달메세지</th></tr>
                    </thead>
                    <tbody id="dup-admin-list" class="text-slate-700"></tbody>
                </table>
            </div>
            <div class="p-5 border-t border-slate-100 flex flex-wrap gap-2 items-center">
                <span class="text-[11px] text-slate-500 flex-1 min-w-[240px]">· 같은 손님이 같은 상품을 정말 또 주문한 경우도 있으니, 업체에 확인이 필요하면 체크를 풀어 주세요.<br>· 삭제한 주문은 [🗑 휴지통]에서 90일 안에 되돌릴 수 있어요.</span>
                <button type="button" onclick="closeDupAdminModal()" class="px-5 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm">닫기</button>
                <button type="button" id="btn-dup-trash" onclick="trashDupAdminChecked()" class="px-5 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white font-black text-sm">체크한 주문 삭제</button>
            </div>
        </div>
    </div>`;
    document.body.appendChild(wrap.firstElementChild);
}
function openDupAdminModal(scope, focusId) {
    ensureDupAdminModal();
    dupAdminScope = scope || 'pending';
    dupAdminFocus = focusId || null;
    renderDupAdminModal();
    const m = document.getElementById('dup-admin-modal');
    m.classList.remove('hidden'); m.classList.add('flex');
    if (focusId) setTimeout(() => { const r = document.getElementById('dup-row-' + focusId); if (r) r.scrollIntoView({ block: 'center' }); }, 50);
}
function closeDupAdminModal() {
    const m = document.getElementById('dup-admin-modal');
    if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}
function setDupAdminScope(s) { dupAdminScope = s; dupAdminFocus = null; renderDupAdminModal(); }
function dupAdminClusters() {
    let list = dupFindClusters(ordersMaster);
    if (dupAdminScope === 'pending') return list.filter(c => c.some(o => o.status === '접수대기'));
    if (dupAdminDays > 0) {
        const since = Date.now() - dupAdminDays * 86400000;
        list = list.filter(c => c.some(o => dupTime(o) >= since));
    }
    return list;
}
function renderDupAdminModal() {
    document.querySelectorAll('.dup-scope').forEach(b => {
        const on = b.id === 'dup-scope-' + dupAdminScope;
        b.className = 'dup-scope px-3 py-1.5 rounded-lg font-bold border ' + (on ? 'bg-rose-600 border-rose-600 text-white' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50');
    });
    document.getElementById('dup-admin-days').classList.toggle('hidden', dupAdminScope !== 'all');
    const clusters = dupAdminClusters();
    const groups = getOrderGroups();
    const tbody = document.getElementById('dup-admin-list');
    const extra = clusters.reduce((s, c) => s + c.length - 1, 0);
    document.getElementById('dup-admin-summary').textContent = clusters.length
        ? `같은 주문 ${clusters.length}묶음 · 중복으로 보이는 주문 ${extra}건` : '';
    if (!clusters.length) {
        tbody.innerHTML = `<tr><td colspan="9" class="p-8 text-center text-emerald-700 font-bold">✅ ${dupAdminScope === 'pending' ? '접수대기 주문 중' : '이 기간 주문 중'} 중복으로 보이는 주문이 없어요.</td></tr>`;
    } else {
        tbody.innerHTML = clusters.map(c => {
            const f = c[0];
            const head = `<tr class="bg-rose-50 border-t-2 border-rose-200"><td colspan="9" class="px-2 py-1.5 font-black text-rose-800">
                ${escapeHtml(f.seller_company || '-')} · ${escapeHtml(f.recipient)} · ${escapeHtml(f.phone || '')} — 같은 주문 ${c.length}건</td></tr>`;
            return head + c.map(o => {
                const isKeep = o === c.keep;
                const shipped = o.tracking_no || o.ship_status === '출고완료';
                // 미리 체크: 남길 주문이 아니고, 접수대기이고, 출고 안 된 것
                const pre = !isKeep && o.status === '접수대기' && !shipped;
                const focus = o.id === dupAdminFocus ? ' ring-2 ring-rose-400' : '';
                return `<tr id="dup-row-${escapeHtml(o.id)}" class="border-t border-slate-100 ${isKeep ? 'bg-emerald-50/60' : ''}${focus}">
                    <td class="p-2 text-center"><input type="checkbox" value="${escapeHtml(o.id)}" class="dup-admin-chk rounded border-slate-300" ${pre ? 'checked' : ''} onchange="updateDupAdminBtn()"></td>
                    <td class="p-2 font-mono font-black text-indigo-700 whitespace-nowrap">${escapeHtml(orderNoLabel(o, groups))}${isKeep ? ' <span class="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">남길 주문</span>' : ''}</td>
                    <td class="p-2 whitespace-nowrap">${statusBadgeHtml(o.status)}${shipped ? ' <span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 text-[10px] font-bold">출고됨</span>' : ''}</td>
                    <td class="p-2 whitespace-nowrap">${escapeHtml(formatKstDateTime(o.origin_created_at || o.created_at))}</td>
                    <td class="p-2 whitespace-nowrap">${escapeHtml(o.seller_company || '-')}</td>
                    <td class="p-2 whitespace-nowrap font-bold">${escapeHtml(o.recipient)}</td>
                    <td class="p-2 whitespace-nowrap">${escapeHtml(o.phone || '')}</td>
                    <td class="p-2 text-indigo-600">${escapeHtml(o.product)}</td>
                    <td class="p-2 text-amber-700">${escapeHtml(o.bamnat_memo || '')}</td>
                </tr>`;
            }).join('');
        }).join('');
    }
    updateDupAdminBtn();
}
function updateDupAdminBtn() {
    const n = document.querySelectorAll('.dup-admin-chk:checked').length;
    const b = document.getElementById('btn-dup-trash');
    b.disabled = !n;
    b.textContent = n ? `체크한 주문 ${n}건 삭제` : '체크한 주문 삭제';
}
async function trashDupAdminChecked() {
    const ids = Array.from(document.querySelectorAll('.dup-admin-chk:checked')).map(c => c.value);
    if (!ids.length) return;
    const rows = ids.map(id => ordersMaster.find(o => o.id === id)).filter(Boolean);
    const done = rows.filter(o => o.status === '접수완료').length;
    const shipped = rows.filter(o => o.tracking_no || o.ship_status === '출고완료').length;
    let msg = `중복 주문 ${ids.length}건을 삭제할까요?\n\n· 셀러 화면·엑셀·출고·정산 등 모든 곳에서 사라집니다.\n· [🗑 휴지통]에서 90일 안에 [선택 복원]으로 되돌릴 수 있습니다.`;
    if (done) msg += `\n\n⚠️ 이 중 ${done}건은 이미 접수완료된 주문입니다.`;
    if (shipped) msg += `\n⚠️ 이 중 ${shipped}건은 이미 출고된 주문입니다.`;
    if (!confirm(msg)) return;
    let n = 0;
    for (let i = 0; i < ids.length; i += 200) {
        const part = ids.slice(i, i + 200);
        const { data, error } = await supabaseClient.rpc('admin_trash_orders', { p_ids: part });
        if (error) {
            alert(typeof trashNotReady === 'function' && trashNotReady(error) ? TRASH_SQL_MSG : '삭제 중 오류가 발생했습니다.\n\n' + dbErrorMessage(error));
            break;
        }
        n += data || 0;
        ordersMaster = ordersMaster.filter(o => !part.includes(o.id));
    }
    renderAdminTable();
    if (typeof fetchTrashCount === 'function') fetchTrashCount();
    renderDupAdminModal();
    if (n) alert(`중복 주문 ${n}건을 삭제했습니다. [🗑 휴지통]에서 되돌릴 수 있습니다.`);
}

// ---------------------------------------------------------------------
// 셀러: 접수 전에 이미 접수된 같은 주문 찾기
//  내 주문(접수대기·접수완료) 중 최근 14일 안에 받는분·연락처·상품명이 같은 것
// ---------------------------------------------------------------------
function dupFindExisting(newOrder) {
    if (!dupCheckable({ ...newOrder, bamnat_memo: '' })) return null;
    const since = Date.now() - DUP_MS;
    const k = dupKey(newOrder, 'me');
    const hits = ordersMaster.filter(x => x.seller_id === currentUserId
        && (x.status === '접수대기' || x.status === '접수완료')
        && dupCheckable(x) && dupTime(x) >= since && dupKey(x, 'me') === k);
    if (!hits.length) return null;
    // 접수완료된 것 먼저, 그다음 최근 것
    hits.sort((a, b) => (b.status === '접수완료') - (a.status === '접수완료') || dupTime(b) - dupTime(a));
    return hits[0];
}

// items: [{ label, order, match }] → 'skip'(중복 빼고) | 'all'(모두) | null(취소)
function dupConfirm(items, opts = {}) {
    return new Promise(resolve => {
        document.getElementById('dup-seller-modal')?.remove();
        const single = !!opts.single;
        const total = opts.total || items.length;
        const left = total - items.length;
        const groups = getOrderGroups();
        const doneN = items.filter(i => i.match.status === '접수완료').length;
        const rows = items.map(i => {
            const m = i.match;
            const when = formatKstDateTime(m.created_at);
            const no = typeof sellerNoLabel === 'function' ? sellerNoLabel(m, groups) : orderNoLabel(m, groups);
            return `<tr class="border-t border-slate-100">
                ${single ? '' : `<td class="p-2 whitespace-nowrap font-bold text-slate-500">${escapeHtml(i.label)}</td>`}
                <td class="p-2 whitespace-nowrap font-bold">${escapeHtml(i.order.recipient)}</td>
                <td class="p-2 text-indigo-600">${escapeHtml(i.order.product)}</td>
                <td class="p-2 whitespace-nowrap"><b class="text-rose-700">NO. ${escapeHtml(no)}</b> · ${escapeHtml(when)}<br>${statusBadgeHtml(m.status)}</td>
            </tr>`;
        }).join('');
        const wrap = document.createElement('div');
        wrap.innerHTML = `
        <div id="dup-seller-modal" class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-[60]">
            <div class="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col border-2 border-rose-200">
                <div class="p-5 border-b border-slate-100">
                    <h3 class="text-lg font-black text-rose-700">⚠️ 이미 접수된 같은 주문이 ${single ? '있어요' : items.length + '건 있어요'}</h3>
                    <p class="text-xs text-slate-600 mt-1 leading-relaxed"><b>받는분·연락처·상품명이 모두 같은 주문</b>이 최근 ${DUP_DAYS}일 안에 이미 접수되어 있어요${doneN ? ` <b class="text-rose-600">(이 중 접수완료 ${doneN}건)</b>` : ''}.<br>
                        같은 주문을 또 접수하면 <b class="text-rose-600">두 번 출고</b>될 수 있어요. ${single ? '' : '중복은 빼고 접수하는 것을 권해 드려요.'}</p>
                </div>
                <div class="p-5 pt-3 overflow-y-auto flex-1">
                    <table class="w-full text-left text-xs">
                        <thead class="bg-slate-100 text-slate-600 font-bold"><tr>${single ? '' : '<th class="p-2 whitespace-nowrap">이번 접수</th>'}<th class="p-2 whitespace-nowrap">받는분</th><th class="p-2">상품명</th><th class="p-2 whitespace-nowrap">이미 접수된 주문</th></tr></thead>
                        <tbody>${rows}</tbody>
                    </table>
                    <p class="mt-3 text-[11px] text-slate-500 leading-relaxed">· 같은 손님이 같은 상품을 정말 한 번 더 주문한 경우에만 [${single ? '그래도 접수' : '중복 포함 모두 접수'}]를 눌러 주세요.<br>· 접수완료됐는데 출고가 안 된 주문을 다시 보내려면 주문목록의 <b>[미출고 주문 다시 접수]</b>를 써 주세요.</p>
                </div>
                <div class="p-5 border-t border-slate-100 flex flex-wrap gap-2">
                    <button type="button" data-a="cancel" class="dup-sel-btn flex-1 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 font-bold text-sm">${single ? '접수 안 함' : '취소'}</button>
                    <button type="button" data-a="all" class="dup-sel-btn flex-1 py-2.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 font-bold text-sm">${single ? '그래도 접수' : `중복 포함 모두 접수 (${total}건)`}</button>
                    ${single ? '' : `<button type="button" data-a="skip" class="dup-sel-btn flex-[2] py-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-black text-sm">${left ? `중복 ${items.length}건 빼고 접수 (${left}건)` : `중복 ${items.length}건 빼기 (접수할 주문 없음)`}</button>`}
                </div>
            </div>
        </div>`;
        const el = wrap.firstElementChild;
        document.body.appendChild(el);
        el.querySelectorAll('.dup-sel-btn').forEach(b => b.addEventListener('click', () => {
            el.remove();
            resolve(b.dataset.a === 'cancel' ? null : b.dataset.a);
        }));
    });
}

// 엑셀·쇼핑몰 주문서: 여러 건 중 중복을 찾아 물어봄 → 남길 주문 번호(index) 목록, 취소면 null
async function dupAskBatch(orders, labelOf) {
    const items = [];
    orders.forEach((o, idx) => {
        const match = dupFindExisting(o);
        if (match) items.push({ idx, label: labelOf(idx), order: o, match });
    });
    const all = orders.map((_, i) => i);
    if (!items.length) return all;
    const a = await dupConfirm(items, { total: orders.length });
    if (!a) return null;
    if (a === 'all') return all;
    const drop = new Set(items.map(i => i.idx));
    return all.filter(i => !drop.has(i));
}
