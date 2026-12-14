// =====================================================================
// 접수완료 안 누른 주문 알림 문자 (2026-12-14 대표님 요청)
//  - Cloudflare 예약 실행(30분마다)이 부르면, 한국시간 PENDING_REMIND_START(기본 10:00) ~ PENDING_REMIND_END(기본 15:00) 사이에만
//    supabase/pending_reminder.sql 의 pending_accept_summary() 로
//    '오늘 오전 7시 전에 들어왔는데 아직 접수대기인 주문'을 세어 1건이라도 있으면 문자를 보냅니다.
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
  if (!inRemindWindow(env, date)) return { status: 'skipped', reason: '보내는 시간 아님' };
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
    return json({
      inWindowNow: inRemindWindow(env),
      window: `${env.PENDING_REMIND_START || '10:00'} ~ ${env.PENDING_REMIND_END || '15:00'} (30분마다)`,
      summary: s,
      wouldSend: Number(s && s.count) > 0 ? reminderText(s) : '(접수대기 없음 → 문자 안 보냄)',
    });
  } catch (e) {
    return json({ error: '확인 함수가 아직 없습니다. supabase/pending_reminder.sql 을 실행해 주세요.', detail: String(e.message || e) }, 502);
  }
}
