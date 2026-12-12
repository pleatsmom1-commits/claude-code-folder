// =====================================================================
// 상세페이지 자동 제작 (detail/ 화면) 도우미
//  - POST /api/detail/md-comment : 상품 정보(+사진 몇 장)를 보고 AI 가 MD COMMENT(상품 소개글)를 씁니다.
//      관리자 계정으로 로그인해야 쓸 수 있습니다 (사용료 과다 방지). 키는 다른 AI 기능과 같은 ANTHROPIC_API_KEY.
//  - GET  /api/detail/image?url=... : 정해 둔 사진 서버(네이버 쇼핑 사진·플리츠맘)의 사진만 대신 받아 줍니다.
//      (브라우저가 다른 사이트 사진을 그림으로 합칠 때 막히는 문제를 피하려는 용도. 아무 주소나 받아 주지 않음)
// =====================================================================
import { json } from './alimtalk.js';
import { PRICES } from './order_ai.js';

const LIMIT_PER_MIN = 10;
const MAX_IMAGES = 3;
const MAX_IMAGE_B64 = 700_000;   // 사진 1장 최대 크기 (base64 글자 수, 약 500KB)
const IMAGE_HOSTS = ['shop-phinf.pstatic.net', 'pleatsmom.com', 'www.pleatsmom.com'];
const MAX_PROXY_BYTES = 15_000_000;

const SYSTEM = `당신은 한국 여성 의류 쇼핑몰의 상세페이지 "MD COMMENT"(상품 소개글)를 쓰는 MD 입니다.

말투와 형식:
- 우아하고 다정한 존댓말. 4~7문장, 300~450자 정도의 한 단락(필요하면 2단락).
- 옷의 디자인 포인트(무늬, 주름, 넥라인, 소매, 핏), 착용감, 어울리는 자리(모임, 여행, 데일리)를 자연스럽게 소개합니다.
- 이모지, 해시태그, 따옴표 장식은 쓰지 않습니다.

반드시 지킬 것 (허위·과장 광고 방지):
- 주어진 정보와 사진에서 확인되는 사실만 씁니다. 소재(혼용률), 기능(냉감, 흡습 등), 가격, 할인은 정보에 없으면 쓰지 않습니다.
- "최고", "1위", "완벽", "100%" 같은 단정·최상급 표현과 건강·의학적 효과 표현은 쓰지 않습니다.
- 체형 커버는 "~해 보이도록 도와줘요"처럼 부드럽게만 표현합니다.
- 다른 브랜드 이름이나 연예인 이름을 쓰지 않습니다.
- 사이즈 숫자는 따로 표로 나가므로 소개글에 숫자를 나열하지 않습니다. (추천 사이즈 범위 정도는 괜찮음)

소개글 본문만 출력합니다. 제목이나 설명은 붙이지 않습니다.`;

