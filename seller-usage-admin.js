// =====================================================================
// 관리자 [거래처] 탭 > [이용 내역] : 한 업체가 가입 후 어떤 이용을 했는지 한눈에 보는 창
//  - 관리자 화면에서만 버튼이 보이고, DB 도 관리자만 전체를 읽을 수 있습니다 (셀러는 못 봄).
//  - 새 SQL 필요 없음: 이미 있는 표(주문·픽업요청·정산서·재고 기록)를 읽기만 합니다.
//  - 보는 것: 요약 숫자, 접수 종류별 건수, 월별 이용, 최근 내역(모두 섞어서 시간순), 엑셀 받기
// =====================================================================

const USAGE_TYPES = ['fulfillment', 'store_post', 'store_sameday', 'keep'];
const USAGE_KIND_CLASS = {
    order: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    pickup: 'bg-amber-50 text-amber-700 border-amber-200',
    settle: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    stock: 'bg-sky-50 text-sky-700 border-sky-200',
};
let sellerUsageData = null;   // 엑셀 받기용 (마지막으로 연 업체)

function usageKstDay(value) {
    const s = formatKstDateTime(value);
    return s ? s.slice(0, 10) : '';
}
function usageWon(n) {
    return `${Math.round(Number(n) || 0).toLocaleString('ko-KR')}원`;
}
function usageNorm(v) {
    return String(v || '').replace(/\s/g, '').toLowerCase();
}

function ensureSellerUsageModal() {
    let m = document.getElementById('seller-usage-modal');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'seller-usage-modal';
    m.className = 'fixed inset-0 bg-slate-900/60 backdrop-blur-sm hidden items-center justify-center p-2 sm:p-4 z-50';
    m.innerHTML = `
        <div class="bg-white rounded-2xl shadow-2xl max-w-5xl w-full border border-slate-100 max-h-[94vh] flex flex-col">
            <div class="flex justify-between items-start gap-3 border-b border-slate-100 px-5 py-4">
                <div class="min-w-0">
                    <h3 class="font-bold text-slate-900 text-base flex items-center gap-2"><i data-lucide="history" class="w-5 h-5 text-teal-600"></i><span id="seller-usage-title">이용 내역</span></h3>
                    <p class="text-xs text-slate-500 mt-0.5" id="seller-usage-sub"></p>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button id="seller-usage-excel" onclick="downloadSellerUsageExcel()" class="hidden px-3 py-1.5 text-xs font-bold bg-slate-900 text-white rounded-lg hover:bg-slate-700">엑셀 받기</button>
                    <button onclick="closeSellerUsage()" class="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100" title="닫기"><i data-lucide="x" class="w-5 h-5"></i></button>
                </div>
            </div>
            <div id="seller-usage-body" class="overflow-y-auto px-5 py-4 space-y-5 text-sm"></div>
        </div>`;
    m.addEventListener('click', e => { if (e.target === m) closeSellerUsage(); });
    document.body.appendChild(m);
    return m;
}

