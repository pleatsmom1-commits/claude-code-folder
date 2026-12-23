// =====================================================================
// 로그인 2차 인증 (supabase/login_security.sql, 화면은 login-security.js)
//  - POST /api/mfa/send         : 인증번호 6자리 만들어 휴대폰으로 보내기 (purpose: login / setup / phone)
//  - POST /api/mfa/verify       : 인증번호 확인 (setup 이면 휴대폰·예비번호 저장, phone 이면 번호 바꾸기)
//  - POST /api/mfa/spare        : 예비번호로 들어가기 → 등록 휴대폰으로 "예비번호로 로그인했어요" 알림
//  - POST /api/mfa/spare-change : 예비번호 바꾸기 → 등록 휴대폰으로 알림
//  - POST /api/mfa/pw-fail      : 로그인 화면 비밀번호 틀림 → 1시간에 3번 넘으면 셀러에게 문자 (10분에 한 번까지)
//  - POST /api/mfa/reset-request: 10번 틀려 잠겼을 때 관리자에게 초기화 요청 → 관리자 휴대폰으로 알림
//  - POST /api/mfa/reauth-spare : 번호·예비번호 바꾸기 전 본인 다시 확인 (지금 예비번호). 휴대폰으로 하려면 send/verify purpose=reauth
//  인증번호는 이 서버만 알고, DB 에는 알아볼 수 없게 바꾼 값만 저장합니다.
//  DB 함수는 Cloudflare 비밀값 MFA_SECRET 이 DB 의 값과 같아야만 실행됩니다 (login_security.sql 이 만든 값).
//  SOLAPI_MFA_TEMPLATE_ID(카카오 검수 받은 인증번호 알림톡)가 있으면 카톡으로, 없거나 카톡이 안 되면 문자로 보냅니다.
// =====================================================================
import { solapiSend, normPhone, maskPhone, json, PRODUCTION_HOSTS } from './alimtalk.js';
import { adminPhones } from './notify.js';

const isPreview = request => !PRODUCTION_HOSTS.includes(new URL(request.url).hostname);

