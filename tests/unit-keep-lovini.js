// 러비니 1210 주문: 셀러가 적은 (킵)과 재고 짝짓기 (2026-12-10 대표님 지적)
//  재고: 베가스 골지V넥니트 브라운 2 / 블랙 2, 미기재 [글램핏/직각어깨]... 그레이 1
//  주문 도매상품명 '골지브이넥니트' (브이 = V)
//  실행: node tests/unit-keep-lovini.js
const vm = require('vm'), fs = require('fs'), path = require('path');
const ctx = { console, window: {}, document: { addEventListener() {}, getElementById() { return null; } }, localStorage: { getItem() {}, setItem() {} },
  ordersMaster: [], currentUserId: 'x' };
vm.createContext(ctx);
vm.runInContext(['color-words.js', 'order-ai.js', 'hap-keep.js'].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n')
  + ';this.T={aiOrder,hkAllocate,hkFinal}', ctx);
const { T } = ctx;
const P = (id, wc, wp, c, s, n) => ({ id, code: 'P' + String(id).padStart(6, '0'), wholesale_company: wc, wholesale_product: wp, color: c, size: s, mall_names: n ? [{ name: n }] : [] });
const GL = '[글램핏/직각어깨] 브이넥 슬림핏 골지 니트/그레이/FREE/1';
T.aiOrder.products = [P(228, '미기재', GL, '그레이', 'FREE', GL), P(1126, '베가스', '골지V넥니트', '브라운', '', ''), P(1423, '베가스', '골지V넥니트', '블랙', '', ''),
  P(500, '에이러브', '버튼워머폴라', '블랙', 'FREE', '')];
T.aiOrder.stock = new Map([[228, 1], [1126, 2], [1423, 2], [500, 0]]);
let fail = 0; const ok = (c, m, x) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  → ' + x)); if (!c) fail++; };
const R = (product, wc, wp) => ({ product, wholesaleCompany: wc, wholesaleProduct: wp, qty: 1 });
const rows = T.hkAllocate([
  R('(킵)' + GL, '베가스', '골지브이넥니트'),
  R('(합)(킵)[글램핏/직각어깨] 브이넥 슬림핏 골지 니트/블랙/FREE/1', '베가스', '골지브이넥니트'),
  R('(킵)[글램핏/직각어깨] 브이넥 슬림핏 골지 니트/핑크/FREE/1', '베가스', '골지브이넥니트'),
  R('(킵)포근 반폴라/블랙/FREE/1', '에이러브', '버튼워머폴라'),
]);
const s = r => JSON.stringify({ keep: r.hkKeep, drop: r.hkDrop, grade: r.hkGrade.grade, p: r.hkProduct && r.hkProduct.id, c: (r.hkGrade.candidates || []).map(c => c.product.id) });
ok(rows[0].hkKeep === 'seller' && rows[0].hkProduct.id === 228, '그레이 → 그레이 재고 (킵) 유지', s(rows[0]));
ok(rows[1].hkKeep === 'seller' && rows[1].hkProduct.id === 1423, '블랙 → 베가스 골지V넥니트 블랙 재고로 찾음, (킵) 유지', s(rows[1]));
ok(rows[2].hkGrade.grade === 'check' && rows[2].hkAsk && !rows[2].hkDrop && rows[2].hkGrade.candidates.some(c => c.product.id === 1126), '핑크(맞는 재고 없음) → 저절로 빼지 않고 셀러에게 물어봄 + 같은 도매처 재고 후보', s(rows[2]));
const one = (pickId, prod = '(킵)[글램핏/직각어깨] 브이넥 슬림핏 골지 니트/핑크/FREE/1', wc = '베가스', wp = '골지브이넥니트') => T.hkAllocate([Object.assign(R(prod, wc, wp), { pickId })])[0];
const picked = one(1126);
ok(picked.hkKeep === 'seller' && !picked.hkAsk && !picked.hkDrop, '셀러가 맞는 재고를 고르면 (킵) 유지', s(picked));
const dropped = one(0);
ok(dropped.hkDrop && !dropped.hkAsk && !T.hkFinal(dropped, dropped.product, false).includes('(킵)'), '셀러가 [(킵) 빼기]를 고르면 (킵) 뺌', s(dropped));
ok(rows[3].hkAsk && rows[3].hkGrade.grade !== 'check', '재고 0이고 고를 후보도 없음 → 물어봄 (빼기 / 그대로)', s(rows[3]));
const forced = one(-1, rows[3].product, '에이러브', '버튼워머폴라');
ok(forced.hkKeep === 'seller' && forced.hkForce && T.hkFinal(forced, forced.product, false).includes('(킵)'), '[(킵) 그대로 두기]를 고르면 (킵) 유지', s(forced));
const nk = vm.runInContext('nameKey', ctx);
ok(nk('골지유넥니트') === nk('골지U넥니트') && nk('골지 브이넥') === nk('골지 V넥'), '유넥 = U넥, 브이넥 = V넥', nk('골지유넥니트') + ' / ' + nk('골지U넥니트'));
console.log(fail ? `실패 ${fail}건` : '모두 통과'); process.exit(fail ? 1 : 0);