function closeSellerUsage() {
    const m = document.getElementById('seller-usage-modal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
}

async function openSellerUsage(id) {
    if (typeof currentRole === 'undefined' || currentRole !== 'admin' || !supabaseClient) return;
    const p = sellerProfiles.find(x => x.id === id);
    if (!p) return;
    const m = ensureSellerUsageModal();
    document.getElementById('seller-usage-title').textContent = `${p.company || '(상호 없음)'} 이용 내역`;
    document.getElementById('seller-usage-sub').textContent =
        `가입 ${formatKstDateTime(p.created_at) || '-'} · ${SELLER_STATUS_LABEL[p.status || 'approved'] || p.status || ''} · ${p.email || ''}`;
    document.getElementById('seller-usage-excel').classList.add('hidden');
    document.getElementById('seller-usage-body').innerHTML =
        `<div class="py-16 text-center text-slate-400">불러오는 중입니다…</div>`;
    m.classList.remove('hidden');
    m.classList.add('flex');
    if (window.lucide) lucide.createIcons();

    try {
        sellerUsageData = await loadSellerUsage(p);
        renderSellerUsage(sellerUsageData);
        document.getElementById('seller-usage-excel').classList.remove('hidden');
    } catch (e) {
        console.error('이용 내역 오류:', e);
        document.getElementById('seller-usage-body').innerHTML =
            `<div class="py-16 text-center text-rose-600">이용 내역을 불러오지 못했습니다.<br><span class="text-xs text-slate-500">${escapeHtml(e.message || String(e))}</span></div>`;
    }
}

// 모든 자료를 한 번에 읽어옵니다. 어떤 표가 없거나 오류가 나도 나머지는 보이도록 따로따로 처리합니다.
async function loadSellerUsage(p) {
    const company = p.company || '';
    const warn = [];

    const ordersQ = fetchAllRows(() => supabaseClient.from('orders')
        .select('id, order_no, item_no, order_type, status, ship_status, created_at, shipped_at, product, qty, recipient, tracking_no')
        .eq('seller_id', p.id).order('created_at', { ascending: false }));
    const pickupsQ = fetchAllRows(() => supabaseClient.from('pickup_requests')
        .select('id, store_name, store_location, prepay, prepay_misong, status, created_at')
        .eq('seller_id', p.id).order('created_at', { ascending: false }));
    const movesQ = company ? fetchAllRows(() => supabaseClient.from('inventory_moves')
        .select('kind, code, d_a, d_b, d_defect, at')
        .ilike('company', company).order('at', { ascending: false })) : Promise.resolve({ data: [] });

    // 정산서: 상호(+상호통일로 묶인 다른 이름)로 찾습니다. 한 번에 400일까지라 가입일부터 나눠서 읽습니다.
    const settleQ = (async () => {
        if (!company) return { data: [] };
        const names = [company];
        const { data: aliases } = await supabaseClient.from('company_aliases').select('alias, main');
        (aliases || []).forEach(a => { if (usageNorm(a.main) === usageNorm(company)) names.push(a.alias); });
        const uniq = [...new Map(names.map(n => [usageNorm(n), n])).values()];
        const start = new Date(Math.min(new Date(p.created_at || Date.now()).getTime(), Date.now()) - 60 * 86400000);
        const end = new Date(Date.now() + 86400000);
        const rows = [];
        for (const name of uniq) {
            for (let from = new Date(start); from < end; from = new Date(from.getTime() + 400 * 86400000)) {
                const to = new Date(Math.min(from.getTime() + 399 * 86400000, end.getTime()));
                const { data, error } = await supabaseClient.rpc('get_my_settlements', {
                    p_from: from.toISOString().slice(0, 10), p_to: to.toISOString().slice(0, 10), p_company: name,
                });
                if (error) return { data: rows, error };
                rows.push(...(data || []));
            }
        }
        const seen = new Set();
        return { data: rows.filter(r => { const k = r.token || `${r.company}|${r.settle_date}`; if (seen.has(k)) return false; seen.add(k); return true; }) };
    })();

    const [o, pk, mv, st] = await Promise.all([ordersQ, pickupsQ, movesQ, settleQ]);
    if (o.error) warn.push('주문: ' + (o.error.message || ''));
    if (pk.error) warn.push('픽업요청: ' + (pk.error.message || ''));
    if (mv.error) warn.push('재고 기록: ' + (mv.error.message || ''));
    if (st.error) warn.push('정산서: ' + (st.error.message || ''));

    return {
        profile: p,
        orders: o.data || [],
        pickups: pk.data || [],
        moves: mv.data || [],
        settles: (st.data || []).sort((a, b) => String(b.settle_date).localeCompare(String(a.settle_date))),
        warn,
    };
}

function sellerUsageSummary(d) {
    const typeRows = USAGE_TYPES.map(t => {
        const list = d.orders.filter(o => orderTypeOf(o) === t);
        const days = list.map(o => usageKstDay(o.created_at)).filter(Boolean).sort();
        return {
            type: t, label: ORDER_TYPE_LABEL[t] || t, count: list.length,
            shipped: list.filter(o => o.ship_status === '출고완료' || o.shipped_at).length,
            first: days[0] || '', last: days[days.length - 1] || '',
        };
    });

    // 월별 (최근부터)
    const months = {};
    const mon = key => (months[key] = months[key] || { month: key, fulfillment: 0, store_post: 0, store_sameday: 0, keep: 0, pickup: 0, settle: 0, settleCount: 0, stockIn: 0, stockOut: 0 });
    d.orders.forEach(o => { const k = usageKstDay(o.created_at).slice(0, 7); if (k) mon(k)[orderTypeOf(o)] = (mon(k)[orderTypeOf(o)] || 0) + 1; });
    d.pickups.forEach(x => { const k = usageKstDay(x.created_at).slice(0, 7); if (k) mon(k).pickup++; });
    d.settles.forEach(s => { const k = String(s.settle_date || '').slice(0, 7); if (k) { mon(k).settle += Number(s.total) || 0; mon(k).settleCount++; } });
    d.moves.forEach(mv => {
        const k = usageKstDay(mv.at).slice(0, 7); if (!k) return;
        const n = (mv.d_a || 0) + (mv.d_b || 0);
        if (mv.kind === '입고') mon(k).stockIn += n;
        if (mv.kind === '출고') mon(k).stockOut += -n;
    });
    const monthRows = Object.values(months).sort((a, b) => b.month.localeCompare(a.month));

    // 최근 내역 (모두 섞어서 시간순). 주문은 같은 날·같은 종류끼리, 재고 기록은 같은 날·같은 종류끼리 묶습니다.
    const events = [];
    const orderGroups = {};
    d.orders.forEach(o => {
        const day = usageKstDay(o.created_at);
        const key = `${day}|${orderTypeOf(o)}`;
        const g = orderGroups[key] = orderGroups[key] || { at: o.created_at, day, type: orderTypeOf(o), list: [] };
        if (String(o.created_at) > String(g.at)) g.at = o.created_at;
        g.list.push(o);
    });
    Object.values(orderGroups).forEach(g => {
        const shipped = g.list.filter(o => o.ship_status === '출고완료' || o.shipped_at).length;
        const sample = [...new Set(g.list.map(o => String(o.product || '').split('/')[0].trim()).filter(Boolean))].slice(0, 3).join(', ');
        events.push({
            at: g.at, kind: 'order', label: `주문 · ${ORDER_TYPE_LABEL[g.type] || g.type}`,
            text: `${g.list.length}건 접수${shipped ? ` (출고완료 ${shipped})` : ''}${sample ? ` · ${sample}${g.list.length > 3 ? ' 등' : ''}` : ''}`,
        });
    });
    d.pickups.forEach(x => events.push({
        at: x.created_at, kind: 'pickup', label: '사입팀 픽업요청',
        text: `${x.store_name || ''}${x.store_location ? ` (${x.store_location})` : ''} · ${x.prepay ? '대납' : '대납없이'} · 상태 ${x.status || '-'}`,
    }));
    d.settles.forEach(s => events.push({
        at: `${s.settle_date}T12:00:00+09:00`, kind: 'settle', label: '정산서',
        text: `${usageWon(s.total)} · ${s.result || '-'}`, token: s.token,
    }));
    const moveGroups = {};
    d.moves.forEach(mv => {
        const day = usageKstDay(mv.at);
        const key = `${day}|${mv.kind}`;
        const g = moveGroups[key] = moveGroups[key] || { at: mv.at, kind: mv.kind, qty: 0, codes: new Set() };
        if (String(mv.at) > String(g.at)) g.at = mv.at;
        g.qty += (mv.d_a || 0) + (mv.d_b || 0) + (mv.d_defect || 0);
        g.codes.add(mv.code || '');
    });
    Object.values(moveGroups).forEach(g => events.push({
        at: g.at, kind: 'stock', label: `재고 · ${g.kind}`,
        text: `${g.codes.size}개 상품${g.kind === '최종재고' ? '' : ` · ${g.qty > 0 ? '+' : ''}${g.qty.toLocaleString('ko-KR')}개`}`,
    }));
    events.sort((a, b) => new Date(b.at) - new Date(a.at));

    const settleTotal = d.settles.reduce((s, r) => s + (Number(r.total) || 0), 0);
    const joined = new Date(d.profile.created_at || Date.now());
    const daysSince = Math.max(0, Math.floor((Date.now() - joined.getTime()) / 86400000));
    return { typeRows, monthRows, events, settleTotal, daysSince, last: events[0] || null };
}

function renderSellerUsage(d) {
    const s = sellerUsageSummary(d);
    const card = (title, value, sub, color) => `
        <div class="rounded-xl border border-slate-200 p-3 ${color}">
            <div class="text-[11px] font-bold text-slate-500">${title}</div>
            <div class="text-lg font-black text-slate-900 mt-0.5">${value}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">${sub}</div>
        </div>`;
    const shippedAll = s.typeRows.reduce((n, r) => n + r.shipped, 0);
    const lastText = s.last ? `${usageKstDay(s.last.at)} · ${s.last.label}` : '아직 이용 없음';

    const cards = `
        <div class="grid grid-cols-2 md:grid-cols-5 gap-2">
            ${card('가입 후', `${s.daysSince.toLocaleString('ko-KR')}일`, `가입일 ${usageKstDay(d.profile.created_at) || '-'}`, 'bg-white')}
            ${card('주문 접수', `${d.orders.length.toLocaleString('ko-KR')}건`, `출고완료 ${shippedAll.toLocaleString('ko-KR')}건`, 'bg-indigo-50/40')}
            ${card('사입팀 픽업요청', `${d.pickups.length.toLocaleString('ko-KR')}번`, d.pickups[0] ? `마지막 ${usageKstDay(d.pickups[0].created_at)}` : '-', 'bg-amber-50/40')}
            ${card('정산서', `${d.settles.length.toLocaleString('ko-KR')}장`, `합계 ${usageWon(s.settleTotal)}`, 'bg-emerald-50/40')}
            ${card('마지막 이용', s.last ? usageKstDay(s.last.at) : '-', s.last ? escapeHtml(s.last.label) : '아직 이용 없음', 'bg-white')}
        </div>`;

    const typeTable = `
        <div>
            <h4 class="font-bold text-slate-800 mb-2">접수 종류별</h4>
            <div class="overflow-x-auto"><table class="w-full text-xs border border-slate-200 rounded-lg overflow-hidden whitespace-nowrap">
                <thead class="bg-slate-100 text-slate-600"><tr>
                    <th class="p-2 text-left">종류</th><th class="p-2 text-right">접수</th><th class="p-2 text-right">출고완료</th><th class="p-2 text-center">처음 접수</th><th class="p-2 text-center">마지막 접수</th>
                </tr></thead>
                <tbody class="divide-y divide-slate-100">${s.typeRows.map(r => `
                    <tr class="${r.count ? '' : 'text-slate-300'}">
                        <td class="p-2 font-bold">${escapeHtml(r.label)}</td>
                        <td class="p-2 text-right font-mono">${r.count.toLocaleString('ko-KR')}건</td>
                        <td class="p-2 text-right font-mono">${r.shipped.toLocaleString('ko-KR')}건</td>
                        <td class="p-2 text-center">${r.first || '-'}</td>
                        <td class="p-2 text-center">${r.last || '-'}</td>
                    </tr>`).join('')}
                    <tr class="${d.pickups.length ? '' : 'text-slate-300'}">
                        <td class="p-2 font-bold">사입팀 픽업요청</td>
                        <td class="p-2 text-right font-mono">${d.pickups.length.toLocaleString('ko-KR')}번</td>
                        <td class="p-2 text-right font-mono">완료 ${d.pickups.filter(x => x.status === '완료').length}</td>
                        <td class="p-2 text-center">${d.pickups.length ? usageKstDay(d.pickups[d.pickups.length - 1].created_at) : '-'}</td>
                        <td class="p-2 text-center">${d.pickups.length ? usageKstDay(d.pickups[0].created_at) : '-'}</td>
                    </tr>
                </tbody>
            </table></div>
        </div>`;

    const n = v => v ? v.toLocaleString('ko-KR') : '<span class="text-slate-300">-</span>';
    const monthTable = `
        <div>
            <h4 class="font-bold text-slate-800 mb-2">월별 이용</h4>
            ${s.monthRows.length ? `<div class="overflow-x-auto max-h-72 overflow-y-auto border border-slate-200 rounded-lg"><table class="w-full text-xs whitespace-nowrap">
                <thead class="bg-slate-100 text-slate-600 sticky top-0"><tr>
                    <th class="p-2 text-left">월</th>
                    ${USAGE_TYPES.map(t => `<th class="p-2 text-right">${escapeHtml(ORDER_TYPE_LABEL[t] || t)}</th>`).join('')}
                    <th class="p-2 text-right">픽업요청</th><th class="p-2 text-right">재고 입고</th><th class="p-2 text-right">재고 출고</th><th class="p-2 text-right">정산 금액</th>
                </tr></thead>
                <tbody class="divide-y divide-slate-100">${s.monthRows.map(r => `
                    <tr>
                        <td class="p-2 font-bold whitespace-nowrap">${r.month}</td>
                        ${USAGE_TYPES.map(t => `<td class="p-2 text-right font-mono">${n(r[t])}</td>`).join('')}
                        <td class="p-2 text-right font-mono">${n(r.pickup)}</td>
                        <td class="p-2 text-right font-mono">${n(r.stockIn)}</td>
                        <td class="p-2 text-right font-mono">${n(r.stockOut)}</td>
                        <td class="p-2 text-right font-mono">${r.settleCount ? usageWon(r.settle) : '<span class="text-slate-300">-</span>'}</td>
                    </tr>`).join('')}
                </tbody>
            </table></div>` : `<div class="text-slate-400 text-xs py-4 text-center border border-dashed border-slate-200 rounded-lg">아직 이용 기록이 없습니다.</div>`}
        </div>`;

    const shownEvents = s.events.slice(0, 60);
    const eventList = `
        <div>
            <h4 class="font-bold text-slate-800 mb-2">최근 내역 <span class="text-[11px] font-normal text-slate-400">(같은 날 같은 종류는 한 줄로 묶음${s.events.length > 60 ? ` · 최근 60줄만, 전체는 엑셀` : ''})</span></h4>
            ${shownEvents.length ? `<div class="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">${shownEvents.map(e => `
                <div class="flex items-start gap-2 px-3 py-2 text-xs">
                    <span class="w-[92px] shrink-0 text-slate-500 font-mono">${usageKstDay(e.at)}</span>
                    <span class="shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${USAGE_KIND_CLASS[e.kind] || ''}">${escapeHtml(e.label)}</span>
                    <span class="text-slate-700 min-w-0 break-all">${escapeHtml(e.text)}</span>
                    ${e.token && typeof settleLink === 'function' ? `<a href="${escapeHtml(settleLink(e.token))}" target="_blank" class="ml-auto shrink-0 text-indigo-600 font-bold hover:underline">보기</a>` : ''}
                </div>`).join('')}</div>` : `<div class="text-slate-400 text-xs py-4 text-center border border-dashed border-slate-200 rounded-lg">아직 이용 기록이 없습니다.</div>`}
        </div>`;

    const warn = d.warn.length
        ? `<div class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">일부 자료를 못 읽었습니다: ${escapeHtml(d.warn.join(' / '))}</div>` : '';

    document.getElementById('seller-usage-body').innerHTML = `
        ${warn}
        ${cards}
        ${typeTable}
        ${monthTable}
        ${eventList}
        <p class="text-[11px] text-slate-400">관리자만 보는 창입니다. 주문은 이 아이디로 접수된 것만, 정산서·재고 기록은 상호(상호통일 이름 포함)로 찾습니다. 휴지통으로 지운 주문은 빠집니다.</p>`;
}

function downloadSellerUsageExcel() {
    const d = sellerUsageData;
    if (!d || typeof XLSX === 'undefined') return;
    const s = sellerUsageSummary(d);
    const wb = XLSX.utils.book_new();
    const sheet = (rows, widths) => { const ws = XLSX.utils.aoa_to_sheet(rows); ws['!cols'] = widths.map(w => ({ wch: w })); return ws; };
    XLSX.utils.book_append_sheet(wb, sheet([
        ['상호', d.profile.company || ''], ['가입일', formatKstDateTime(d.profile.created_at)], ['이메일', d.profile.email || ''],
        ['주문 접수(건)', d.orders.length], ['사입팀 픽업요청(번)', d.pickups.length], ['정산서(장)', d.settles.length], ['정산 합계(원)', s.settleTotal],
        ['마지막 이용', s.last ? `${usageKstDay(s.last.at)} ${s.last.label}` : ''], [],
        ['종류', '접수', '출고완료', '처음 접수', '마지막 접수'],
        ...s.typeRows.map(r => [r.label, r.count, r.shipped, r.first, r.last]),
    ], [20, 14, 10, 14, 14]), '요약');
    XLSX.utils.book_append_sheet(wb, sheet([
        ['월', ...USAGE_TYPES.map(t => ORDER_TYPE_LABEL[t] || t), '픽업요청', '재고 입고', '재고 출고', '정산 금액'],
        ...s.monthRows.map(r => [r.month, ...USAGE_TYPES.map(t => r[t] || 0), r.pickup, r.stockIn, r.stockOut, r.settle]),
    ], [10, 10, 12, 12, 10, 10, 10, 10, 12]), '월별');
    XLSX.utils.book_append_sheet(wb, sheet([
        ['날짜', '종류', '내용'],
        ...s.events.map(e => [usageKstDay(e.at), e.label, e.text]),
    ], [12, 20, 60]), '전체 내역');
    const p = getKstParts(new Date());
    XLSX.writeFile(wb, `밤낮딜리버리_이용내역_${(d.profile.company || '업체').replace(/[\\/:*?"<>|]/g, '')}_${p.y}-${p.m}-${p.d}.xlsx`);
}