export async function handleMfa(request, env, action) {
  if (request.method !== 'POST') return json({ error: 'POST 요청만 받습니다.' }, 405);
  if (!env.MFA_SECRET) return json({ error: `인증번호 기능 설정이 아직 끝나지 않았어요. (Cloudflare ${isPreview(request) ? '[프리뷰 기본]' : '[프로덕션]'} 비밀값 MFA_SECRET 필요)`, code: 'no_secret' }, 503);

  // 로그인 화면에서 비밀번호를 틀렸을 때 (로그인 전이라 토큰 없음). 있는 아이디인지는 알려 주지 않음
  if (action === 'pw-fail') {
    let b = {};
    try { b = await request.json(); } catch { /* 빈 요청 */ }
    const where = placeOf(request);
    const r = await rpc(env, 'mfa_w_pw_fail', { p_secret: env.MFA_SECRET, p_email: String(b.email || '').slice(0, 200), p_ip: String(request.headers.get('CF-Connecting-IP') || '') });
    if (r.alert_phone) {
      await sendText(env, r.alert_phone, `[밤낮딜리버리] 로그인 시도 알림\n누군가 비밀번호를 ${r.count}번 틀리며 로그인을 시도했어요.\n· 시간: ${kstNow()}\n· 기기: ${String(b.label || '').slice(0, 60) || '알 수 없음'}\n· 위치: ${where.place || '알 수 없음'}\n본인이 아니라면 [내 정보]에서 비밀번호를 바로 바꿔 주세요.`);
    }
    return json({ ok: true });
  }

  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const who = await currentUser(env, token);
  if (!who) return json({ error: '로그인이 풀렸어요. 다시 로그인해 주세요.', code: 'login' }, 401);

  let body;
  try { body = await request.json(); } catch { return json({ error: '요청 형식이 올바르지 않습니다.' }, 400); }
  const where = placeOf(request);
  const device = {
    p_remember: body.remember === true,
    p_device: /^[0-9a-f]{64}$/.test(String(body.device || '')) ? body.device : null,
    p_label: String(body.label || '').slice(0, 60),
    p_place: where.place,
    p_isp: where.isp,
    p_ip: where.ip,
  };
  const base = { p_secret: env.MFA_SECRET, p_user: who.id, p_session: who.session };

  if (action === 'send') {
    const purpose = ['login', 'setup', 'phone', 'reauth'].includes(body.purpose) ? body.purpose : null;
    if (!purpose) return json({ error: '요청 형식이 올바르지 않습니다.' }, 400);
    if (!env.SOLAPI_API_KEY || !env.SOLAPI_API_SECRET || !env.SOLAPI_SENDER) {
      const miss = ['SOLAPI_API_KEY', 'SOLAPI_API_SECRET', 'SOLAPI_SENDER'].filter(k => !env[k]).join(', ');
      return json({ error: `문자 발송 설정(솔라피 키)이 없어요. (Cloudflare ${isPreview(request) ? '[프리뷰 기본]' : '[프로덕션]'}에 ${miss} 필요)`, code: 'no_solapi' }, 500);
    }
    const code = randomCode();
    const r = await rpc(env, 'mfa_w_issue', { ...base, p_purpose: purpose, p_phone: String(body.phone || ''), p_code_hash: await codeHash(code, who.id) });
    if (!r.ok) return fail(r);
    const sent = await sendCode(env, r.phone, code, where.place, device.p_label);
    if (sent.status !== 'sent') return json({ error: '인증번호를 보내지 못했어요. 잠시 뒤 다시 눌러 주세요. (' + sent.message + ')' }, 502);
    return json({ ok: true, phone_masked: r.phone_masked, via: sent.via });
  }

  if (action === 'verify') {
    const purpose = ['login', 'setup', 'phone', 'reauth'].includes(body.purpose) ? body.purpose : null;
    const code = String(body.code || '').replace(/\D/g, '');
    if (!purpose || code.length !== 6) return json({ error: '인증번호 6자리를 넣어 주세요.', code: 'format' }, 400);
    const r = await rpc(env, 'mfa_w_verify', { ...base, p_purpose: purpose, p_code_hash: await codeHash(code, who.id),
      p_spare: purpose === 'setup' ? String(body.spare || '') : null, ...device });
    if (!r.ok) { await failAlert(env, r, where, device.p_label, '인증번호'); return fail(r); }
    if (purpose === 'phone' && r.old_phone && r.old_phone !== r.phone) {
      await sendText(env, r.old_phone, `[밤낮딜리버리] 보안 정보 변경 알림\n인증 휴대폰 번호가 ${maskPhone(r.phone)}(으)로 바뀌었어요.\n· 시간: ${kstNow()}\n· 위치: ${where.place || '알 수 없음'}\n본인이 바꾼 게 아니라면 밤낮딜리버리 카카오 채널로 바로 알려 주세요.`);
    }
    return json({ ok: true });
  }

  if (action === 'spare') {
    const spare = String(body.spare || '').replace(/\D/g, '');
    if (spare.length !== 6) return json({ error: '예비번호 6자리를 넣어 주세요.', code: 'format' }, 400);
    const r = await rpc(env, 'mfa_w_spare', { ...base, p_spare: spare, ...device });
    if (!r.ok) { await failAlert(env, r, where, device.p_label, '예비번호'); return fail(r); }
    if (r.phone) {
      await sendText(env, r.phone, `[밤낮딜리버리] 로그인 알림\n방금 예비번호로 로그인했어요.\n· 시간: ${kstNow()}\n· 기기: ${device.p_label || '알 수 없음'}\n· 위치: ${where.place || '알 수 없음'}\n본인이 아니라면 [내 정보 > 로그인 보안]에서 비밀번호와 예비번호를 바로 바꿔 주세요.`);
    }
    return json({ ok: true });
  }

  if (action === 'reauth-spare') {
    const spare = String(body.spare || '').replace(/\D/g, '');
    if (spare.length !== 6) return json({ error: '지금 쓰는 예비번호 6자리를 넣어 주세요.', code: 'format' }, 400);
    const r = await rpc(env, 'mfa_w_reauth_spare', { ...base, p_spare: spare });
    if (!r.ok) { await failAlert(env, r, where, device.p_label, '예비번호'); return fail(r); }
    return json({ ok: true });
  }

  if (action === 'reset-request') {
    const r = await rpc(env, 'mfa_w_reset_request', { ...base, p_place: where.place });
    if (!r.ok) return fail(r);
    if (!r.already) {
      const text = `[밤낮딜리버리] 2차 인증 초기화 요청\n· 업체: ${r.company || '-'} (${r.name || '-'})\n· 등록 번호: ${r.phone || '-'}\n· 시간: ${kstNow()}\n· 위치: ${where.place || '알 수 없음'}\n10번 틀려 잠겼어요. 꼭 등록 번호로 전화해 본인인지 확인한 뒤 [셀러 관리]에서 [2차 인증 초기화]를 눌러 주세요.`;
      for (const p of adminPhones(env)) await sendText(env, p, text);
    }
    return json({ ok: true, already: !!r.already });
  }

  if (action === 'spare-change') {
    const spare = String(body.spare || '').replace(/\D/g, '');
    if (spare.length !== 6) return json({ error: '예비번호 6자리를 넣어 주세요.', code: 'format' }, 400);
    const r = await rpc(env, 'mfa_w_spare_change', { ...base, p_spare: spare });
    if (!r.ok) return fail(r);
    if (r.phone) {
      await sendText(env, r.phone, `[밤낮딜리버리] 보안 정보 변경 알림\n예비번호가 바뀌었어요.\n· 시간: ${kstNow()}\n· 위치: ${where.place || '알 수 없음'}\n본인이 바꾼 게 아니라면 밤낮딜리버리 카카오 채널로 바로 알려 주세요.`);
    }
    return json({ ok: true });
  }

  return json({ error: '없는 기능입니다.' }, 404);
}

