// 엑셀 '사용 범위' 바로잡기 (2026-12-21, 이치 거래처 65건 중 29건만 읽힌 문제)
//  엑셀 파일 안에는 "어디까지 내용이 있다"는 표시(dimension)가 따로 저장되는데,
//  우리 풀필먼트 양식은 이 표시가 31줄(주문 29건)까지로 되어 있습니다.
//  어떤 프로그램은 줄을 더 적어도 이 표시를 고치지 않고 저장해서, 사이트가 29건까지만 읽었습니다.
//  → 파일을 읽을 때마다 실제로 글자가 있는 칸을 모두 살펴 범위를 다시 정합니다. (xlsx.bundle.js 바로 뒤에 넣기)
(function () {
    if (!window.XLSX || XLSX.__fullRef) return;
    XLSX.__fullRef = true;
    function fixRef(ws) {
        if (!ws || typeof ws !== 'object') return;
        let r0 = Infinity, c0 = Infinity, r1 = -1, c1 = -1;
        for (const k in ws) {
            if (k.charCodeAt(0) === 33) continue;   // '!ref' 같은 설정 칸은 건너뜀
            const a = XLSX.utils.decode_cell(k);
            if (!(a.r >= 0 && a.c >= 0)) continue;
            if (a.r < r0) r0 = a.r; if (a.c < c0) c0 = a.c;
            if (a.r > r1) r1 = a.r; if (a.c > c1) c1 = a.c;
        }
        if (r1 < 0) return;
        const old = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
        const s = { r: Math.min(r0, old ? old.s.r : r0), c: Math.min(c0, old ? old.s.c : c0) };
        const e = { r: Math.max(r1, old ? old.e.r : r1), c: Math.max(c1, old ? old.e.c : c1) };
        ws['!ref'] = XLSX.utils.encode_range({ s, e });
    }
    const read = XLSX.read;
    XLSX.read = function () {
        const wb = read.apply(this, arguments);
        try { Object.values((wb && wb.Sheets) || {}).forEach(fixRef); } catch (err) { console.warn('엑셀 범위 바로잡기 실패', err); }
        return wb;
    };
})();