const hits = new Map();
function tooMany(key) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter(t => now - t < 60_000);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) hits.clear();
  return list.length > LIMIT_PER_MIN;
}

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export async function handleDetailMdComment(request, env) {
  if (request.method !== 'POST') return json({ error: 'POST 요청만 받습니다.' }, 405);
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  const userToken = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!userToken) return json({ error: '로그인이 필요합니다.' }, 401);
  const sb = (path, init = {}) => fetch(`${env.SUPABASE_URL}${path}`, {
    ...init,
    headers: { apikey: env.SUPABASE_KEY, Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const userRes = await sb('/auth/v1/user');
  if (!userRes.ok) return json({ error: '로그인이 만료되었습니다. 다시 로그인해 주세요.' }, 401);
  const user = await userRes.json();
  const adminRes = await sb('/rest/v1/rpc/is_admin', { method: 'POST', body: '{}' });
  if (!adminRes.ok || (await adminRes.json()) !== true) return json({ error: '지금은 관리자 계정만 쓸 수 있습니다.' }, 403);

  if (!env.ANTHROPIC_API_KEY) return json({ error: 'AI 가 아직 준비 중입니다. (관리자: Cloudflare 에 ANTHROPIC_API_KEY 등록 필요)' }, 503);
  if (tooMany(user.id)) return json({ error: '잠시 후 다시 시도해 주세요. (1분에 10번까지)' }, 429);

  let body;
  try { body = await request.json(); } catch { return json({ error: '요청 형식이 올바르지 않습니다.' }, 400); }
  const p = body.product || {};
  const sizes = (Array.isArray(p.sizes) ? p.sizes : []).slice(0, 6)
    .map(s => `${clip(s.label, 10) || 'FREE'}: ${Object.entries(s.values || {}).slice(0, 8).map(([k, v]) => `${clip(k, 10)} ${clip(v, 10)}`).join(', ')}`);
  const info = [
    `쇼핑몰: ${clip(body.brand, 30) || '여성 의류 쇼핑몰'}`,
    `상품명: ${clip(p.name, 80)}`,
    `컬러: ${(Array.isArray(p.colors) ? p.colors : []).slice(0, 12).map(c => clip(c, 15)).join(', ')}`,
    `실측(cm): ${sizes.join(' / ')}`,
    `추천 사이즈: ${clip(p.fit, 30)}`,
    `비침: ${clip(p.sheer, 10)} ${clip(p.sheerNote, 60)}`,
    `원산지: ${clip(p.origin, 20)}`,
    `특징 메모(대표님이 적은 것): ${clip(p.memo, 500)}`,
  ].join('\n');

  const content = [];
  for (const img of (Array.isArray(body.images) ? body.images : []).slice(0, MAX_IMAGES)) {
    const data = String(img || '').replace(/^data:image\/jpeg;base64,/, '');
    if (data.length > 0 && data.length < MAX_IMAGE_B64 && /^[A-Za-z0-9+/=]+$/.test(data)) {
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
    }
  }
  content.push({ type: 'text', text: `아래 상품의 MD COMMENT 를 써 주세요.${content.length ? ' 함께 보낸 사진은 실제 상품(마네킹·원단) 사진입니다.' : ''}\n\n${info}` });

  const model = env.AI_MODEL || 'claude-opus-5-5';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': env.ANTHROPIC_API_KEY,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      output_config: { effort: 'low' },
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.log('detail md-comment: Claude API error', res.status, JSON.stringify(data).slice(0, 300));
    return json({ error: '지금은 AI 소개글을 쓸 수 없어요. 잠시 후 다시 시도해 주세요.' }, 502);
  }
  const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
  if (!text) return json({ error: 'AI 가 소개글을 만들지 못했어요. 특징 메모를 조금 더 적고 다시 눌러 주세요.' }, 502);
  // 사용량·비용 기록 (관리자 'AI 사용료' 화면에 '상세페이지 소개글'로 남음. 실패해도 소개글은 돌려줌)
  const u = data.usage || {};
  const [pin, pout] = PRICES[data.model] || PRICES[model] || PRICES['claude-opus-5-5'];
  const inTok = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
  const outTok = u.output_tokens || 0;
  const costUsd = Math.round(inTok * pin + outTok * pout) / 1e6;
  await sb('/rest/v1/ai_usage', {
    method: 'POST', headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ user_id: user.id, company: clip(body.brand, 30), kind: 'detail_md', model: data.model || model,
      input_tokens: inTok, output_tokens: outTok, cost_usd: costUsd, note: clip(p.name, 100) }),
  }).catch(() => {});
  return json({ text, model: data.model || model, cost_usd: costUsd });
}

export async function handleDetailImage(request) {
  if (request.method !== 'GET') return json({ error: 'GET 요청만 받습니다.' }, 405);
  let target;
  try { target = new URL(new URL(request.url).searchParams.get('url') || ''); } catch { return json({ error: '사진 주소가 올바르지 않습니다.' }, 400); }
  if (target.protocol !== 'https:' || !IMAGE_HOSTS.includes(target.hostname)) return json({ error: '이 주소의 사진은 가져올 수 없습니다.' }, 400);
  const res = await fetch(target.toString(), { headers: { 'User-Agent': 'Mozilla/5.0 (detail-page maker)' }, redirect: 'manual' });
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || !type.startsWith('image/')) return json({ error: '사진을 가져오지 못했습니다.' }, 502);
  const len = Number(res.headers.get('Content-Length') || 0);
  if (len > MAX_PROXY_BYTES) return json({ error: '사진이 너무 큽니다.' }, 413);
  return new Response(res.body, { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' } });
}