// 2차 인증을 3번 넘게 틀리면 셀러 휴대폰으로 알림 (DB 가 10분에 한 번만 alert_phone 을 줌)
async function failAlert(env, r, where, label, what) {
  if (!r || !r.alert_phone) return;
  await sendText(env, r.alert_phone, `[밤낮딜리버리] 로그인 시도 알림\n비밀번호는 맞았지만 2차 인증(${what})을 여러 번 틀렸어요.\n· 시간: ${kstNow()}\n· 기기: ${label || '알 수 없음'}\n· 위치: ${where.place || '알 수 없음'}\n본인이 아니라면 비밀번호가 새어 나간 거예요. [내 정보]에서 비밀번호를 바로 바꿔 주세요.`);
}

// ---------------------------------------------------------------------
const MESSAGES = {
  locked: '10번 틀려서 10분 동안 잠겼어요. 10분 뒤 다시 해 주세요.',
  wrong: '번호가 맞지 않아요.',
  expired: '시간(3분)이 지났어요. [번호 다시 받기]를 눌러 주세요.',
  no_code: '먼저 [번호 받기]를 눌러 주세요.',
  too_many: '인증번호를 너무 자주 받았어요. 10분 뒤 다시 해 주세요.',
  too_many_day: '오늘 받을 수 있는 인증번호를 다 썼어요. 예비번호로 들어가거나 내일 다시 해 주세요.',
  bad_phone: '휴대폰 번호(010으로 시작)를 다시 확인해 주세요.',
  no_setup: '아직 2차 인증을 설정하지 않은 계정이에요.',
  no_spare: '예비번호가 설정되지 않은 계정이에요. 카톡 인증번호로 들어가 주세요.',
  need_verify: '먼저 2차 인증을 마친 뒤에 바꿀 수 있어요.',
  not_locked: '잠긴 상태에서만 관리자에게 초기화를 요청할 수 있어요.',
  need_reauth: '바꾸기 전에 본인 확인(지금 휴대폰 인증번호 또는 지금 예비번호)을 먼저 해 주세요. (확인 후 10분 안에 바꿔야 해요)',
};
function fail(r) {
  const status = r.error === 'mfa_secret_mismatch' ? 503 : 400;
  const msg = r.error === 'weak' ? r.message
    : r.error === 'wrong' ? `${MESSAGES.wrong} 남은 기회 ${r.left}번 (모두 틀리면 10분 동안 잠겨요)`
    : r.error === 'mfa_secret_mismatch' ? '서버 비밀값(MFA_SECRET)이 DB 와 달라요. 관리자에게 알려 주세요.'
    : MESSAGES[r.error] || r.message || '처리하지 못했어요. 잠시 뒤 다시 해 주세요.';
  return json({ error: msg, code: r.error, left: r.left, locked_until: r.locked_until }, status);
}

