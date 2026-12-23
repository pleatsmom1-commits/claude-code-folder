// =====================================================================
// 로그인 2차 인증 + 로그인 팝업 공지 (index.html 에서 씀)
//  DB: supabase/login_security.sql   서버: worker/mfa.js (/api/mfa/*)
//  - BamnatMfa.gate()        : 로그인 직후 — 기억된 기기면 통과, 처음 보는 기기면 인증번호 화면
//  - BamnatMfa.openSetup()   : [로그인 보안 설정] 창 (휴대폰 확인 + 예비번호 정하기)
//  - BamnatMfa.renderMyPage(): [내 정보] 로그인 보안 칸 (번호·예비번호 바꾸기, 기억된 기기 지우기)
//  - BamnatMfa.adminButton() : 관리자 [셀러 관리] 줄의 [2차 인증 초기화]
//  - BamnatPopups            : 관리자 [로그인 팝업 공지] 탭 + 셀러 로그인 때 팝업
//  DB 설정 전(함수가 없을 때)에는 아무것도 막지 않고 지금처럼 들어갑니다.
// =====================================================================
(function () {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const sb = () => (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
    const $ = id => document.getElementById(id);
    // 인증 창(mfa-screen)이 떠 있으면 그 안에서 먼저 찾기 — [내 정보]에 같은 이름의 칸이 남아 있어도 헷갈리지 않게
    const m = id => {
        const scr = document.getElementById('mfa-screen');
        return (scr && !scr.classList.contains('hidden') && scr.querySelector('#' + id)) || document.getElementById(id);
    };
    const kst = iso => {
        if (!iso) return '';
        const d = new Date(new Date(iso).getTime() + 9 * 3600e3);
        const p = n => String(n).padStart(2, '0');
        return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };
    const kstToday = () => kst(new Date().toISOString()).slice(0, 10);
    const kstDayPlus = n => kst(new Date(Date.now() + n * 86400e3).toISOString()).slice(0, 10);

    // ---------------------------------------------------------------
    // 이 브라우저(기기)의 번호 — 계정마다 하나, 이 기기에만 저장
    // ---------------------------------------------------------------
    function deviceToken(uid) {
        const key = 'bamnat.mfaDevice.' + uid;
        let t = null;
        try { t = localStorage.getItem(key); } catch (e) {}
        if (!/^[0-9a-f]{64}$/.test(t || '')) {
            const a = new Uint8Array(32);
            crypto.getRandomValues(a);
            t = [...a].map(b => b.toString(16).padStart(2, '0')).join('');
            try { localStorage.setItem(key, t); } catch (e) {}
        }
        return t;
    }
    function deviceLabel() {
        const ua = navigator.userAgent || '';
        const os = /iPhone/.test(ua) ? '아이폰' : /iPad/.test(ua) ? '아이패드' : /Android/.test(ua) ? '안드로이드폰'
            : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '알 수 없는 기기';
        const br = /KAKAOTALK/i.test(ua) ? '카카오톡' : /Whale/.test(ua) ? '웨일' : /SamsungBrowser/.test(ua) ? '삼성 인터넷'
            : /Edg\//.test(ua) ? '엣지' : /Firefox|FxiOS/.test(ua) ? '파이어폭스' : /CriOS|Chrome/.test(ua) ? '크롬' : /Safari/.test(ua) ? '사파리' : '브라우저';
        return `${os} · ${br}`;
    }

    // 쉬운 예비번호 (DB 의 mfa_spare_weak 과 같은 규칙, 미리 알려주기용)
    function spareWeak(p, phone) {
        if (!/^\d{6}$/.test(p)) return '예비번호는 숫자 6자리로 정해 주세요.';
        if (/^(\d)\1{5}$/.test(p)) return '같은 숫자만 쓴 번호는 쓸 수 없어요.';
        let up = true, down = true;
        for (let i = 1; i < 6; i++) {
            if ((+p[i] - +p[i - 1] + 10) % 10 !== 1) up = false;
            if ((+p[i - 1] - +p[i] + 10) % 10 !== 1) down = false;
        }
        if (up || down) return '123456 처럼 이어지는 숫자는 쓸 수 없어요.';
        if (p.slice(0, 2) === p.slice(2, 4) && p.slice(2, 4) === p.slice(4, 6)) return '같은 두 자리가 반복되는 번호는 쓸 수 없어요.';
        if (p.slice(0, 3) === p.slice(3)) return '같은 세 자리가 반복되는 번호는 쓸 수 없어요.';
        const d = String(phone || '').replace(/\D/g, '');
        if (d.length >= 4 && p.includes(d.slice(-4))) return '휴대폰 번호 뒷자리가 들어간 번호는 쓸 수 없어요.';
        return null;
    }

    let lastApiCode = null;
    async function api(action, body) {
        const { data } = await sb().auth.getSession();
        const token = data?.session?.access_token;
        if (!token) return { error: '로그인이 풀렸어요. 다시 로그인해 주세요.' };
        try {
            const res = await fetch('/api/mfa/' + action, {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            const j = await res.json().catch(() => ({}));
            lastApiCode = res.ok ? null : j.code;
            if (!res.ok) return { error: j.error || `처리하지 못했어요. (HTTP ${res.status})`, code: j.code, locked_until: j.locked_until };
            return j;
        } catch (e) {
            return { error: '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.' };
        }
    }

    // ---------------------------------------------------------------
    // 화면 틀 (로그인 창 자리에 뜨는 카드 / 가운데 뜨는 창)
    // ---------------------------------------------------------------
    let ctx = null;   // { uid, phone, state, onDone, voluntary }
    let timer = null;

    function ensureRoot() {
        let root = $('mfa-screen');
        if (!root) {
            root = document.createElement('div');
            root.id = 'mfa-screen';
            root.className = 'hidden fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-sm flex items-start sm:items-center justify-center p-4 overflow-y-auto';
            document.body.appendChild(root);
        }
        return root;
    }
    function showCard(html, tone) {
        const root = ensureRoot();
        const border = { amber: 'border-amber-300', violet: 'border-violet-300', indigo: 'border-indigo-300' }[tone] || 'border-slate-200';
        root.innerHTML = `<div class="w-full max-w-md my-8 bg-white rounded-2xl shadow-2xl border-2 ${border} p-6 sm:p-7 space-y-4 text-slate-800">${html}</div>`;
        root.classList.remove('hidden');
        root.classList.add('flex');
        const first = root.querySelector('input:not([type=checkbox]):not([readonly])');
        if (first) setTimeout(() => first.focus(), 50);
    }
    function closeCard() {
        clearInterval(timer);
        const root = $('mfa-screen');
        if (root) { root.classList.add('hidden'); root.classList.remove('flex'); root.innerHTML = ''; }
    }
    function setMsg(text, ok) {
        const el = m('mfa-msg');
        if (!el) return;
        el.className = 'text-xs font-bold text-center ' + (ok ? 'text-emerald-700' : 'text-rose-600');
        el.textContent = text || '';
        if (!ok && lastApiCode === 'locked') offerRequest();
    }
    // 10번 틀려 잠기면: 관리자에게 초기화 요청 버튼 (관리자가 전화로 본인 확인 뒤 초기화)
    function offerRequest() {
        const msg = m('mfa-msg');
        if (!msg || m('mfa-reset-req')) return;
        msg.insertAdjacentHTML('afterend', `<div id="mfa-reset-req" class="border border-rose-200 bg-rose-50 rounded-lg p-3 space-y-2 text-center">
            <p class="text-[11px] text-rose-700 leading-relaxed">휴대폰 인증번호도 예비번호도 모르겠다면<br>관리자에게 2차 인증 <b>초기화를 요청</b>할 수 있어요.</p>
            <button type="button" id="mfa-reset-btn" onclick="BamnatMfa._requestReset()" class="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-xs">관리자에게 초기화 요청하기</button>
            <p class="text-[10px] text-slate-500">요청하면 밤낮딜리버리가 <b>가입하신 번호로 전화</b>해 본인인지 확인한 뒤 초기화해 드려요.</p></div>`);
    }
    async function requestReset() {
        const btn = m('mfa-reset-btn');
        busy(btn, true, true);
        const r = await api('reset-request', {});
        busy(btn, false);
        const box = m('mfa-reset-req');
        if (r.error) { if (box) box.querySelector('p').textContent = r.error; return; }
        if (box) box.innerHTML = `<p class="text-xs font-bold text-emerald-700">✅ ${r.already ? '이미 요청했어요.' : '요청을 보냈어요.'} 밤낮딜리버리가 가입하신 번호로 연락드릴게요.</p>
            <p class="text-[10px] text-slate-500">초기화되면 다시 로그인해서 처음부터 설정하면 돼요.</p>`;
    }
    function busy(btn, on, label) {
        if (!btn) return;
        btn.disabled = on;
        if (label) btn.dataset.label = btn.dataset.label || btn.textContent;
        btn.textContent = on ? '잠시만요…' : (btn.dataset.label || btn.textContent);
    }
    function startTimer(id) {
        clearInterval(timer);
        let left = 180;
        const tick = () => {
            const el = m(id);
            if (!el) { clearInterval(timer); return; }
            el.textContent = left > 0 ? `남은 시간 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '시간이 지났어요. [번호 다시 받기]를 눌러 주세요.';
            if (left-- <= 0) clearInterval(timer);
        };
        tick();
        timer = setInterval(tick, 1000);
    }
    const lockText = until => `10번 틀려서 ${kst(until).slice(11, 16)}까지 잠겼어요. 그 뒤에 다시 해 주세요.`;
    const footer = () => ctx.voluntary
        ? `<button type="button" onclick="BamnatMfa.close()" class="w-full text-xs text-slate-500 hover:underline">나중에 하기</button>`
        : (ctx.state?.state === 'setup' && ctx.state?.can_skip
            ? `<button type="button" id="mfa-skip" onclick="BamnatMfa._skip()" class="w-full py-2 border rounded-lg text-sm font-bold text-slate-600 hover:bg-slate-50">다음에 할게요</button>
               <p class="text-[11px] text-slate-400 text-center -mt-1">${esc(kst(ctx.state.skip_until).slice(5, 10).replace('-', '월 '))}일까지만 미룰 수 있어요. 그 뒤에는 꼭 설정해야 들어올 수 있어요.</p>`
            : '') + `<button type="button" onclick="BamnatMfa.logout()" class="w-full text-xs text-slate-500 hover:underline">다른 아이디로 로그인 (로그아웃)</button>`;
    const rememberBox = `<label class="flex items-center gap-2 text-xs text-slate-700 bg-slate-50 rounded-lg px-3 py-2 cursor-pointer">
            <input type="checkbox" id="mfa-remember" checked class="w-4 h-4 accent-indigo-600"> 이 기기 기억하기 (정기 확인 전까지 비밀번호만)</label>
        <p class="text-[11px] text-slate-400 -mt-2 px-1">PC방·남의 컴퓨터처럼 여러 사람이 쓰는 기기면 체크를 꺼 주세요.</p>`;

    // ---------------------------------------------------------------
    // ① 처음 보는 기기: 인증번호
    // ---------------------------------------------------------------
    function showCode() {
        const s = ctx.state;
        showCard(`
            <div class="text-center"><div class="text-3xl">🔐</div>
                <h2 class="text-lg font-black mt-1">${s.periodic ? `${esc(s.device_days)}일마다 하는 정기 확인이에요` : '처음 쓰는 기기예요'}</h2>
                <p class="text-xs text-slate-500 mt-1 leading-relaxed">${s.periodic ? '평소 쓰던 기기도 안전을 위해 가끔 한 번 더 확인해요.<br>' : ''}다른 사람이 내 정보를 보지 못하도록<br>등록된 휴대폰 <b class="text-slate-800">${esc(s.phone_masked)}</b>으로 인증번호를 보내 확인할게요.</p>
                <p class="text-[11px] text-slate-500 bg-slate-50 rounded-lg py-1 mt-2">${esc(deviceLabel())}</p></div>
            ${s.locked_until ? `<p class="text-sm font-bold text-rose-600 text-center">${esc(lockText(s.locked_until))}</p>
                <div class="text-center"><button type="button" onclick="BamnatMfa._lockedHelp()" class="text-xs font-bold text-rose-600 underline">휴대폰·예비번호를 모두 모르겠어요</button></div>` : ''}
            <button type="button" id="mfa-send" onclick="BamnatMfa._send('login')" class="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg text-sm">인증번호 받기</button>
            <div id="mfa-code-area" class="hidden space-y-3">
                <input id="mfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="인증번호 6자리"
                    onkeydown="if(event.key==='Enter')BamnatMfa._verify('login')"
                    class="w-full px-3 py-3 border-2 border-indigo-300 rounded-lg text-2xl text-center tracking-[0.4em] font-black focus:outline-indigo-500">
                <p id="mfa-timer" class="text-center text-xs text-rose-600 font-bold"></p>
                ${rememberBox}
                <button type="button" id="mfa-ok" onclick="BamnatMfa._verify('login')" class="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-sm">확인</button>
            </div>
            <p id="mfa-msg" class="text-xs font-bold text-center text-rose-600"></p>
            <div class="flex justify-between text-[11px]">
                <button type="button" onclick="BamnatMfa._send('login')" class="text-slate-500 underline">번호 다시 받기</button>
                ${s.has_spare ? `<button type="button" onclick="BamnatMfa._spareScreen()" class="text-indigo-600 font-bold underline">휴대폰이 없어요 → 예비번호로</button>` : ''}
            </div>
            <p class="text-[10px] text-slate-400 text-center">카톡이 안 오면 같은 번호가 문자로 가요. 휴대폰 번호가 바뀌었는데 예비번호도 모르면 밤낮딜리버리 카카오 채널로 문의해 주세요.</p>
            ${footer()}`, 'amber');
    }

    // ---------------------------------------------------------------
    // ② 휴대폰이 없을 때: 예비번호
    // ---------------------------------------------------------------
    function showSpare() {
        showCard(`
            <div class="text-center"><div class="text-3xl">🔑</div>
                <h2 class="text-lg font-black mt-1">예비번호로 들어가기</h2>
                <p class="text-xs text-slate-500 mt-1">처음에 직접 정한 예비번호 6자리를 넣어 주세요.</p></div>
            <input id="mfa-spare" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="●●●●●●"
                onkeydown="if(event.key==='Enter')BamnatMfa._spare()"
                class="w-full px-3 py-3 border-2 border-indigo-300 rounded-lg text-2xl text-center tracking-[0.5em] font-black focus:outline-indigo-500">
            ${rememberBox}
            <button type="button" id="mfa-ok" onclick="BamnatMfa._spare()" class="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-sm">확인</button>
            <p id="mfa-msg" class="text-xs font-bold text-center text-rose-600"></p>
            <div class="text-[11px] bg-amber-50 border border-amber-200 rounded-lg p-2 text-amber-900 leading-relaxed">예비번호로 들어가면 <b>등록된 휴대폰으로 "예비번호로 로그인했어요" 알림</b>이 가요. 본인이 아니면 바로 알 수 있어요.</div>
            <button type="button" onclick="BamnatMfa._codeScreen()" class="w-full text-[11px] text-slate-500 underline">← 인증번호로 돌아가기</button>
            ${footer()}`, 'amber');
    }

    // ---------------------------------------------------------------
    // ③ 처음 한 번: 로그인 보안 설정 (휴대폰 확인 + 예비번호)
    // ---------------------------------------------------------------
    function showSetup() {
        const s = ctx.state || {};
        showCard(`
            <div class="text-center"><div class="text-3xl">🛡️</div>
                <h2 class="text-lg font-black mt-1">로그인 보안 설정</h2>
                <p class="text-xs text-slate-500 mt-1 leading-relaxed">다른 사람이 내 정보를 못 보도록 딱 한 번만 설정해 주세요.<br>설정한 뒤에는 <b>처음 쓰는 PC·휴대폰</b>이나 <b>정기 확인 날</b>에만 인증번호를 물어봐요.</p></div>
            ${s.required_from && !ctx.voluntary ? '' : ''}
            ${s.locked_until ? `<p class="text-sm font-bold text-rose-600 text-center">${esc(lockText(s.locked_until))}</p>
                <div class="text-center"><button type="button" onclick="BamnatMfa._lockedHelp()" class="text-xs font-bold text-rose-600 underline">휴대폰·예비번호를 모두 모르겠어요</button></div>` : ''}
            <div><label class="block text-xs font-bold text-slate-700 mb-1">1. 인증번호 받을 휴대폰</label>
                <div class="flex gap-2"><input id="mfa-phone" inputmode="tel" value="${esc(ctx.phone || '')}" placeholder="010-0000-0000" class="flex-1 min-w-0 px-3 py-2 border rounded-lg text-sm focus:outline-indigo-500">
                <button type="button" id="mfa-send" onclick="BamnatMfa._send('setup')" class="shrink-0 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-lg">번호 받기</button></div>
                <p class="text-[10px] text-slate-400 mt-1">가입할 때 적은 번호가 미리 들어가 있어요. 맞는지 확인하고 [번호 받기]를 눌러 주세요.</p>
                <div id="mfa-code-area" class="hidden mt-2 space-y-1">
                    <input id="mfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="받은 인증번호 6자리" class="w-full px-3 py-2 border-2 border-indigo-300 rounded-lg text-lg text-center tracking-[0.3em] font-black focus:outline-indigo-500">
                    <p id="mfa-timer" class="text-center text-[11px] text-rose-600 font-bold"></p>
                </div></div>
            <div><label class="block text-xs font-bold text-slate-700 mb-1">2. 예비번호 6자리 (휴대폰이 없을 때 사용)</label>
                <input id="mfa-spare1" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="예비번호 6자리" class="w-full px-3 py-2 border rounded-lg text-sm tracking-[0.3em] focus:outline-indigo-500">
                <input id="mfa-spare2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="한 번 더" class="mt-1 w-full px-3 py-2 border rounded-lg text-sm tracking-[0.3em] focus:outline-indigo-500">
                <p class="text-[10px] text-rose-600 mt-1">111111, 123456, 생일, 휴대폰 뒷자리처럼 쉬운 번호는 쓰지 마세요. 잊지 않게 따로 적어 두세요.</p></div>
            ${rememberBox}
            <button type="button" id="mfa-ok" onclick="BamnatMfa._verify('setup')" class="w-full py-2.5 bg-violet-600 hover:bg-violet-700 text-white font-bold rounded-lg text-sm">저장하고 시작하기</button>
            <p id="mfa-msg" class="text-xs font-bold text-center text-rose-600"></p>
            ${footer()}`, 'violet');
    }

    // ---------------------------------------------------------------
    // 버튼 동작
    // ---------------------------------------------------------------
    let sending = false;
    async function send(purpose) {
        if (sending) return;
        const body = { purpose, label: deviceLabel() };
        if (purpose !== 'login' && purpose !== 'reauth') {
            body.phone = (m(purpose === 'phone' ? 'mfa-newphone' : 'mfa-phone')?.value || '').trim();
            if (!/^01\d{8,9}$/.test(body.phone.replace(/\D/g, ''))) { setMsg('휴대폰 번호(010으로 시작)를 다시 확인해 주세요.'); return; }
        }
        sending = true;
        const btn = m('mfa-send');
        busy(btn, true, true);
        const r = await api('send', body);
        busy(btn, false);
        sending = false;
        if (r.error) { setMsg(r.error); return; }
        if (btn) btn.textContent = '번호 다시 받기';
        m('mfa-code-area')?.classList.remove('hidden');
        startTimer('mfa-timer');
        setMsg(`${r.phone_masked}(으)로 인증번호를 보냈어요.`, true);
        m('mfa-code')?.focus();
    }

    async function verify(purpose) {
        const code = (m('mfa-code')?.value || '').replace(/\D/g, '');
        const body = { purpose, code, remember: !!m('mfa-remember')?.checked, device: deviceToken(ctx.uid), label: deviceLabel() };
        if (purpose === 'setup') {
            const s1 = m('mfa-spare1').value.trim(), s2 = m('mfa-spare2').value.trim();
            if (m('mfa-code-area').classList.contains('hidden')) { setMsg('먼저 [번호 받기]를 눌러 휴대폰 번호를 확인해 주세요.'); return; }
            if (code.length !== 6) { setMsg('휴대폰으로 받은 인증번호 6자리를 넣어 주세요.'); return; }
            const weak = spareWeak(s1, m('mfa-phone').value);
            if (weak) { setMsg(weak); return; }
            if (s1 !== s2) { setMsg('예비번호 두 칸이 서로 달라요.'); return; }
            body.spare = s1;
        } else if (code.length !== 6) { setMsg('인증번호 6자리를 넣어 주세요.'); return; }
        const btn = m('mfa-ok');
        busy(btn, true, true);
        const r = await api('verify', body);
        busy(btn, false);
        if (r.error) { setMsg(r.error); return; }
        done(purpose === 'setup' ? '로그인 보안 설정이 끝났어요. 다음부터 처음 쓰는 기기나 정기 확인 날에만 인증번호를 물어봐요.' : '');
    }

    async function spare() {
        const v = (m('mfa-spare')?.value || '').replace(/\D/g, '');
        if (v.length !== 6) { setMsg('예비번호 6자리를 넣어 주세요.'); return; }
        const btn = m('mfa-ok');
        busy(btn, true, true);
        const r = await api('spare', { spare: v, remember: !!m('mfa-remember')?.checked, device: deviceToken(ctx.uid), label: deviceLabel() });
        busy(btn, false);
        if (r.error) { setMsg(r.error); return; }
        done('');
    }

    function done(message) {
        const next = ctx.onDone;
        closeCard();
        ctx = null;
        if (message) alert(message);
        if (next) next();
    }

    // ---------------------------------------------------------------
    // 로그인 직후 문지기
    // ---------------------------------------------------------------
    let lastState = null;
    async function gate(user, profile, onPass) {
        // 인증 화면을 보고 있는 중에 로그인 신호가 다시 와도(토큰 갱신 등) 입력하던 화면을 그대로 둡니다
        if (ctx && !ctx.voluntary && ctx.uid === user.id && !$('mfa-screen')?.classList.contains('hidden')) { ctx.onDone = onPass; return false; }
        lastState = null;
        if (!sb()) return true;
        let res;
        try { res = await sb().rpc('mfa_status', { p_device: deviceToken(user.id) }); } catch (e) { return true; }
        if (res.error || !res.data) {
            if (res.error) console.warn('2차 인증 확인 건너뜀 (DB 설정 전?):', res.error.message);
            return true;
        }
        lastState = res.data;
        if (res.data.state === 'ok' || res.data.state === 'optional') return true;
        if (res.data.state === 'setup' && res.data.can_skip && skipped(user.id)) return true;   // 이 창에서 [다음에 할게요] 누름
        if (typeof hideAuthLoading === 'function') hideAuthLoading(false);
        $('auth-screen')?.classList.add('hidden');
        ctx = { uid: user.id, phone: profile.phone || res.data.phone || '', state: res.data, onDone: onPass, voluntary: false };
        if (res.data.state === 'setup') showSetup(); else showCode();
        return false;
    }

    // [다음에 할게요]: 미루기 가능한 날까지, 이 브라우저 창에서는 다시 묻지 않음
    const skipped = uid => { try { return sessionStorage.getItem('bamnat.mfaSkip.' + uid) === '1'; } catch (e) { return false; } };
    function skip() {
        if (!ctx) return;
        try { sessionStorage.setItem('bamnat.mfaSkip.' + ctx.uid, '1'); } catch (e) {}
        const done = ctx.onDone;
        closeCard();
        ctx = null;
        if (done) done();
    }

    // 스스로 설정 (팝업 공지 버튼, 내 정보)
    async function openSetup() {
        if (!sb() || typeof currentUserId === 'undefined' || !currentUserId) return;
        if (typeof viewAsMode !== 'undefined' && viewAsMode) { alert('업체 화면 보기 중에는 설정할 수 없어요.'); return; }
        const r = await sb().rpc('mfa_status', { p_device: deviceToken(currentUserId) });
        if (r.error) { alert('로그인 보안 기능이 아직 준비되지 않았어요. (DB 설정 전)'); return; }
        if (r.data.setup && r.data.state === 'ok') {
            alert('이미 로그인 보안 설정을 마쳤어요. [내 정보] 아래 [로그인 보안]에서 바꿀 수 있어요.');
            return;
        }
        ctx = { uid: currentUserId, phone: (typeof currentSellerAccount !== 'undefined' && currentSellerAccount?.phone) || r.data.phone || '',
            state: r.data, voluntary: true, onDone: () => { if ($('mypage-security')) renderMyPage(); } };
        showSetup();
    }

    async function logout() {
        closeCard();
        ctx = null;
        if (typeof window.logout === 'function') return window.logout();
        if (sb()) await sb().auth.signOut();
        if (typeof showLoginScreen === 'function') showLoginScreen();
    }

    // ---------------------------------------------------------------
    // [내 정보] 로그인 보안 칸
    // ---------------------------------------------------------------
    async function renderMyPage() {
        const box = $('mypage-security');
        if (!box || !sb() || !currentUserId) return;
        if (typeof viewAsMode !== 'undefined' && viewAsMode) { box.innerHTML = ''; return; }
        box.innerHTML = '<p class="text-xs text-slate-400">로그인 보안 정보를 불러오는 중…</p>';
        const { data: me, error } = await sb().rpc('mfa_me', { p_device: deviceToken(currentUserId) });
        if (error) { box.innerHTML = ''; return; }   // DB 설정 전이면 칸을 숨김
        const head = '<h4 class="text-sm font-black text-indigo-900">🛡️ 로그인 보안</h4>';
        if (!me.setup) {
            box.innerHTML = `<div class="border-2 border-indigo-200 bg-indigo-50/50 rounded-xl p-4 space-y-2">${head}
                <p class="text-xs text-slate-600 leading-relaxed">아직 2차 인증을 설정하지 않았어요. 설정하면 <b>처음 쓰는 PC·휴대폰</b>으로 로그인할 때 휴대폰 인증번호를 한 번 더 물어봐서, 비밀번호가 새도 다른 사람이 들어올 수 없어요.</p>
                <button type="button" onclick="BamnatMfa.openSetup()" class="w-full py-2 bg-violet-600 hover:bg-violet-700 text-white font-bold rounded-lg text-xs">🛡️ 지금 바로 설정하기</button></div>`;
            return;
        }
        myPhoneMasked = me.phone_masked;
        const regionOf = d => String(d.place || '').split(' ')[0];
        const others = me.devices.filter(d => !d.mine);
        const usual = new Set(me.devices.map(regionOf).filter(Boolean));
        const rows = me.devices.map(d => {
            const mine = !!d.mine;
            const odd = !mine && regionOf(d) && me.devices.filter(x => regionOf(x) === regionOf(d)).length === 1 && usual.size > 1;
            const icon = /폰|아이패드/.test(d.label || '') ? '📱' : '💻';
            return `<div class="flex items-start justify-between gap-2 px-3 py-2.5 border-b last:border-b-0 text-sm">
                <div class="min-w-0"><div class="font-bold">${icon} ${esc(d.label || '알 수 없는 기기')}
                    ${mine ? '<span class="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 font-bold">지금 이 기기</span>' : ''}
                    ${odd ? '<span class="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 font-bold">처음 보는 지역</span>' : ''}</div>
                    <div class="text-[12px] text-slate-700 mt-0.5">📍 ${esc(d.place || '위치 모름')}${d.isp ? ' · ' + esc(d.isp) : ''}</div>
                    <div class="text-[11px] text-slate-400">${d.ip ? '인터넷 주소 ' + esc(d.ip) + ' · ' : ''}처음 인증 ${esc(kst(d.created_at).slice(5))} · 마지막 사용 ${esc(kst(d.last_used_at).slice(5))}${me.device_days > 0 ? ' · 다음 확인 ' + esc(kst(new Date(new Date(d.verified_at || d.created_at).getTime() + me.device_days * 86400e3).toISOString()).slice(5, 10)) : ''}</div></div>
                ${mine ? '' : `<button type="button" onclick="BamnatMfa._forget('${esc(d.id)}')" class="shrink-0 px-2.5 py-1 bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-700 text-xs font-bold rounded-lg">지우기</button>`}</div>`;
        }).join('') || '<p class="px-3 py-3 text-xs text-slate-400">기억된 기기가 없어요.</p>';
        box.innerHTML = `<div class="border-2 border-indigo-200 bg-indigo-50/50 rounded-xl p-4 space-y-3">${head}
            <div class="bg-white rounded-lg border px-3 py-2">
                <div class="flex items-center justify-between gap-2"><div><div class="text-[11px] text-slate-500">인증번호 받는 휴대폰</div><div class="text-sm font-bold">${esc(me.phone_masked)}</div></div>
                <button type="button" onclick="BamnatMfa._reauth('mfa-phone-form')" class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-lg">번호 바꾸기</button></div>
                <div id="mfa-phone-form" class="hidden mt-2 space-y-2 border-t pt-2">
                    <p class="text-[11px] font-bold text-emerald-700">✅ 본인 확인을 마쳤어요. 10분 안에 바꿔 주세요.</p>
                    <div class="flex gap-2"><input id="mfa-newphone" inputmode="tel" placeholder="새 휴대폰 번호" class="flex-1 min-w-0 px-3 py-2 border rounded-lg text-sm">
                    <button type="button" id="mfa-send" onclick="BamnatMfa._send('phone')" class="shrink-0 px-3 py-2 bg-slate-800 text-white text-xs font-bold rounded-lg">번호 받기</button></div>
                    <div id="mfa-code-area" class="hidden space-y-1"><input id="mfa-code" inputmode="numeric" maxlength="6" placeholder="새 번호로 받은 인증번호" class="w-full px-3 py-2 border-2 border-indigo-300 rounded-lg text-center tracking-[0.3em] font-black">
                    <p id="mfa-timer" class="text-center text-[11px] text-rose-600 font-bold"></p>
                    <button type="button" id="mfa-ok" onclick="BamnatMfa._changePhone()" class="w-full py-2 bg-indigo-600 text-white text-xs font-bold rounded-lg">이 번호로 바꾸기</button></div>
                </div></div>
            <div class="bg-white rounded-lg border px-3 py-2">
                <div class="flex items-center justify-between gap-2"><div><div class="text-[11px] text-slate-500">예비번호 (휴대폰 없을 때)</div><div class="text-sm font-bold">설정됨 · ${esc(kst(me.spare_set_at).slice(0, 10))}</div></div>
                <button type="button" onclick="BamnatMfa._reauth('mfa-spare-form')" class="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-lg">예비번호 바꾸기</button></div>
                <div id="mfa-spare-form" class="hidden mt-2 space-y-2 border-t pt-2">
                    <p class="text-[11px] font-bold text-emerald-700">✅ 본인 확인을 마쳤어요. 10분 안에 바꿔 주세요.</p>
                    <input id="mfa-spare1" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="새 예비번호 6자리" class="w-full px-3 py-2 border rounded-lg text-sm tracking-[0.3em]">
                    <input id="mfa-spare2" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="한 번 더" class="w-full px-3 py-2 border rounded-lg text-sm tracking-[0.3em]">
                    <button type="button" id="mfa-spare-ok" onclick="BamnatMfa._changeSpare()" class="w-full py-2 bg-indigo-600 text-white text-xs font-bold rounded-lg">예비번호 바꾸기</button></div></div>
            <p id="mfa-msg" class="text-xs font-bold text-center text-rose-600"></p>
            <div class="bg-white rounded-lg border">
                <div class="px-3 py-2 text-[11px] font-bold text-slate-500 border-b">기억된 기기 (비밀번호만으로 들어오는 기기)</div>${rows}</div>
            <div class="text-[10px] text-slate-500 bg-white border rounded-lg p-2 leading-relaxed">📍 위치는 <b>인터넷 주소로 알아낸 대략적인 위치</b>(시·구 정도)예요. 정확한 건물 주소는 아니고, 휴대폰 데이터로 접속하면 통신사 위치 때문에 다른 지역으로 나올 수 있어요. 모르는 기기가 있으면 [지우기]를 누르고 비밀번호를 바꿔 주세요.</div>
            ${others.length ? `<button type="button" onclick="BamnatMfa._forgetOthers()" class="w-full py-2 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg text-xs">이 기기 빼고 모두 로그아웃 (기억도 지우기)</button>` : ''}
            <p class="text-[10px] text-slate-500">번호·예비번호를 바꾸면 등록된 휴대폰으로 "바뀌었어요" 알림이 가요.</p></div>`;
    }

    // 번호·예비번호 바꾸기 전에 본인 다시 확인 (지금 휴대폰 인증번호 또는 지금 예비번호)
    let myPhoneMasked = '';
    function reauth(formId) {
        if (!currentUserId) return;
        ctx = { uid: currentUserId, voluntary: true, state: { phone_masked: myPhoneMasked },
            onDone: () => { const f = $(formId); if (f) { f.classList.remove('hidden'); f.querySelector('input')?.focus(); } } };
        const what = formId === 'mfa-phone-form' ? '인증 휴대폰 번호' : '예비번호';
        showCard(`
            <div class="text-center"><div class="text-3xl">🔒</div>
                <h2 class="text-lg font-black mt-1">본인 확인</h2>
                <p class="text-xs text-slate-500 mt-1 leading-relaxed"><b class="text-slate-800">${what}</b>를 바꾸기 전에<br>본인인지 한 번 더 확인할게요. 둘 중 하나만 하면 돼요.</p></div>
            <div class="border rounded-xl p-3 space-y-2">
                <p class="text-xs font-bold text-slate-700">① 지금 휴대폰 <b>${esc(myPhoneMasked)}</b>으로 인증번호 받기</p>
                <button type="button" id="mfa-send" onclick="BamnatMfa._send('reauth')" class="w-full py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-lg text-sm">인증번호 받기</button>
                <div id="mfa-code-area" class="hidden space-y-2">
                    <input id="mfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="인증번호 6자리"
                        onkeydown="if(event.key==='Enter')BamnatMfa._verify('reauth')"
                        class="w-full px-3 py-2.5 border-2 border-indigo-300 rounded-lg text-xl text-center tracking-[0.4em] font-black focus:outline-indigo-500">
                    <p id="mfa-timer" class="text-center text-[11px] text-rose-600 font-bold"></p>
                    <button type="button" id="mfa-ok" onclick="BamnatMfa._verify('reauth')" class="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-sm">확인</button></div></div>
            <div class="flex items-center gap-2 text-[11px] text-slate-400"><span class="flex-1 border-t"></span>또는<span class="flex-1 border-t"></span></div>
            <div class="border rounded-xl p-3 space-y-2">
                <p class="text-xs font-bold text-slate-700">② 지금 쓰는 예비번호 6자리 넣기</p>
                <input id="mfa-respare" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="지금 예비번호 6자리"
                    onkeydown="if(event.key==='Enter')BamnatMfa._reauthSpare()"
                    class="w-full px-3 py-2 border rounded-lg text-sm text-center tracking-[0.3em] focus:outline-indigo-500">
                <button type="button" id="mfa-respare-ok" onclick="BamnatMfa._reauthSpare()" class="w-full py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-sm">예비번호로 확인</button></div>
            <p id="mfa-msg" class="text-xs font-bold text-center text-rose-600"></p>
            <p class="text-[10px] text-slate-400 text-center">10번 틀리면 10분 동안 잠겨요. 휴대폰도 예비번호도 모르면 밤낮딜리버리 카카오 채널로 문의해 주세요.</p>
            ${footer()}`, 'indigo');
    }
    async function reauthSpare() {
        const v = (m('mfa-respare')?.value || '').replace(/\D/g, '');
        if (v.length !== 6) { setMsg('지금 쓰는 예비번호 6자리를 넣어 주세요.'); return; }
        const btn = m('mfa-respare-ok');
        busy(btn, true, true);
        const r = await api('reauth-spare', { spare: v });
        busy(btn, false);
        if (r.error) { setMsg(r.error); return; }
        done('');
    }

    async function changePhone() {
        const code = (m('mfa-code')?.value || '').replace(/\D/g, '');
        if (code.length !== 6) { setMsg('새 번호로 받은 인증번호 6자리를 넣어 주세요.'); return; }
        const r = await api('verify', { purpose: 'phone', code });
        if (r.error) { setMsg(r.error); return; }
        alert('인증 휴대폰 번호를 바꿨어요. 예전 번호로 알림이 갔어요.');
        renderMyPage();
    }
    async function changeSpare() {
        const s1 = m('mfa-spare1').value.trim(), s2 = m('mfa-spare2').value.trim();
        const weak = spareWeak(s1);
        if (weak) { setMsg(weak); return; }
        if (s1 !== s2) { setMsg('예비번호 두 칸이 서로 달라요.'); return; }
        const btn = m('mfa-spare-ok');
        busy(btn, true, true);
        const r = await api('spare-change', { spare: s1 });
        busy(btn, false);
        if (r.error) { setMsg(r.error); return; }
        alert('예비번호를 바꿨어요. 잊지 않게 따로 적어 두세요.');
        renderMyPage();
    }
    async function forget(id) {
        if (!confirm('이 기기를 지울까요?\n지운 기기는 다음 로그인 때 인증번호를 다시 물어봐요.')) return;
        const { error } = await sb().rpc('mfa_device_forget', { p_id: id });
        if (error) { setMsg(error.message); return; }
        renderMyPage();
    }
    async function forgetOthers() {
        if (!confirm('지금 이 기기만 남기고, 다른 PC·휴대폰은 모두 로그아웃하고 기억도 지울까요?\n다른 기기는 다음에 비밀번호와 인증번호로 다시 들어와야 해요.')) return;
        const { error } = await sb().rpc('mfa_forget_others', { p_device: deviceToken(currentUserId) });
        if (error) { setMsg(error.message); return; }
        try { await sb().auth.signOut({ scope: 'others' }); } catch (e) {}
        alert('다른 기기를 모두 로그아웃했어요.');
        renderMyPage();
    }

    // ---------------------------------------------------------------
    // 관리자: [셀러 관리] 줄의 [2차 인증 초기화]
    // ---------------------------------------------------------------
    let adminMap = null;
    async function loadAdminMap() {
        if (!sb()) return;
        const { data, error } = await sb().rpc('mfa_admin_list');
        adminMap = error ? null : new Map((data || []).map(r => [r.user_id, r]));
        if (typeof renderSellerAdminTable === 'function') renderSellerAdminTable();
    }
    function adminButton(p) {
        const m = adminMap && adminMap.get(p.id);
        if (!m || !m.setup_at) return '';
        const label = m.request_at ? '📩 초기화 요청 왔어요' : m.locked_until ? '🔒 잠김·2차 인증 초기화' : '🔐 2차 인증 초기화';
        const unlock = m.locked_until ? `<button data-id="${esc(p.id)}" onclick="BamnatMfa.adminUnlock(this.dataset.id)" title="휴대폰·예비번호는 그대로 두고 잠금만 풀어요"
            class="px-2 py-1 bg-amber-100 text-amber-800 hover:bg-amber-200 font-bold rounded text-[11px]">🔓 잠금 풀기</button> ` : '';
        return unlock + `<button data-id="${esc(p.id)}" onclick="BamnatMfa.adminReset(this.dataset.id)" title="2차 인증 설정 ${esc(kst(m.setup_at).slice(0, 10))} · 기억된 기기 ${m.devices}개"
            class="px-2 py-1 ${m.request_at ? 'bg-rose-600 text-white hover:bg-rose-700 animate-pulse' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'} font-bold rounded text-[11px]">${label}</button>`;
    }
    async function adminUnlock(id) {
        const p = (typeof sellerProfiles !== 'undefined' ? sellerProfiles : []).find(x => x.id === id) || {};
        if (!confirm(`[${p.company || ''}] 잠금을 풀까요?\n\n휴대폰·예비번호는 그대로예요. 셀러가 바로 다시 인증번호를 넣을 수 있어요.\n(누군가 계속 틀리고 있는 거라면 먼저 셀러에게 전화로 확인해 주세요)`)) return;
        const { error } = await sb().rpc('mfa_admin_unlock', { p_user: id });
        if (error) { alert('잠금을 풀지 못했어요.\n' + error.message); return; }
        alert('잠금을 풀었어요.');
        loadAdminMap();
    }
    // 로그인 화면에서 비밀번호를 틀렸을 때 알려 주기 (3번 넘으면 셀러에게 문자)
    function reportPwFail(email) {
        try {
            fetch('/api/mfa/pw-fail', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: String(email || ''), label: deviceLabel() }), keepalive: true }).catch(() => {});
        } catch (e) { /* 무시 */ }
    }
    async function adminReset(id) {
        const p = (typeof sellerProfiles !== 'undefined' ? sellerProfiles : []).find(x => x.id === id) || {};
        if (!confirm(`[${p.company || ''}] 2차 인증을 초기화할까요?\n\n⚠️ 꼭 등록된 번호(${p.phone || '-'})로 전화해서 본인인지 확인한 뒤에 눌러 주세요.\n(해커가 "휴대폰을 잃어버렸어요"라고 속일 수 있어요)\n\n초기화하면 휴대폰·예비번호·기억된 기기가 지워지고, 다음 로그인 때 처음부터 다시 설정해요.\n비밀번호는 그대로예요. (잊었으면 셀러가 [비밀번호를 잊으셨나요?]로 직접 바꿔요)`)) return;
        const { error } = await sb().rpc('mfa_admin_reset', { p_user: id });
        if (error) { alert('초기화하지 못했어요.\n' + error.message); return; }
        alert('초기화했어요. 셀러가 다음에 로그인하면 처음부터 다시 설정해요. (작업 기록에 남았어요)');
        loadAdminMap();
    }

    window.BamnatMfa = {
        gate, openSetup, renderMyPage, loadAdminMap, adminButton, adminReset, deviceToken,
        close: () => { closeCard(); ctx = null; }, logout,
        get state() { return lastState; },
        adminUnlock, reportPwFail,
        _requestReset: requestReset, _lockedHelp: () => { lastApiCode = 'locked'; offerRequest(); },
        _skip: skip, _reauth: reauth, _reauthSpare: reauthSpare, _send: send, _verify: verify, _spare: spare, _spareScreen: showSpare, _codeScreen: showCode,
        _toggle: id => $(id)?.classList.toggle('hidden'), _changePhone: changePhone, _changeSpare: changeSpare,
        _forget: forget, _forgetOthers: forgetOthers, _spareWeak: spareWeak,
    };

    // =================================================================
    // 로그인 팝업 공지
    // =================================================================
    // 내용 꾸미기: **굵게**, !!빨간 글씨!!, 줄바꿈
    const fmt = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/!!(.+?)!!/g, '<b class="text-rose-600">$1</b>').replace(/\n/g, '<br>');
    const safeUrl = u => /^(https?:\/\/|\/)/.test(String(u || '')) ? String(u) : '';

    // ---- 셀러: 로그인하면 팝업 ----
    let queue = [], loadingPopups = false;
    async function showForSeller() {
        if (!sb() || (typeof viewAsMode !== 'undefined' && viewAsMode)) return;
        if (loadingPopups || !popupRoot().classList.contains('hidden')) return;   // 이미 떠 있으면(로그인 신호가 두 번 와도) 그대로 둠
        loadingPopups = true;
        let data, error;
        try { ({ data, error } = await sb().rpc('login_popups_for_me')); } finally { loadingPopups = false; }
        if (error || !data) return;
        const today = kstToday();
        queue = data.filter(p => {
            let hidden = null, shown = null;
            try { hidden = localStorage.getItem('bamnat.popupHide.' + p.id); shown = sessionStorage.getItem('bamnat.popupShown.' + p.id); } catch (e) {}
            if (p.must_confirm) return true;              // 꼭 읽어야 하는 공지는 확인할 때까지
            return !(hidden && hidden >= today) && !shown;   // 오늘 하루·일주일 안 보기(그날까지) / 이 창에서 이미 봄
        });
        if (queue.length) renderPopup();
    }
    // 팝업은 한 장씩 넘기지 않고, 여러 장을 나란히 따로 띄웁니다 (휴대폰은 위아래로)
    // {상호} → 로그인한 업체 이름 (미리보기는 그대로)
    const withCompany = (t, preview) => {
        const c = !preview && typeof currentSellerAccount !== 'undefined' && currentSellerAccount?.company;
        return String(t || '').replace(/\{상호\}/g, c || (preview ? '{상호}' : '대표'));
    };
    function popupHtml(p, i, preview) {
        p = { ...p, title: withCompany(p.title, preview), body: withCompany(p.body, preview) };
        const mfaPop = p.btn_url === '#mfa-setup';
        const btn = p.btn_label && (mfaPop || safeUrl(p.btn_url))
            ? `<button type="button" onclick="BamnatPopups._go(${i})" class="w-full py-2 text-center border-2 border-indigo-200 rounded-lg text-sm font-bold text-indigo-600 hover:bg-indigo-50">${esc(p.btn_label)}</button>` : '';
        const right = p.must_confirm
            ? `<button type="button" onclick="BamnatPopups._close(${i}, true)" class="flex-1 py-3 font-bold text-indigo-700 hover:bg-indigo-50">확인했어요</button>`
            : `<button type="button" onclick="BamnatPopups._close(${i}, false)" class="flex-1 py-3 px-1 font-bold hover:bg-slate-50">${mfaPop ? '다음에 할게요' : '닫기'}</button>`;
        return `<div data-popup="${i}" class="bg-white rounded-2xl shadow-2xl w-full max-w-[400px] overflow-hidden flex flex-col shrink-0">
            <div class="bg-indigo-600 text-white pl-5 pr-2 py-2 text-sm flex items-center justify-between"><b>📢 밤낮딜리버리 공지${preview ? ' (미리보기)' : ''}</b>
                <button type="button" data-x onclick="BamnatPopups._close(${i}, false)" title="닫기" aria-label="닫기" class="w-8 h-8 rounded-full text-xl leading-none hover:bg-white/20">✕</button></div>
            <div class="p-5 space-y-3 max-h-[70vh] overflow-y-auto">
                <h3 class="font-black text-lg leading-snug">${esc(p.title)}</h3>
                ${p.image_url && safeUrl(p.image_url) ? `<img src="${esc(p.image_url)}" alt="" class="w-full rounded-lg border">` : ''}
                <div class="text-sm leading-relaxed text-slate-700 break-keep">${fmt(p.body)}</div>
                ${btn}</div>
            <div class="flex border-t text-sm mt-auto">
                ${p.allow_hide_today && !p.must_confirm ? `<button type="button" onclick="BamnatPopups._hideDays(${i}, 1)" class="flex-1 py-3 px-1 text-slate-500 border-r hover:bg-slate-50">오늘 하루 보지 않기</button>` : ''}
                ${p.allow_hide_week && !p.must_confirm ? `<button type="button" onclick="BamnatPopups._hideDays(${i}, 7)" class="flex-1 py-3 px-1 text-slate-500 border-r hover:bg-slate-50">일주일 보지 않기</button>` : ''}
                ${right}</div></div>`;
    }
    function popupRoot() {
        let root = $('login-popup');
        if (!root) {
            root = document.createElement('div');
            root.id = 'login-popup';
            root.className = 'hidden fixed inset-0 z-[55] bg-slate-900/50 overflow-y-auto';
            document.body.appendChild(root);
        }
        return root;
    }
    let previewMode = false;
    const hideRoot = () => { const root = popupRoot(); root.classList.add('hidden'); root.innerHTML = ''; previewMode = false; };
    function renderPopup() {
        const root = popupRoot();
        if (!queue.length) { hideRoot(); return; }
        root.innerHTML = `<div class="min-h-full flex flex-col md:flex-row md:flex-wrap items-center md:items-start justify-center gap-4 p-4 md:py-10">
            ${queue.map((p, i) => popupHtml(p, i, previewMode)).join('')}</div>`;
        root.classList.remove('hidden');
        if (!previewMode) {
            queue.forEach(p => {
                try { sessionStorage.setItem('bamnat.popupShown.' + p.id, '1'); } catch (e) {}
                sb().rpc('login_popup_seen', { p_id: p.id, p_confirm: false }).then(() => {}, () => {});
            });
        }
    }
    function closePopup(i, confirmed) {
        const p = queue[i];
        if (p) {
            if (confirmed && !previewMode) sb().rpc('login_popup_seen', { p_id: p.id, p_confirm: true }).then(() => {}, () => {});
            p._closed = true;
        }
        const root = popupRoot();
        root.querySelector(`[data-popup="${i}"]`)?.remove();
        if (!root.querySelector('[data-popup]')) { queue = []; hideRoot(); }   // 남은 팝업이 없으면 바탕까지 닫기
    }
    // days=1: 오늘까지, days=7: 오늘 포함 7일 동안 안 보기 (이 기기에서)
    function hideDays(i, days) {
        const p = queue[i];
        if (p && !previewMode) { try { localStorage.setItem('bamnat.popupHide.' + p.id, kstDayPlus(days - 1)); } catch (e) {} }
        closePopup(i, false);
    }
    function go(i) {
        const p = queue[i];
        if (!p) return;
        if (p.btn_url === '#mfa-setup') {
            if (previewMode) { alert('미리보기: 셀러 화면에서는 [로그인 보안 설정] 창이 열려요.'); return; }
            queue = []; hideRoot();   // 설정 창을 열면 팝업은 모두 닫음
            openSetup().then(() => {});
            return;
        }
        const u = safeUrl(p.btn_url);
        if (u) window.open(u, u.startsWith('/') ? '_self' : '_blank');
    }

    // ---- 관리자: [거래처] > [로그인 팝업 공지] 탭 ----
    let popups = [], views = [], editing = null;
    const dtLocal = iso => iso ? kst(iso).replace(' ', 'T') : '';
    const fromLocal = v => v ? new Date(v.length === 16 ? v + ':00+09:00' : v + '+09:00').toISOString() : null;   // 입력칸 시간은 한국시간

    async function openAdminTab() {
        const panel = $('admin-popups-panel');
        if (!panel || !sb()) return;
        panel.innerHTML = '<p class="text-sm text-slate-400 p-4">불러오는 중…</p>';
        const [a, b, c] = await Promise.all([
            sb().from('login_popups').select('*').order('enabled', { ascending: false }).order('sort_order').order('id', { ascending: false }),
            sb().from('login_popup_views').select('popup_id,company,seen_at,confirmed_at'),
            sb().from('mfa_config').select('required_from, device_days, skip_until').eq('id', 1).maybeSingle(),
        ]);
        if (a.error) {
            panel.innerHTML = `<div class="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-900">DB 설정(supabase/login_security.sql)을 먼저 실행해 주세요.<div class="text-[11px] text-slate-500 mt-1">${esc(a.error.message)}</div></div>`;
            return;
        }
        popups = a.data || [];
        views = b.data || [];
        renderAdmin(c.data);
    }

    function statusOf(p) {
        const now = Date.now();
        if (!p.enabled) return ['꺼짐', 'bg-slate-100 text-slate-500'];
        if (p.end_at && new Date(p.end_at) <= now) return ['기간 끝남', 'bg-slate-100 text-slate-500'];
        if (new Date(p.start_at) > now) return ['예약됨', 'bg-amber-100 text-amber-700'];
        return ['켜짐', 'bg-emerald-100 text-emerald-700'];
    }

    function renderAdmin(cfg) {
        const panel = $('admin-popups-panel');
        const onCount = popups.filter(p => statusOf(p)[0] === '켜짐').length;
        const badge = $('admin-popups-badge');
        if (badge) { badge.textContent = `켜짐 ${onCount}`; badge.classList.toggle('hidden', !onCount); }
        const list = popups.map(p => {
            const [st, cls] = statusOf(p);
            const v = views.filter(x => x.popup_id === p.id);
            const who = (p.target_companies && p.target_companies.length) ? `${p.target_companies.length}개 업체` : '전체 셀러';
            return `<div class="p-3 ${editing && editing.id === p.id ? 'bg-indigo-50' : 'hover:bg-slate-50'} ${st === '켜짐' || st === '예약됨' ? '' : 'text-slate-400'}">
                <div class="flex justify-between gap-2"><button type="button" onclick="BamnatPopups._edit(${p.id})" class="text-left font-bold hover:underline">${esc(p.title)}</button>
                <span class="shrink-0 text-[11px] px-2 py-0.5 rounded-full font-bold ${cls}">${st}</span></div>
                <div class="text-[11px] text-slate-500 mt-1">${esc(kst(p.start_at).slice(5))} ~ ${p.end_at ? esc(kst(p.end_at).slice(5)) : '계속'} · ${esc(who)} · 순서 ${p.sort_order}
                    · <button type="button" onclick="BamnatPopups._views(${p.id})" class="underline">본 업체 ${new Set(v.map(x => x.company)).size}곳${p.must_confirm ? ` / 확인 ${v.filter(x => x.confirmed_at).length}곳` : ''}</button>
                    ${p.must_confirm ? ' · <b class="text-rose-600">꼭 읽기</b>' : ''}${p.also_notice ? ' · 공지사항에도' : ''}</div>
                <div class="flex gap-1 mt-2">
                    <button type="button" onclick="BamnatPopups._edit(${p.id})" class="px-2 py-1 bg-indigo-50 text-indigo-700 rounded text-[11px] font-bold">고치기</button>
                    <button type="button" onclick="BamnatPopups._toggleOn(${p.id})" class="px-2 py-1 ${p.enabled ? 'bg-slate-100 text-slate-700' : 'bg-emerald-50 text-emerald-700'} rounded text-[11px] font-bold">${p.enabled ? '끄기' : '켜기'}</button>
                    <button type="button" onclick="BamnatPopups._preview(${p.id})" class="px-2 py-1 bg-slate-100 text-slate-700 rounded text-[11px] font-bold">미리보기</button>
                    <button type="button" onclick="BamnatPopups._del(${p.id})" class="px-2 py-1 bg-rose-50 text-rose-700 rounded text-[11px] font-bold">삭제</button></div>
                <div id="popup-views-${p.id}" class="hidden mt-2 text-[11px] text-slate-600 bg-white border rounded p-2"></div></div>`;
        }).join('') || '<p class="p-4 text-sm text-slate-400">아직 만든 팝업이 없어요. [+ 새 팝업 만들기]를 눌러 주세요.</p>';

        const req = cfg && cfg.required_from;
        panel.innerHTML = `
            <div class="bg-white rounded-xl border border-violet-200 p-4 mb-4 text-sm">
                <div class="flex flex-wrap items-center gap-2"><b class="text-violet-900">🔐 2차 인증을 모든 계정 필수로 하는 날</b>
                    <input type="datetime-local" id="mfa-required-from" value="${esc(dtLocal(req))}" class="px-2 py-1 border rounded text-xs">
                    <button type="button" onclick="BamnatPopups._saveRequired()" class="px-3 py-1 bg-violet-600 text-white rounded text-xs font-bold">저장</button>
                    <button type="button" onclick="document.getElementById('mfa-required-from').value='';BamnatPopups._saveRequired()" class="px-3 py-1 bg-slate-100 rounded text-xs font-bold">비우기</button></div>
                <p class="text-[11px] text-slate-500 mt-1">${req ? `<b class="text-rose-600">${esc(kst(req))}</b>부터 아직 설정 안 한 셀러·직원도 로그인할 때 [로그인 보안 설정] 창이 떠요.` : '비어 있으면 <b>직접 설정한 계정만</b> 2차 인증을 써요. 먼저 팝업 공지의 [지금 바로 설정하기] 버튼으로 안내하고, 날짜를 정해 주세요.'}
                    셀러가 휴대폰도 예비번호도 없어 못 들어오면 [셀러 관리]의 [🔐 2차 인증 초기화]를 눌러 주세요 (전화로 본인 확인 먼저).</p>
                <div class="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-violet-100"><b class="text-violet-900">⏳ [다음에 할게요] 가능한 마지막 날</b>
                    <input type="datetime-local" id="mfa-skip-until" value="${esc(dtLocal(cfg?.skip_until))}" class="px-2 py-1 border rounded text-xs">
                    <button type="button" onclick="BamnatPopups._saveSkip()" class="px-3 py-1 bg-violet-600 text-white rounded text-xs font-bold">저장</button>
                    <button type="button" onclick="document.getElementById('mfa-skip-until').value='';BamnatPopups._saveSkip()" class="px-3 py-1 bg-slate-100 rounded text-xs font-bold">비우기</button>
                    <span class="text-[11px] text-slate-500">${cfg?.skip_until && new Date(cfg.skip_until) > new Date() ? `<b class="text-violet-700">${esc(kst(cfg.skip_until))}</b>까지는 아직 설정 안 한 아이디도 [다음에 할게요]로 미룰 수 있어요.` : '비어 있거나 지난 날이면 미루기 없이 꼭 설정해야 들어와요.'}</span></div>
                <div class="flex flex-wrap items-center gap-2 mt-3 pt-3 border-t border-violet-100"><b class="text-violet-900">🔁 기억된 기기도 다시 확인</b>
                    <select id="mfa-device-days" onchange="BamnatPopups._saveDays()" class="px-2 py-1 border rounded text-xs">
                        ${[[7, '일주일에 한 번'], [14, '2주일에 한 번'], [0, '다시 묻지 않음']].map(([d, t]) => `<option value="${d}" ${Number(cfg?.device_days ?? 14) === d ? 'selected' : ''}>${t}</option>`).join('')}</select>
                    <span class="text-[11px] text-slate-500">평소 쓰던 PC·휴대폰도 이 주기마다 인증번호를 한 번 더 넣어요.</span></div></div>
            <div class="grid lg:grid-cols-[1fr_1.15fr] gap-5">
                <div><div class="flex justify-between items-center mb-2"><b class="text-sm">팝업 목록</b>
                    <button type="button" onclick="BamnatPopups._edit(0)" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg">+ 새 팝업 만들기</button></div>
                    <div class="bg-white border rounded-lg divide-y text-sm">${list}</div></div>
                <div id="popup-form" class="bg-white border rounded-lg p-4 space-y-3 text-sm">${formHtml()}</div></div>`;
    }

    function formHtml() {
        const p = editing || { title: '', body: '', btn_label: '', btn_url: '', start_at: new Date().toISOString(), end_at: null, target_companies: null,
            allow_hide_today: true, allow_hide_week: false, must_confirm: false, also_notice: false, sort_order: 1, enabled: true, image_url: '' };
        const btnKind = !p.btn_url ? 'none' : p.btn_url === '#mfa-setup' ? 'mfa' : 'link';
        const companies = [...new Set((typeof sellerProfiles !== 'undefined' ? sellerProfiles : [])
            .filter(x => x.role !== 'admin' && x.status === 'approved' && !String(x.company || '').startsWith('직원:')).map(x => x.company).filter(Boolean))].sort();
        const picked = new Set(p.target_companies || []);
        return `<b>${p.id ? '팝업 고치기' : '새 팝업 쓰기'}</b>
            <div><label class="text-xs font-bold text-slate-700">제목</label><input id="pf-title" value="${esc(p.title)}" placeholder="예) 🔐 로그인 2차 인증이 시작돼요" class="mt-1 w-full px-3 py-2 border rounded-lg"></div>
            <div><div class="flex items-center justify-between"><label class="text-xs font-bold text-slate-700">내용</label>
                <span class="flex gap-1"><button type="button" onclick="BamnatPopups._wrap('**')" class="px-2 py-0.5 border rounded text-xs font-black">굵게</button>
                <button type="button" onclick="BamnatPopups._wrap('!!')" class="px-2 py-0.5 border rounded text-xs font-black text-rose-600">빨간 글씨</button></span></div>
                <textarea id="pf-body" rows="6" placeholder="글자를 고른 뒤 [굵게]·[빨간 글씨]를 누르면 꾸밀 수 있어요." class="mt-1 w-full px-3 py-2 border rounded-lg text-sm">${esc(p.body)}</textarea></div>
            <div class="grid sm:grid-cols-2 gap-3">
                <div><label class="text-xs font-bold text-slate-700">그림 (선택)</label>
                    <input type="file" id="pf-image-file" accept="image/*" onchange="BamnatPopups._upload(this)" class="mt-1 w-full text-xs">
                    <input type="hidden" id="pf-image" value="${esc(p.image_url || '')}">
                    <div id="pf-image-preview" class="mt-1">${p.image_url ? `<img src="${esc(p.image_url)}" class="h-16 rounded border inline-block"> <button type="button" onclick="BamnatPopups._noImage()" class="text-[11px] text-rose-600 underline">그림 빼기</button>` : ''}</div></div>
                <div><label class="text-xs font-bold text-slate-700">버튼 (선택)</label>
                    <select id="pf-btn-kind" onchange="BamnatPopups._btnKind()" class="mt-1 w-full px-2 py-2 border rounded-lg text-xs">
                        <option value="none" ${btnKind === 'none' ? 'selected' : ''}>버튼 없음</option>
                        <option value="mfa" ${btnKind === 'mfa' ? 'selected' : ''}>🛡️ 2차 인증 설정 창 열기</option>
                        <option value="link" ${btnKind === 'link' ? 'selected' : ''}>링크(주소) 열기</option></select>
                    <input id="pf-btn-label" value="${esc(p.btn_label || '')}" placeholder="버튼 글자 예) 지금 바로 설정하기" class="${btnKind === 'none' ? 'hidden' : ''} mt-1 w-full px-3 py-1.5 border rounded-lg text-xs">
                    <input id="pf-btn-url" value="${esc(btnKind === 'link' ? p.btn_url : '')}" placeholder="주소 예) /notice/ 또는 https://…" class="${btnKind === 'link' ? '' : 'hidden'} mt-1 w-full px-3 py-1.5 border rounded-lg text-xs"></div>
                <div><label class="text-xs font-bold text-slate-700">보여줄 기간</label>
                    <input type="datetime-local" id="pf-start" value="${esc(dtLocal(p.start_at))}" class="mt-1 w-full px-2 py-1.5 border rounded-lg text-xs">
                    <input type="datetime-local" id="pf-end" value="${esc(dtLocal(p.end_at))}" class="mt-1 w-full px-2 py-1.5 border rounded-lg text-xs">
                    <p class="text-[10px] text-slate-400">끝나는 날을 비우면 끌 때까지 계속 보여요.</p></div>
                <div><label class="text-xs font-bold text-slate-700">보여줄 업체</label>
                    <select id="pf-target" onchange="document.getElementById('pf-companies').classList.toggle('hidden', this.value==='all')" class="mt-1 w-full px-2 py-2 border rounded-lg text-xs">
                        <option value="all" ${picked.size ? '' : 'selected'}>전체 셀러</option><option value="pick" ${picked.size ? 'selected' : ''}>업체 골라서</option></select>
                    <div id="pf-companies" class="${picked.size ? '' : 'hidden'} mt-1 border rounded-lg p-2 max-h-40 overflow-y-auto space-y-0.5">
                        <input placeholder="업체 찾기" oninput="BamnatPopups._filterCo(this.value)" class="w-full px-2 py-1 border rounded text-xs mb-1">
                        ${companies.map(c => `<label class="pf-co flex items-center gap-1.5 text-xs" data-name="${esc(c.toLowerCase())}"><input type="checkbox" value="${esc(c)}" ${picked.has(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('') || '<p class="text-[11px] text-slate-400">[셀러 관리] 탭을 한 번 열면 업체 목록이 나와요.</p>'}</div></div>
            </div>
            <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                <label class="flex items-center gap-1"><input type="checkbox" id="pf-hide" ${p.allow_hide_today ? 'checked' : ''}> [오늘 하루 보지 않기] 버튼</label>
                <label class="flex items-center gap-1"><input type="checkbox" id="pf-hide-week" ${p.allow_hide_week ? 'checked' : ''}> [일주일 보지 않기] 버튼</label>
                <label class="flex items-center gap-1"><input type="checkbox" id="pf-confirm" ${p.must_confirm ? 'checked' : ''}> 꼭 읽어야 닫힘 (중요 공지)</label>
                <label class="flex items-center gap-1"><input type="checkbox" id="pf-notice" ${p.also_notice ? 'checked' : ''}> 공지사항(/notice/)에도 올리기</label>
                <label class="flex items-center gap-1">순서 <input type="number" id="pf-order" value="${p.sort_order}" min="1" class="w-14 px-1 py-0.5 border rounded"></label></div>
            <div class="flex gap-2"><button type="button" onclick="BamnatPopups._preview(-1)" class="flex-1 py-2 border rounded-lg text-xs font-bold hover:bg-slate-50">👀 셀러 화면으로 미리보기</button>
                <button type="button" id="pf-save" onclick="BamnatPopups._save()" class="flex-1 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold">${p.id ? '고친 내용 저장' : '저장하고 켜기'}</button></div>
            ${p.id ? `<button type="button" onclick="BamnatPopups._edit(0)" class="w-full text-[11px] text-slate-500 underline">새 팝업 쓰기로</button>` : ''}`;
    }

    function readForm() {
        const kind = $('pf-btn-kind').value;
        const pick = $('pf-target').value === 'pick'
            ? [...document.querySelectorAll('#pf-companies input[type=checkbox]:checked')].map(x => x.value) : null;
        return {
            title: $('pf-title').value.trim(),
            body: $('pf-body').value,
            image_url: $('pf-image').value || null,
            btn_label: kind === 'none' ? null : ($('pf-btn-label').value.trim() || (kind === 'mfa' ? '🛡️ 지금 바로 설정하기' : '자세히 보기')),
            btn_url: kind === 'none' ? null : kind === 'mfa' ? '#mfa-setup' : $('pf-btn-url').value.trim(),
            start_at: fromLocal($('pf-start').value) || new Date().toISOString(),
            end_at: fromLocal($('pf-end').value),
            target_companies: pick && pick.length ? pick : null,
            allow_hide_today: $('pf-hide').checked,
            allow_hide_week: $('pf-hide-week').checked,
            must_confirm: $('pf-confirm').checked,
            also_notice: $('pf-notice').checked,
            sort_order: parseInt($('pf-order').value, 10) || 1,
        };
    }

    async function save() {
        const row = readForm();
        if (!row.title) { alert('제목을 적어 주세요.'); return; }
        if (row.btn_url && row.btn_url !== '#mfa-setup' && !safeUrl(row.btn_url)) { alert('버튼 주소는 / 또는 https:// 로 시작해야 해요.'); return; }
        if (row.end_at && new Date(row.end_at) <= new Date(row.start_at)) { alert('끝나는 때가 시작보다 뒤여야 해요.'); return; }
        if ($('pf-target').value === 'pick' && !row.target_companies) { alert('보여줄 업체를 하나 이상 골라 주세요.'); return; }
        row.updated_at = new Date().toISOString();
        const btn = $('pf-save');
        busy(btn, true, true);
        const q = editing && editing.id
            ? sb().from('login_popups').update(row).eq('id', editing.id).select()
            : sb().from('login_popups').insert({ ...row, enabled: true }).select();
        const { data, error } = await q;
        busy(btn, false);
        if (error) { alert('저장하지 못했어요.\n' + error.message); return; }
        editing = data && data[0] ? data[0] : null;
        alert(editing && editing.enabled ? '저장했어요. 정한 기간에 셀러가 로그인하면 팝업이 떠요.' : '저장했어요.');
        openAdminTab();
    }

    async function uploadImage(input) {
        const f = input.files && input.files[0];
        if (!f) return;
        if (f.size > 5 * 1024 * 1024) { alert('5MB 이하 그림만 올릴 수 있어요.'); input.value = ''; return; }
        $('pf-image-preview').textContent = '올리는 중…';
        const ext = (f.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
        const path = `popups/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error } = await sb().storage.from('product-photos').upload(path, f, { contentType: f.type || 'image/jpeg', upsert: false });
        if (error) { $('pf-image-preview').textContent = '그림을 올리지 못했어요: ' + error.message; return; }
        const url = sb().storage.from('product-photos').getPublicUrl(path).data.publicUrl;
        $('pf-image').value = url;
        $('pf-image-preview').innerHTML = `<img src="${esc(url)}" class="h-16 rounded border inline-block"> <button type="button" onclick="BamnatPopups._noImage()" class="text-[11px] text-rose-600 underline">그림 빼기</button>`;
    }

    function preview(id) {
        const p = id === -1 ? { id: 0, ...readForm() } : popups.find(x => x.id === id);
        if (!p) return;
        if (!p.title) { alert('제목을 먼저 적어 주세요.'); return; }
        previewMode = true;
        queue = [p];
        renderPopup();
    }

    async function toggleOn(id) {
        const p = popups.find(x => x.id === id);
        if (!p) return;
        const { error } = await sb().from('login_popups').update({ enabled: !p.enabled, updated_at: new Date().toISOString() }).eq('id', id);
        if (error) { alert('바꾸지 못했어요.\n' + error.message); return; }
        openAdminTab();
    }
    async function del(id) {
        const p = popups.find(x => x.id === id);
        if (!p || !confirm(`[${p.title}] 팝업을 삭제할까요?\n본 업체 기록도 함께 지워져요. (잠깐 멈추려면 [끄기]를 쓰세요)`)) return;
        const { error } = await sb().from('login_popups').delete().eq('id', id);
        if (error) { alert('삭제하지 못했어요.\n' + error.message); return; }
        if (editing && editing.id === id) editing = null;
        openAdminTab();
    }
    function showViews(id) {
        const el = $('popup-views-' + id);
        if (!el) return;
        const v = views.filter(x => x.popup_id === id).sort((a, b) => String(b.seen_at).localeCompare(a.seen_at));
        el.innerHTML = v.length ? v.map(x => `<div>${esc(x.company || '-')} · 본 때 ${esc(kst(x.seen_at).slice(5))}${x.confirmed_at ? ' · <b class="text-emerald-700">확인 ' + esc(kst(x.confirmed_at).slice(5)) + '</b>' : ''}</div>`).join('') : '아직 본 업체가 없어요.';
        el.classList.toggle('hidden');
    }
    async function saveRequired() {
        const v = m('mfa-required-from').value;
        if (v && !confirm(`${v.replace('T', ' ')}부터 아직 설정 안 한 모든 셀러·직원이 로그인할 때 [로그인 보안 설정] 창이 떠요.\n저장할까요?`)) return;
        const { error } = await sb().rpc('mfa_admin_set_required', { p_from: fromLocal(v) });
        if (error) { alert('저장하지 못했어요.\n' + error.message); return; }
        openAdminTab();
    }
    async function saveSkip() {
        const v = m('mfa-skip-until').value;
        const { error } = await sb().rpc('mfa_admin_set_skip', { p_until: fromLocal(v) });
        if (error) { alert('저장하지 못했어요.\n' + error.message); return; }
        openAdminTab();
    }
    async function saveDays() {
        const d = Number(m('mfa-device-days').value);
        const { error } = await sb().rpc('mfa_admin_set_days', { p_days: d });
        if (error) { alert('저장하지 못했어요.\n' + error.message); openAdminTab(); return; }
        alert(d ? `저장했어요. 평소 쓰던 기기도 ${d}일마다 인증번호를 한 번 더 넣어요.` : '저장했어요. 기억된 기기는 다시 묻지 않아요.');
    }
    function wrap(mark) {
        const t = $('pf-body');
        const s = t.selectionStart, e = t.selectionEnd;
        if (s === e) { alert('꾸밀 글자를 먼저 마우스로 골라 주세요.'); return; }
        t.value = t.value.slice(0, s) + mark + t.value.slice(s, e) + mark + t.value.slice(e);
        t.focus();
    }

    window.BamnatPopups = {
        showForSeller, openAdminTab,
        // 로그인·로그아웃 때: 이 창에서 [닫기]만 눌렀던 팝업·[다음에 할게요] 기록 지우기 (오늘 하루·일주일 안 보기는 그대로)
        resetShown() {
            try { Object.keys(sessionStorage).filter(k => k.startsWith('bamnat.popupShown.') || k.startsWith('bamnat.mfaSkip.')).forEach(k => sessionStorage.removeItem(k)); } catch (e) {}
        },
        _close: closePopup, _hideDays: hideDays, _saveDays: saveDays, _saveSkip: saveSkip, _go: go,
        _edit: id => { editing = id ? popups.find(x => x.id === id) || null : null; const f = $('popup-form'); if (f) f.innerHTML = formHtml(); if (id) f?.scrollIntoView({ behavior: 'smooth', block: 'start' }); renderAdminListHighlight(); },
        _save: save, _upload: uploadImage, _noImage: () => { $('pf-image').value = ''; $('pf-image-preview').innerHTML = ''; $('pf-image-file').value = ''; },
        _btnKind: () => { const k = $('pf-btn-kind').value; $('pf-btn-label').classList.toggle('hidden', k === 'none'); $('pf-btn-url').classList.toggle('hidden', k !== 'link'); },
        _preview: preview, _toggleOn: toggleOn, _del: del, _views: showViews, _saveRequired: saveRequired, _wrap: wrap,
        _filterCo: q => document.querySelectorAll('#pf-companies .pf-co').forEach(l => l.classList.toggle('hidden', !!q && !l.dataset.name.includes(q.toLowerCase()))),
    };
    function renderAdminListHighlight() { /* 목록 강조는 다시 불러올 때 반영 */ }
})();
