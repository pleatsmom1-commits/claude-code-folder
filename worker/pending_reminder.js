// =====================================================================
// 접수완료 안 누른 주문 알림 문자 (2026-12-14 대표님 요청)
//  - Cloudflare 예약 실행(30분마다)이 부르면, 한국시간 PENDING_REMIND_START(기본 10:00) ~ PENDING_REMIND_END(기본 15:00) 사이에만
//    supabase/pending_reminder.sql 의 pending_accept_summary() 로
//    '오늘 오전 7시 전에 들어왔는데 아직 접수대기인 주문'을 세어 1건이라도 있으면 문자를 보냅니다.
//  - 토·일·공휴일(KR_HOLIDAYS + PENDING_REMIND_HOLIDAYS)에는 보내지 않습니다.
//  - 받는 번호: PENDING_REMIND_PHONE (쉼표로 여러 개 가능). 문자(SMS/LMS)라 카카오 템플릿 승인이 필요 없습니다.
//  - GET /api/pending/remind-preview : 지금 보낸다면 어떤 문자가 가는지 보기만 합니다 (보내지 않음).
// =====================================================================
import { solapiSend, normPhone, json } from './alimtalk.js';

const SITE = 'https://bamnat-delivery.bamnat.workers.dev/';

// 한국시간 'HH:MM' → 분
function toMin(hhmm, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}

export function kstMinutes(date = new Date()) {
  const k = new Date(date.getTime() + 9 * 3600 * 1000);
  return k.getUTCHours() * 60 + k.getUTCMinutes();
}

// 쉬는 날(평일 공휴일·대체공휴일). 토·일은 따로 뺌. 아래 목록(2027년까지) + 해마다 인터넷 공휴일 목록(date.nager.at, 무료·키 없음)을
// 자동으로 받아 합칩니다(대표님 요청 2026-12-14: 해가 바뀌면 자동 연장). 인터넷 목록을 못 받으면 아래 목록만 씀
// 임시공휴일 등은 Cloudflare 변수 PENDING_REMIND_HOLIDAYS 에 "2027-06-03,2027-..." 처럼 더 넣을 수 있음
// (출처: 우주항공청 2027년 월력요항 보도, 부처님오신날 2027-05-13)
export const KR_HOLIDAYS = [
  '2026-12-25',
  '2027-01-01', '2027-02-08', '2027-02-09', '2027-03-01', '2027-05-03', '2027-05-05', '2027-05-13',
  '2027-07-19', '2027-08-16', '2027-09-14', '2027-09-15', '2027-09-16', '2027-10-04', '2027-10-11', '2027-12-27',
];

function kstDate(date) { return new Date(date.getTime() + 9 * 3600 * 1000); }

// 그해 한국 공휴일을 인터넷에서 받아 옴 (Cloudflare 가 하루 동안 저장해 둠). 실패하면 빈 목록
export async function fetchYearHolidays(year) {
  try {
    const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/KR`, {
      cf: { cacheTtl: 86400, cacheEverything: true }, signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const list = await res.json();
    return Array.isArray(list) ? list.map(h => String(h.date || '')).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [];
  } catch { return []; }
}

// 토·일·공휴일이면 true (한국시간 기준). online: 인터넷에서 받은 그해 공휴일
export function isOffDay(env, date = new Date(), online = []) {
  const k = kstDate(date);
  const dow = k.getUTCDay();
  if (dow === 0 || dow === 6) return true;
  const ymd = k.toISOString().slice(0, 10);
  const extra = String(env.PENDING_REMIND_HOLIDAYS || '').split(/[,\s]+/).filter(Boolean);
  return KR_HOLIDAYS.includes(ymd) || extra.includes(ymd) || online.includes(ymd);
}

// 보내는 시간인지: 시작(기본 10:00) ~ 끝(기본 15:00), 끝 시각 포함
export function inRemindWindow(env, date = new Date()) {
  const now = kstMinutes(date);
  const start = toMin(env.PENDING_REMIND_START, 10 * 60);
  const end = toMin(env.PENDING_REMIND_END, 15 * 60);
  return now >= start && now <= end;
}

export function reminderText(s) {
  return `[밤낮딜리버리] 접수완료를 안 누른 주문이 ${s.count}건 있어요`
    + ` (업체 ${s.companies}곳, 가장 오래된 접수 ${s.oldest}).\n`
    + `관리자 주문관리에서 접수완료를 눌러주세요.\n${SITE}`;
}

async function fetchSummary(env) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/pending_accept_summary`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${env.SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!res.ok) throw new Error(`pending_accept_summary HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

export async function runPendingReminder(env, date = new Date()) {
  if (isOffDay(env, date)) return { status: 'skipped', reason: '토·일·공휴일' };
  if (!inRemindWindow(env, date)) return { status: 'skipped', reason: '보내는 시간 아님' };
  const online = await fetchYearHolidays(kstDate(date).getUTCFullYear());
  if (isOffDay(env, date, online)) return { status: 'skipped', reason: '공휴일(인터넷 목록)' };
  const phones = String(env.PENDING_REMIND_PHONE || '').split(/[,;/]+/).map(normPhone).filter(Boolean);
  if (!phones.length) return { status: 'skipped', reason: '받는 번호 없음' };
  const s = await fetchSummary(env);
  if (!s || !Number(s.count)) return { status: 'skipped', reason: '접수대기 없음' };
  if (!env.SOLAPI_API_KEY || !env.SOLAPI_API_SECRET || !env.SOLAPI_SENDER) return { status: 'skipped', reason: '솔라피 키 없음' };
  const from = normPhone(env.SOLAPI_SENDER);
  const results = [];
  for (const to of phones) results.push(await solapiSend(env, { to, from, text: reminderText(s) }));
  return { status: results.every(r => r.status === 'sent') ? 'sent' : 'failed', count: s.count, results };
}

export async function handlePendingRemindPreview(request, env) {
  try {
    const s = await fetchSummary(env);
    const year = kstDate(new Date()).getUTCFullYear();
    const online = await fetchYearHolidays(year);
    return json({
      inWindowNow: inRemindWindow(env) && !isOffDay(env, new Date(), online),
      offDayToday: isOffDay(env, new Date(), online),
      onlineHolidays: { year, count: online.length, dates: online },
      window: `${env.PENDING_REMIND_START || '10:00'} ~ ${env.PENDING_REMIND_END || '15:00'} (30분마다)`,
      summary: s,
      wouldSend: Number(s && s.count) > 0 ? reminderText(s) : '(접수대기 없음 → 문자 안 보냄)',
    });
  } catch (e) {
    return json({ error: '확인 함수가 아직 없습니다. supabase/pending_reminder.sql 을 실행해 주세요.', detail: String(e.message || e) }, 502);
  }
}
