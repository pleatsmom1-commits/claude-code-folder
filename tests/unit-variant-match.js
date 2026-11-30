// 사입할 상품 목록·(킵) 상품 찾기: 컬러·사이즈가 다른 상품으로 잡지 않는지 (2026-11-30 대표님 지적)
//  실행: node tests/unit-variant-match.js  (브라우저 필요 없음)
const vm = require('vm'), fs = require('fs'), path = require('path');
const ctx = { console, window: {}, document: { addEventListener() {}, getElementById() { return null; } }, localStorage: { getItem() {}, setItem() {} },
  ordersMaster: [], currentUserId: 'x', isValidPhone: () => true, formatPhone: x => x, normalizePhone: x => x };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'order-ai.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'hap-keep.js'), 'utf8')
  + ';this.T={aiOrder,aiMatch,aiSibling,aiBuyList,hkMatch}', ctx);
const { T } = ctx;
const P = (id, wc, wp, c, s, n) => ({ id, code: 'P' + String(id).padStart(6, '0'), wholesale_company: wc, wholesale_product: wp, color: c, size: s, mall_names: [{ name: n }] });
T.aiOrder.products = [P(1, '묵찌빠', '삼각골지폴라', '블랙', 'L', '삼각골지폴라'), P(2, '블루라벨', '12번면슬렉스', '화이트', 'XL', '12번면슬렉스'),
  P(3, '블루라벨', '12번면슬렉스', '블랙', 'S', '12번면슬렉스'), P(4, '스네치', '소프트골덴패딩', '블랙', 'FREE', '소프트골덴패딩'), P(5, '청평화', '니트', '', '', '단색니트')];
T.aiOrder.stock = new Map(); T.aiOrder.mode = 'order';
let pass = 0, fail = 0;
const check = (name, ok, info) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  → ' + info}`); };
const id = o => (T.aiMatch(o) || {}).id || null;
for (const inName of [false, true]) {
  const O = (n, c, s, q = 1) => inName ? { mallProduct: `${n} / ${c} / ${s}`, option: '', qty: q } : { mallProduct: n, option: `${c}/${s}`, qty: q };
  const tag = inName ? '[상품명에 옵션] ' : '[옵션 칸] ';
  check(tag + '블랙/XL 은 블랙 L 이 아님', id(O('삼각골지폴라', '블랙', 'XL')) === null, id(O('삼각골지폴라', '블랙', 'XL')));
  check(tag + '그레이/L 은 블랙 L 이 아님', id(O('삼각골지폴라', '그레이', 'L')) === null, id(O('삼각골지폴라', '그레이', 'L')));
  check(tag + '블랙/L 은 블랙 L', id(O('삼각골지폴라', '블랙', 'L')) === 1, id(O('삼각골지폴라', '블랙', 'L')));
  check(tag + '화이트/M 은 화이트 XL 이 아님', id(O('12번면슬렉스', '화이트', 'M')) === null, id(O('12번면슬렉스', '화이트', 'M')));
  check(tag + '블랙/S 는 블랙 S', id(O('12번면슬렉스', '블랙', 'S')) === 3, id(O('12번면슬렉스', '블랙', 'S')));
  check(tag + '블랙/F 는 블랙 FREE', id(O('소프트골덴패딩', '블랙', 'F')) === 4, id(O('소프트골덴패딩', '블랙', 'F')));
  check(tag + '컬러·사이즈 없는 상품은 그대로 잡힘', id(O('단색니트', '네이비', 'M')) === 5, id(O('단색니트', '네이비', 'M')));
  const orders = [O('삼각골지폴라', '블랙', 'XL'), O('삼각골지폴라', '그레이', 'L'), O('12번면슬렉스', '화이트', 'M'), O('12번면슬렉스', '화이트', 'M'), O('12번면슬렉스', '블랙', 'S')];
  orders.forEach(o => { o.match = T.aiMatch(o); const s = o.match ? null : T.aiSibling(o); o.wholesaleCompany = (o.match || s || {}).wholesale_company || ''; o.wholesaleProduct = (o.match || s || {}).wholesale_product || ''; });
  const rows = T.aiBuyList(orders).rows.map(r => `${r.company}|${r.product}|${r.color}|${r.size}|${r.need}`).sort();
  const want = ['묵찌빠|삼각골지폴라|그레이|L|1', '묵찌빠|삼각골지폴라|블랙|XL|1', '블루라벨|12번면슬렉스|블랙|S|1', '블루라벨|12번면슬렉스|화이트|M|2'].sort();
  check(tag + '사입할 상품 목록이 주문 컬러·사이즈 그대로', JSON.stringify(rows) === JSON.stringify(want), JSON.stringify(rows));
}
check('(킵) 주문 상품명 찾기도 사이즈 구분', (T.hkMatch('(킵)삼각골지폴라 / 블랙 / XL / 1개', '묵찌빠', '삼각골지폴라') || {}).id === undefined
  && (T.hkMatch('(킵)삼각골지폴라 / 블랙 / L / 1개', '묵찌빠', '삼각골지폴라') || {}).id === 1, '');
console.log(`\nRESULT: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
