// 상세페이지 자동 제작 도우미(worker/detail.js) 점검. 사용: node tests/worker-detail.mjs
const W = new URL('..', import.meta.url).href.replace(/\/$/, '');
const { handleDetailMdComment, handleDetailImage } = await import(W + '/worker/detail.js');
const env = { SUPABASE_URL: 'https://sb', SUPABASE_KEY: 'k', ANTHROPIC_API_KEY: 'sk-test' };
let admin = true, claude = [], usage = [], fetched = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith('/auth/v1/user')) return init.headers.Authorization === 'Bearer bad' ? new Response('{}', { status: 401 }) : new Response(JSON.stringify({ id: 'u1' }));
  if (u.includes('/rpc/is_admin')) return new Response(JSON.stringify(admin));
  if (u.includes('/ai_usage')) { usage.push(JSON.parse(init.body)); return new Response(''); }
  if (u.includes('api.anthropic.com')) {
    claude.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ model: 'claude-opus-5-5', usage: { input_tokens: 2000, output_tokens: 400 }, content: [{ type: 'text', text: '  우아한 플리츠 티셔츠예요.  ' }] }));
  }
  if (u.startsWith('https://shop-phinf.pstatic.net/')) { fetched.push(u); return new Response(new Uint8Array([1, 2, 3]), { headers: { 'Content-Type': 'image/png' } }); }
  throw new Error('unexpected ' + u);
};
const ok = (c, m, x = '') => { console.log(c ? 'PASS' : 'FAIL', m, x); if (!c) process.exitCode = 1; };
const post = (body, token = 'good', origin) => new Request('https://x.dev/api/detail/md-comment', {
  method: 'POST', body: JSON.stringify(body), headers: { Authorization: `Bearer ${token}`, ...(origin ? { Origin: origin } : {}) } });
const body = { brand: '플리츠맘', product: { name: '오색링 가오리 플리츠티', colors: ['그레이'], sizes: [{ label: 'FREE', values: { 총장: '49' } }], memo: '보트넥' },
  images: ['data:image/jpeg;base64,QUJD', 'not-base64!!'] };

let res = await handleDetailMdComment(post(body), env), r = await res.json();
ok(res.status === 200 && r.text === '우아한 플리츠 티셔츠예요.', 'admin gets AI comment', JSON.stringify(r));
const msg = claude[0].messages[0].content;
ok(msg.filter(c => c.type === 'image').length === 1, 'only valid image sent');
ok(msg.at(-1).text.includes('총장 49') && msg.at(-1).text.includes('보트넥'), 'product info sent');
ok(claude[0].system.includes('허위') && claude[0].model === 'claude-opus-5-5', 'system prompt + model');
ok(usage.length === 1 && usage[0].kind === 'detail_md' && usage[0].company === '플리츠맘' && Math.abs(usage[0].cost_usd - 0.016) < 1e-9, 'usage logged', JSON.stringify(usage[0]));

res = await handleDetailMdComment(post(body, 'bad'), env); ok(res.status === 401, 'bad token → 401');
res = await handleDetailMdComment(new Request('https://x.dev/api/detail/md-comment', { method: 'POST', body: '{}' }), env); ok(res.status === 401, 'no token → 401');
admin = false; res = await handleDetailMdComment(post(body), env); ok(res.status === 403, 'non-admin → 403'); admin = true;
res = await handleDetailMdComment(post(body, 'good', 'https://evil.com'), env); ok(res.status === 403, 'other origin → 403');
res = await handleDetailMdComment(post(body), { ...env, ANTHROPIC_API_KEY: '' }); ok(res.status === 503, 'no key → 503');
ok(claude.length === 1, 'no extra AI calls');

const img = (q) => handleDetailImage(new Request('https://x.dev/api/detail/image?url=' + encodeURIComponent(q)));
res = await img('https://shop-phinf.pstatic.net/a/b.png'); ok(res.status === 200 && res.headers.get('Content-Type') === 'image/png', 'allowed image proxied');
res = await img('https://evil.com/a.png'); ok(res.status === 400, 'other host blocked');
res = await img('http://shop-phinf.pstatic.net/a.png'); ok(res.status === 400, 'http blocked');
res = await img('https://shop-phinf.pstatic.net.evil.com/a.png'); ok(res.status === 400, 'lookalike host blocked');
ok(fetched.length === 1, 'only one real fetch');
