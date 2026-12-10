// 러비니 1210 주문: 셀러가 적은 (킵)과 재고 짝짓기 (2026-12-10 대표님 지적)
//  재고: 베가스 골지V넥니트 브라운 2 / 블랙 2, 미기재 [글램핏/직각어깨]... 그레이 1
//  주문 도매상품명 '골지브이넥니트' (브이 = V)
//  실행: node tests/unit-keep-lovini.js
const vm = require('vm'), fs = require('fs'), path = require('path');
const ctx = { console, window: {}, document: { addEventListener() {}, getElementById() { return null; } }, localStorage: { getItem() {}, setItem() {} },
  ordersMaster: [], currentUserId: 'x' };
vm.createContext(ctx);
vm.runInContext(['color-words.js', 'order-ai.js', 'hap-keep.js'].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n')
  + ';this.T={aiOrder,hkAllocate,hkFinal,hkGradeBadge}', ctx);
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
ok(rows[1].hkGrade.grade === 'check' && rows[1].hkGrade.candidates.length === 1 && rows[1].hkGrade.candidates[0].product.id === 1423 && /조금 다름/.test(rows[1].hkGrade.reason),
  '블랙 → 이름이 1~2글자 다른 베가스 골지V넥니트 블랙을 "이 재고가 맞나요?"로 물어봄', s(rows[1]) + rows[1].hkGrade.reason);
const blackPicked = T.hkAllocate([Object.assign(R('(합)(킵)[글램핏/직각어깨] 브이넥 슬림핏 골지 니트/블랙/FREE/1', '베가스', '골지브이넥니트'), { pickId: 1423 })])[0];
ok(blackPicked.hkKeep === 'seller' && blackPicked.hkProduct.id === 1423, '셀러가 "맞아요" 고르면 그 재고로 (킵) 유지', s(blackPicked));
ok(rows[2].hkGrade.grade === 'check' && rows[2].hkAsk && !rows[2].hkDrop && rows[2].hkGrade.candidates.some(c => c.product.id === 1126), '핑크(맞는 재고 없음) → 저절로 빼지 않고 셀러에게 물어봄 + 같은 도매처 재고 후보', s(rows[2]));
const one = (pickId, prod = '(킵)[글램핏/직각어깨] 브이넥 슬림핏 골지 니트/핑크/FREE/1', wc = '베가스', wp = '골지브이넥니트') => T.hkAllocate([Object.assign(R(prod, wc, wp), { pickId })])[0];
const picked = one(1126);
ok(picked.hkKeep === 'seller' && !picked.hkAsk && !picked.hkDrop, '셀러가 맞는 재고를 고르면 (킵) 유지', s(picked));
const dropped = one(0);
ok(dropped.hkDrop && !dropped.hkAsk && !T.hkFinal(dropped, dropped.product, false).includes('(킵)'), '셀러가 [(킵) 빼기]를 고르면 (킵) 뺌', s(dropped));
ok(rows[3].hkAsk && rows[3].hkGrade.grade !== 'check', '재고 0이고 고를 후보도 없음 → 물어봄 (빼기 / 그대로)', s(rows[3]));
// 노랑 2: (킵)을 안 적었는데 재고가 확실히 있음 → 물어봄
const plain = (pickId) => T.hkAllocate([Object.assign(R('[글램핏/직각어깨] 브이넥 슬림핏 골지 니트/그레이/FREE/1', '베가스', '골지브이넥니트'), { pickId })])[0];
const q = plain(undefined);
ok(q.hkAsk2 && !q.hkKeep, '(킵) 안 적고 재고 있음 → "(킵) 넣을까요?" 물어봄', s(q));
ok(plain(228).hkKeep === 'auto' && !plain(228).hkAsk2, '예 → (킵) 넣음', s(plain(228)));
ok(!plain(0).hkKeep && !plain(0).hkAsk2, '아니요 → 사입', s(plain(0)));
const none = T.hkAllocate([R('[따뜻포근] 반폴라/블랙/FREE/1', '에이러브', '버튼워머폴라')])[0];
ok(!none.hkKeep && !none.hkAsk && !none.hkAsk2 && T.hkGradeBadge(none) === '', '(킵) 안 적고 재고도 없음 → 표시 없이 사입', s(none));
const near = vm.runInContext('nameNear', ctx);
ok(near('골지브이넥니트', '골지v넥니트') && near('골지유넥니트', '골지u넥니트') && near('버튼워머폴라', '버튼워머폴라티') && !near('니트', '셔츠') && !near('울와이드팬츠', '린넨셔츠'),
  '1~2글자 다른 이름만 비슷하다고 봄');
console.log(fail ? `실패 ${fail}건` : '모두 통과'); process.exit(fail ? 1 : 0);