async function currentUser(env, token) {
  if (!token) return null;
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const u = await res.json().catch(() => null);
  if (!u || !u.id) return null;
  let session = null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(b64url(token.split('.')[1])));
    if (payload.sub === u.id && /^[0-9a-f-]{36}$/i.test(payload.session_id || '')) session = payload.session_id;
  } catch { /* 토큰 모양이 다르면 session 없이 */ }
  return { id: u.id, session };
}

async function rpc(env, name, args) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  if (!res.ok) {
    if (/mfa_secret_mismatch/.test(text)) return { ok: false, error: 'mfa_secret_mismatch' };
    if (/PGRST202|Could not find the function/.test(text)) return { ok: false, error: 'no_sql', message: 'DB 설정(login_security.sql)이 아직 실행되지 않았어요.' };
    return { ok: false, error: 'db', message: 'DB 오류: ' + text.slice(0, 200) };
  }
  try { return JSON.parse(text) || { ok: false }; } catch { return { ok: false, error: 'db' }; }
}

function randomCode() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 1000000).padStart(6, '0');
}
// DB 의 mfa_hash(code || ':' || user_id) 와 같은 값
export async function codeHash(code, userId) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${code}:${userId}`));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function b64url(s) {
  const b = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(s).length + 3) % 4));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}

async function sendCode(env, to, code, place, label) {
  const from = normPhone(env.SOLAPI_SENDER);
  if (env.SOLAPI_MFA_TEMPLATE_ID && env.SOLAPI_PF_ID) {
    const r = await solapiSend(env, { to, from, kakaoOptions: { pfId: env.SOLAPI_PF_ID, templateId: env.SOLAPI_MFA_TEMPLATE_ID, disableSms: true,
      variables: { '#{인증번호}': code, '#{위치}': place || '알 수 없음', '#{기기}': label || '알 수 없음' } } });
    if (r.status === 'sent') return { ...r, via: 'kakao' };
  }
  const r = await solapiSend(env, { to, from, text: `[밤낮딜리버리] 로그인 인증번호 ${code}\n3분 안에 입력해 주세요. 남에게 알려주지 마세요.` });
  return { ...r, via: 'sms' };
}
async function sendText(env, to, text) {
  const p = normPhone(to);
  if (!p || !env.SOLAPI_API_KEY) return null;
  return solapiSend(env, { to: p, from: normPhone(env.SOLAPI_SENDER), text });
}
function kstNow() {
  const d = new Date(Date.now() + 9 * 3600e3);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------
// 접속 위치 (인터넷 주소 기준, 시·구 정도의 대략적인 위치)
// ---------------------------------------------------------------------
const REGION_KO = {
  Seoul: '서울', Busan: '부산', Daegu: '대구', Incheon: '인천', Gwangju: '광주', Daejeon: '대전', Ulsan: '울산', Sejong: '세종',
  'Gyeonggi-do': '경기', Gyeonggi: '경기', 'Gangwon-do': '강원', Gangwon: '강원', 'Chungcheongbuk-do': '충북', 'North Chungcheong': '충북',
  'Chungcheongnam-do': '충남', 'South Chungcheong': '충남', 'Jeollabuk-do': '전북', 'North Jeolla': '전북', 'Jeollanam-do': '전남', 'South Jeolla': '전남',
  'Gyeongsangbuk-do': '경북', 'North Gyeongsang': '경북', 'Gyeongsangnam-do': '경남', 'South Gyeongsang': '경남', 'Jeju-do': '제주', Jeju: '제주',
};
const CITY_KO = {
  Seoul: '서울', 'Jongno-gu': '종로구', 'Jung-gu': '중구', 'Yongsan-gu': '용산구', 'Seongdong-gu': '성동구', 'Gwangjin-gu': '광진구',
  'Dongdaemun-gu': '동대문구', 'Jungnang-gu': '중랑구', 'Seongbuk-gu': '성북구', 'Gangbuk-gu': '강북구', 'Dobong-gu': '도봉구', 'Nowon-gu': '노원구',
  'Eunpyeong-gu': '은평구', 'Seodaemun-gu': '서대문구', 'Mapo-gu': '마포구', 'Yangcheon-gu': '양천구', 'Gangseo-gu': '강서구', 'Guro-gu': '구로구',
  'Geumcheon-gu': '금천구', 'Yeongdeungpo-gu': '영등포구', 'Dongjak-gu': '동작구', 'Gwanak-gu': '관악구', 'Seocho-gu': '서초구', 'Gangnam-gu': '강남구',
  'Songpa-gu': '송파구', 'Gangdong-gu': '강동구', Suwon: '수원시', Seongnam: '성남시', Goyang: '고양시', Yongin: '용인시', Bucheon: '부천시',
  Ansan: '안산시', Anyang: '안양시', Namyangju: '남양주시', Hwaseong: '화성시', Pyeongtaek: '평택시', Uijeongbu: '의정부시', Siheung: '시흥시',
  Paju: '파주시', Gimpo: '김포시', Gwangmyeong: '광명시', Gunpo: '군포시', Hanam: '하남시', Osan: '오산시', Icheon: '이천시', Guri: '구리시',
  Changwon: '창원시', Cheongju: '청주시', Cheonan: '천안시', Jeonju: '전주시', Pohang: '포항시', Gimhae: '김해시', Gumi: '구미시', Wonju: '원주시',
  Chuncheon: '춘천시', Jinju: '진주시', Yangsan: '양산시', Asan: '아산시', Suncheon: '순천시', Mokpo: '목포시', Yeosu: '여수시', Gyeongju: '경주시',
  'Haeundae-gu': '해운대구', 'Busanjin-gu': '부산진구', 'Nam-gu': '남구', 'Buk-gu': '북구', 'Dong-gu': '동구', 'Seo-gu': '서구', 'Suseong-gu': '수성구',
  'Bupyeong-gu': '부평구', 'Namdong-gu': '남동구', 'Yeonsu-gu': '연수구', 'Gyeyang-gu': '계양구', 'Yuseong-gu': '유성구',
};
const ISP_KO = [[/korea telecom|\bkt\b|kt corp/i, 'KT'], [/sk broadband|sk telecom|\bskt\b/i, 'SK'], [/lg (powercomm|dacom|u\+|uplus)|lg u\+|lguplus/i, 'LG U+']];

export function placeOf(request) {
  const cf = request.cf || {};
  const country = cf.country || '';
  let place = '';
  if (country === 'KR') {
    const region = REGION_KO[cf.region] || cf.region || '';
    const city = CITY_KO[cf.city] || cf.city || '';
    place = [region, city && city !== region ? city : ''].filter(Boolean).join(' ');
  } else if (country) {
    place = ['해외', country, cf.city].filter(Boolean).join(' ');
  }
  const org = String(cf.asOrganization || '');
  const isp = (ISP_KO.find(([re]) => re.test(org)) || [])[1] || org.slice(0, 30);
  const ip = String(request.headers.get('CF-Connecting-IP') || '');
  const masked = ip.includes(':') ? ip.split(':').slice(0, 2).join(':') + ':****' : ip.split('.').slice(0, 2).concat(['***', '***']).join('.');
  return { place: place ? place + ' 근처' : '', isp, ip: ip ? masked : '' };
}
