// 로그인 2차 인증 문지기 (재고표·상품관리 등 따로 열리는 화면용, login-security.js 와 짝)
// 비밀번호만 넣고 2차 인증을 안 끝낸 로그인이면 첫 화면(/)으로 보내서 인증번호를 넣게 합니다.
// DB 설정(supabase/login_security.sql) 전이거나 확인을 못 하면 아무것도 막지 않습니다.
(function () {
    if (typeof SUPABASE_URL === 'undefined' || typeof SUPABASE_KEY === 'undefined') return;
    let tries = 0;
    async function check() {
        let s = null;
        try {
            const key = Object.keys(localStorage).find(k => /^sb-.*-auth-token$/.test(k));
            s = key ? JSON.parse(localStorage.getItem(key)) : null;
        } catch (e) { return; }
        if (!s || !s.access_token || !s.user) return;                       // 로그인 안 함 → 각 화면이 알아서 처리
        if (s.expires_at && s.expires_at * 1000 < Date.now() + 5000) {      // 토큰 갱신 중이면 잠시 뒤 다시
            if (tries++ < 5) setTimeout(check, 2000);
            return;
        }
        let dev = null;
        try { dev = localStorage.getItem('bamnat.mfaDevice.' + s.user.id); } catch (e) {}
        try {
            const res = await fetch(SUPABASE_URL + '/rest/v1/rpc/mfa_status', {
                method: 'POST',
                headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json' },
                body: JSON.stringify({ p_device: dev }),
            });
            if (!res.ok) return;
            const st = await res.json();
            if (st && (st.state === 'code' || (st.state === 'setup' && !st.can_skip))) {
                alert('처음 쓰는 기기예요. 첫 화면에서 휴대폰 인증번호를 넣은 뒤에 이용해 주세요.');
                location.replace('/');
            }
        } catch (e) { /* 인터넷 오류 등은 그냥 둠 */ }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', check); else check();
})();
