// =====================================================================
// 재고 출고 화면 연습 모드 (/picking?demo=1) - 2026-12-05 대표님 요청
//  실제 DB 에 연결하지 않고, 이 브라우저 안의 가짜 재고·주문으로 화면을 그대로 써 봅니다.
//  [출고확정]·[재고 차감]·되돌리기를 눌러도 실제 데이터는 하나도 바뀌지 않습니다.
//  연습 엑셀(시트 '재고', '주문')을 올리면 그 내용으로 바꿔 볼 수 있습니다.
// =====================================================================
window.PICKING_DEMO = (function () {
    const on = new URLSearchParams(location.search).has('demo');
    const ago = m => new Date(Date.now() - m * 60000).toISOString();
    let db;

    const STOCK_HEAD = ['거래처', '도매처', '도매상품명', '컬러', '사이즈', '쇼핑몰상품명', '상품화재고', '미상품화재고', '위치'];
    const ORDER_HEAD = ['주문번호', '거래처', '받는분', '주문상품명', '도매처', '도매상품명', '수량', '접수종류', '출고상태'];
    // 연습용 기본 자료 (가짜 업체·가짜 받는분)
    const SAMPLE_STOCK = [
        ['연습샵A', '미기재', '페민가디건', '베이지', 'FREE', '페민가디건/베이지', 3, 0, 'A-4'],
        ['연습샵A', '미기재', '멜로우가디건', '', '', '멜로우가디건', 1, 0, 'A-4'],
        ['연습샵A', '미기재', '쿠마니트', '아이보리', 'FREE', '쿠마니트/아이보리', 0, 2, 'D-2'],
        ['연습샵A', '미기재', '미유니트', '밤색', 'FREE', '미유니트/밤색', 2, 0, 'A-4'],
        ['연습샵B', '모던', '래글런돌돌이니트', '옐로우', 'FREE', '래글런돌돌이니트/옐로우', 1, 0, '가-7'],
        ['연습샵B', '럭키룸', '캐시원온보트넥니트', '베이지', 'FREE', '캐시원온보트넥니트/베이지', 2, 0, '가-7'],
        ['연습샵A', '동대문', '앙고라 V넥', '베이지', 'FREE', '', 2, 0, 'B-1'],   // 재고 이름이 주문 상품명과 아주 다른 경우
    ];
    const SAMPLE_ORDERS = [
        [1, '연습샵A', '가짜1', '(킵)페민가디건/베이지/1개', '', '', 1, '풀필먼트', '미출고'],
        [2, '연습샵A', '가짜2', '(합)(킵)페민가디건/베이지/1개', '', '', 1, '풀필먼트', '미출고'],
        [3, '연습샵A', '가짜3', '(킵)멜로우가디건/1개', '', '', 1, '풀필먼트', '미출고'],
        [4, '연습샵A', '가짜4', '(킵)멜로우가디건/1개', '', '', 1, '풀필먼트', '미출고'],
        [5, '연습샵A', '가짜5', '(킵)쿠마니트/아이보리/1개', '', '', 1, '풀필먼트', '미출고'],
        [6, '연습샵A', '가짜6', '(킵)없는니트/블랙/1개', '', '', 1, '풀필먼트', '미출고'],
        [7, '연습샵A', '가짜7', '미유니트/밤색/1개', '', '', 1, '풀필먼트', '미출고'],
        [8, '연습샵B', '가짜8', '(합)(킵)래글런돌돌이니트/옐로우/프리/1개', '', '', 1, '풀필먼트', '미출고'],
        [9, '연습샵A', '가짜9', '(킵)데이 울 앙고라 니트/베이지/1개', '', '', 1, '풀필먼트', '미출고'],
        [10, '연습샵B', '가짜10', '(킵)캐시원온보트넥니트/베이지/프리/1개', '', '', 1, '풀필먼트', '미출고'],
    ];

    function build(stockRows, orderRows) {
        const t = { products: [], inventory: [], product_aliases: [], order_stock_picks: [], company_aliases: [], orders: [] };
        stockRows.forEach((r, i) => {
            const [company, wc, wp, color, size, mall, a, b, loc] = r;
            if (!company || !wp) return;
            const id = i + 1;
            t.products.push({ id, code: 'P' + String(900000 + id), company: String(company), wholesale_company: String(wc || ''), wholesale_product: String(wp),
                color: String(color || ''), size: String(size || ''), mall_names: mall ? [{ platform: '', name: String(mall) }] : [], deleted_at: null });
            t.inventory.push({ product_id: id, company: String(company), qty_a: Number(a) || 0, qty_b: Number(b) || 0, qty_defect: 0, location: String(loc || '') });
        });
        const n = orderRows.length;
        orderRows.forEach((r, i) => {
            const [no, company, recipient, product, wc, wp, qty, kind, ship] = r;
            if (!company || !product) return;
            t.orders.push({ id: 'demo-' + (i + 1), order_no: Number(no) || i + 1, item_no: 1, seller_company: String(company), recipient: String(recipient || ''),
                product: String(product), wholesale_company: String(wc || ''), wholesale_product: String(wp || ''), qty: Number(qty) || 1,
                created_at: ago((n - i) * 5), order_type: /일반|당일|택배/.test(String(kind || '')) && !/풀필/.test(String(kind || '')) ? 'general' : 'fulfillment',
                ship_status: /완료/.test(String(ship || '')) ? '출고완료' : '미출고' });
        });
        return t;
    }

    // supabase 흉내: from(표).select().eq().gte().lt().or().in().is().order().range() / update / insert / rpc
    function query(table) {
        const f = []; let patch = null, insertRow = null, single = false, sort = [];
        const q = {
            select() { return q; }, order(col) { sort.push(col); return q; }, range() { return q; }, single() { single = true; return q; },
            eq(c, v) { f.push(r => String(r[c]) === String(v)); return q; },
            is(c, v) { f.push(r => (r[c] ?? null) === v); return q; },
            gte(c, v) { f.push(r => String(r[c]) >= v); return q; },
            lt(c, v) { f.push(r => String(r[c]) < v); return q; },
            in(c, list) { f.push(r => list.map(String).includes(String(r[c]))); return q; },
            or(expr) {
                const conds = expr.split(',').map(s => { const [col, , pat] = s.split(/\.(like)\./); return { col, re: new RegExp(pat.split('*').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')) }; });
                f.push(r => conds.some(c => c.re.test(String(r[c.col] ?? '')))); return q;
            },
            update(p) { patch = p; return q; },
            insert(row) { insertRow = row; return q; },
            then(ok, bad) {
                const rows = db[table] || [];
                let data;
                if (insertRow) { const r = { id: rows.length + 1, ...insertRow }; rows.push(r); data = [r]; }
                else {
                    data = rows.filter(r => f.every(fn => fn(r)));
                    if (patch) data.forEach(r => Object.assign(r, patch));
                    else data = data.slice().sort((a, b) => { for (const c of sort) { if (a[c] < b[c]) return -1; if (a[c] > b[c]) return 1; } return 0; });
                }
                return Promise.resolve({ data: single ? data[0] || null : data, error: null }).then(ok, bad);
            },
        };
        return q;
    }
    function rpc(name, args) {
        const inv = id => db.inventory.find(r => r.product_id === id);
        if (name === 'inventory_pick') {
            const todo = args.p_items.filter(it => !db.order_stock_picks.some(p => p.order_id === it.order_id));
            for (const it of todo) {
                const need = todo.filter(x => x.product_id === it.product_id).reduce((s, x) => s + x.qty, 0);
                if (!inv(it.product_id) || (inv(it.product_id).qty_a + (inv(it.product_id).qty_b || 0)) < need) return Promise.resolve({ data: null, error: { message: '재고가 모자랍니다. (연습 화면)' } });
            }
            todo.forEach(it => { const r = inv(it.product_id), a = Math.min(it.qty, r.qty_a), b = it.qty - a; r.qty_a -= a; r.qty_b = (r.qty_b || 0) - b; db.order_stock_picks.push({ order_id: it.order_id, product_id: it.product_id, qty: it.qty, qty_b: b, picked_at: new Date().toISOString() }); });
            return Promise.resolve({ data: todo.length, error: null });
        }
        if (name === 'inventory_unpick') {
            const i = db.order_stock_picks.findIndex(p => p.order_id === args.p_order_id);
            if (i >= 0) { const [p] = db.order_stock_picks.splice(i, 1); inv(p.product_id).qty_a += p.qty - (p.qty_b || 0); inv(p.product_id).qty_b = (inv(p.product_id).qty_b || 0) + (p.qty_b || 0); }
            return Promise.resolve({ data: i >= 0, error: null });
        }
        return Promise.resolve({ data: null, error: { message: 'unknown' } });
    }

    function sampleBook() {
        const wb = XLSX.utils.book_new();
        const s = XLSX.utils.aoa_to_sheet([STOCK_HEAD, ...SAMPLE_STOCK]);
        const o = XLSX.utils.aoa_to_sheet([ORDER_HEAD, ...SAMPLE_ORDERS]);
        s['!cols'] = STOCK_HEAD.map(h => ({ wch: /상품명/.test(h) ? 26 : 12 }));
        o['!cols'] = ORDER_HEAD.map(h => ({ wch: /상품명/.test(h) ? 40 : 10 }));
        XLSX.utils.book_append_sheet(wb, s, '재고');
        XLSX.utils.book_append_sheet(wb, o, '주문');
        return wb;
    }
    function rowsOf(wb, name) {
        const ws = wb.Sheets[name];
        if (!ws) return null;
        return XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' }).slice(1).filter(r => r.some(v => String(v).trim()));
    }

    function mountBar(reload) {
        const bar = document.createElement('div');
        bar.id = 'demo-bar';
        bar.className = 'bg-amber-100 border-b-2 border-amber-400 text-amber-900 text-sm px-4 py-3 flex flex-wrap items-center gap-2';
        bar.innerHTML = `<b>🧪 연습 화면</b><span>가짜 재고·주문으로 보여 줍니다. 무엇을 눌러도 <b>실제 데이터는 바뀌지 않습니다.</b> (새로고침하면 처음 상태로)</span>
            <span class="ml-auto flex gap-2 flex-wrap">
                <button id="demo-dl" class="px-3 py-1.5 bg-white border border-amber-400 rounded-lg font-bold text-xs">① 연습 엑셀 받기</button>
                <label class="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold text-xs cursor-pointer">② 고친 엑셀 올리기<input id="demo-up" type="file" accept=".xlsx,.xls" class="hidden"></label>
                <button id="demo-reset" class="px-3 py-1.5 bg-white border border-amber-400 rounded-lg font-bold text-xs">처음 자료로</button>
            </span>`;
        document.body.prepend(bar);
        // 연습 화면은 실제 DB 를 안 쓰므로 '실제 DB 연결' 빨간 띠는 치움
        const dropBanner = () => document.getElementById('test-site-banner')?.remove();
        dropBanner(); document.addEventListener('DOMContentLoaded', () => setTimeout(dropBanner, 0));
        document.getElementById('demo-dl').onclick = () => XLSX.writeFile(sampleBook(), '재고출고_연습엑셀.xlsx');
        document.getElementById('demo-reset').onclick = () => { db = build(SAMPLE_STOCK, SAMPLE_ORDERS); reload(); };
        document.getElementById('demo-up').onchange = async e => {
            const file = e.target.files[0]; e.target.value = '';
            if (!file) return;
            try {
                const wb = XLSX.read(await file.arrayBuffer());
                const s = rowsOf(wb, '재고'), o = rowsOf(wb, '주문');
                if (!s || !o) { alert("엑셀에 '재고' 시트와 '주문' 시트가 둘 다 있어야 합니다.\n① 연습 엑셀 받기로 받은 파일을 고쳐서 올려 주세요."); return; }
                db = build(s, o);
                alert(`올렸습니다. 재고 상품 ${db.products.length}개 · 주문 ${db.orders.length}건 (연습 화면에만 들어갑니다)`);
                reload();
            } catch (err) { alert('엑셀을 읽지 못했습니다.\n' + err.message); }
        };
    }

    function client() {
        db = build(SAMPLE_STOCK, SAMPLE_ORDERS);
        return { from: query, rpc };
    }
    return { on, client, mountBar, sampleBook };
})();
