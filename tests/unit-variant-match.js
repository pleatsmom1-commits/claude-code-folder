// 사입할 상품 목록·(킵) 상품 찾기: 컬러·사이즈가 다른 상품으로 잡지 않는지 (2026-11-30 대표님 지적)
//  실행: node tests/unit-variant-match.js  (브라우저 필요 없음)
const vm = require('vm'), fs = require('fs'), path = require('path');
const ctx = { console, window: {}, document: { addEventListener() {}, getElementById() { return null; } }, localStorage: { getItem() {}, setItem() {} },
  ordersMaster: [], currentUserId: 'x', isValidPhone: () => true, formatPhone: x => x, normalizePhone: x => x };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'color-words.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'order-ai.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'hap-keep.js'), 'utf8')
  + ';this.T={aiOrder,aiMatch,aiSibling,aiBuyList,hkMatch}', ctx);
const { T } = ctx;
const P = (id, wc, wp, c, s, n) => ({ id, code: 'P' + String(id).padStart(6, '0'), wholesale_company: wc, wholesale_product: wp, color: c, size: s, mall_names: [{ name: n }] });
T.aiOrder.products = [P(1, '묵찌빠', '삼각골지폴라', '블랙', 'L', '삼각골지폴라'), P(2, '블루라벨', '12번면슬렉스', '화이트', 'XL', '12번면슬렉스'),
  P(3, '블루라벨', '12번면슬렉스', '블랙', 'S', '12번면슬렉스'), P(4, '스네치', '소프트골덴패딩', '블랙', 'FREE', '소프트골덴패딩'), P(5, '청평화', '니트', '', '', '단색니트'),
  P(6, '도안', '맨투맨', '그레이', 'M', '기본맨투맨'), P(7, '도안', '맨투맨', '블루', 'M', '기본맨투맨'), P(8, '도안', '맨투맨', '네이비', 'M', '기본맨투맨'), P(9, '도안', '맨투맨', '옐로우', 'M', '기본맨투맨'), P(10, '도안', '맨투맨', '블랙', 'M', '기본맨투맨')];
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
// 같은 색 다른 말 (2026-11-30 대표님 요청)
const C = (c, inName) => id(inName ? { mallProduct: `기본맨투맨 / ${c} / M`, option: '' } : { mallProduct: '기본맨투맨', option: `${c}/M` });
for (const inName of [false, true]) {
  const tag = inName ? '[상품명에 옵션] ' : '[옵션 칸] ';
  [['회색', 6], ['그레이', 6], ['GRAY', 6], ['곤색', 8], ['파랑', 7], ['파란색', 7], ['노랑색', 9], ['옐로', 9], ['노란색', 9], ['검정', 10], ['검정색', 10], ['Black', 10]]
    .forEach(([c, want]) => check(`${tag}${c} → ${want}번`, C(c, inName) === want, C(c, inName)));
  ['연회색', '연그레이', '스카이', '스카이블루', '다크네이비'].forEach(c => check(`${tag}${c} 는 다른 색 (못 찾음)`, C(c, inName) === null, C(c, inName)));
}
// 세트 = SET = 셋 (2026-11-30)
T.aiOrder.products.push(P(11, '도안', '아노락세트', '블랙', 'M', '하이웨이 아노락 세트'), P(12, '도안', '셋업', '블랙', 'M', '린넨 셋업'));
const N = n => id({ mallProduct: n, option: '블랙/M' });
['하이웨이 아노락 세트', '하이웨이 아노락 SET', '하이웨이 아노락 set', '하이웨이 아노락 셋', '하이웨이 아노락SET', '하이웨이아노락세트'].forEach(n => check(`${n} → 11번`, N(n) === 11, N(n)));
check('셋업은 세트가 아님 (린넨 셋업 그대로 찾음)', N('린넨 셋업') === 12 && N('린넨 세트업') === null, N('린넨 셋업') + ',' + N('린넨 세트업'));
// 컬러·사이즈 칸이 빈 상품: 도매상품명 "12번면슬렉스 / 블랙 / M" 에서 읽음 (2026-12-01, P001085 같은 경우)
const saved = T.aiOrder.products;
T.aiOrder.products = [{ id: 85, code: 'P001085', wholesale_company: '미기재', wholesale_product: '12번면슬렉스 / 블랙 / M', color: '', size: '', mall_names: [{ name: '12번면슬렉스' }] }];
check('빈 칸 상품(블랙/M): 화이트/M 주문은 안 잡힘', id({ mallProduct: '12번면슬렉스', option: '화이트/M' }) === null, id({ mallProduct: '12번면슬렉스', option: '화이트/M' }));
check('빈 칸 상품(블랙/M): 블랙/M 주문은 잡힘', id({ mallProduct: '12번면슬렉스', option: '블랙/M' }) === 85, id({ mallProduct: '12번면슬렉스', option: '블랙/M' }));
check('빈 칸 상품(블랙/M): 상품명에 옵션 화이트/M 도 안 잡힘', id({ mallProduct: '12번면슬렉스 / 화이트 / M', option: '' }) === null, '');
check('(킵) 기존 주문 "(킵)12번면슬렉스 / 화이트 / M / 1개" 도 안 잡힘', T.hkMatch('(킵)12번면슬렉스 / 화이트 / M / 1개', '미기재', '12번면슬렉스 / 블랙 / M') === null, '');
T.aiOrder.products.push({ id: 86, code: 'P000086', wholesale_company: '블루라벨', wholesale_product: '12번면슬렉스', color: '블랙', size: 'S', mall_names: [{ name: '12번면슬렉스' }] });
const sib = T.aiSibling({ mallProduct: '12번면슬렉스', option: '화이트/M' }) || {};
check('없는 컬러는 미기재 말고 블루라벨 도매처를 빌려 씀', sib.wholesale_company === '블루라벨' && sib.wholesale_product === '12번면슬렉스', JSON.stringify(sib));
T.aiOrder.products = [T.aiOrder.products[0]];
const sib2 = T.aiSibling({ mallProduct: '12번면슬렉스', option: '화이트/M' }) || {};
check('미기재뿐이면 도매상품명에서 "/ 블랙 / M" 은 떼고 빌려 씀', sib2.wholesale_product === '12번면슬렉스', JSON.stringify(sib2));
T.aiOrder.products = saved;
// 대표님 재고 예시 (2026-12-01, 대륙의실수샵): 두 가지 등록 방식
T.aiOrder.products = [
  { id: 1085, wholesale_company: '미기재', wholesale_product: '12번면슬렉스 / 블랙 / M / 1개', color: '', size: '', mall_names: [{ name: '12번면슬렉스 / 블랙 / M / 1개' }] },
  { id: 1086, wholesale_company: '미기재', wholesale_product: '어니언 레이어드니트 / 블랙 / 2번 / 1개', color: '', size: '', mall_names: [{ name: '어니언 레이어드니트 / 블랙 / 2번 / 1개' }] },
  { id: 1087, wholesale_company: '미기재', wholesale_product: '어니언 레이어드니트 / 크림 / 2번 / 1개', color: '', size: '', mall_names: [{ name: '어니언 레이어드니트 / 크림 / 2번 / 1개' }] },
  { id: 1120, wholesale_company: '미기재', wholesale_product: '필 니트 맨투맨세트 / 차콜 / FREE / 1개', color: '', size: '', mall_names: [{ name: '필 니트 맨투맨세트 / 차콜 / FREE / 1개' }] },
  { id: 1146, wholesale_company: '스네치', wholesale_product: '소프트골덴패딩', color: '블랙', size: 'FREE', mall_names: [{ name: '소프트골덴패딩' }] },
  { id: 1173, wholesale_company: '블루라벨', wholesale_product: '12번면바지', color: '흰색', size: 'S', mall_names: [] },
];
const R = (n, opt) => id({ mallProduct: n, option: opt });
[['12번면슬렉스', '블랙/M', 1085], ['12번면슬렉스', '화이트/M', null], ['12번면슬렉스 / 블랙 / M', '', 1085], ['어니언 레이어드니트', '블랙/2번', 1086], ['어니언 레이어드니트', '크림/2번', 1087],
 ['어니언 레이어드니트', '블랙/1번', null], ['어니언레이어드니트 / 크림 / 2번', '', 1087], ['필 니트 맨투맨 SET', '차콜/FREE', 1120], ['필 니트 맨투맨세트', '챠콜/F', 1120], ['소프트골덴패딩', '검정/FREE', 1146],
 ['12번면바지', '화이트/S', 1173], ['12번면바지 / 흰색 / S', '', 1173], ['12번면바지', '화이트/M', null]]
  .forEach(([n, o, want]) => check(`재고예시: ${n} ${o} → ${want || '못 찾음'}`, R(n, o) === want, R(n, o)));
const m1085 = T.aiMatch({ mallProduct: '12번면슬렉스', option: '블랙/M' });
check('(킵) 기존 주문 "(킵)12번면바지 / 화이트 / S / 1개" → 1173', (T.hkMatch('(킵)12번면바지 / 화이트 / S / 1개', '블루라벨', '12번면바지') || {}).id === 1173, '');
T.aiOrder.products = saved;
// 사이즈 괄호·같은 말 (2026-12-01 점검)
T.aiOrder.products = [{ id: 501, wholesale_company: 'a', wholesale_product: '바지', color: '블랙', size: 'M(55-66)', mall_names: [{ name: '와이드바지' }] },
  { id: 502, wholesale_company: 'a', wholesale_product: '티', color: '블랙', size: 'XXL', mall_names: [{ name: '반팔티' }] }];
[['와이드바지', '블랙/M(55-66)', 501], ['와이드바지', '블랙/M', 501], ['와이드바지', '블랙/L', null], ['반팔티', '블랙/2XL', 502], ['반팔티', '블랙/XXL', 502], ['반팔티', '블랙/XL', null]]
  .forEach(([n, o, want]) => check(`사이즈: ${n} ${o} → ${want || '못 찾음'}`, R(n, o) === want, R(n, o)));
T.aiOrder.products = saved;
check('(킵) 주문 상품명 찾기도 사이즈 구분', (T.hkMatch('(킵)삼각골지폴라 / 블랙 / XL / 1개', '묵찌빠', '삼각골지폴라') || {}).id === undefined
  && (T.hkMatch('(킵)삼각골지폴라 / 블랙 / L / 1개', '묵찌빠', '삼각골지폴라') || {}).id === 1, '');
// 재고 일치 등급 (2026-12-10 대표님 요청): 확실 / 확인 필요 / 다른 상품
const SM = vm.runInContext('stockMatch', ctx);
const G = (o, list) => { const r = SM(typeof o === 'string' ? { product: o } : o, list); return r.grade + (r.product ? ':' + r.product.id : '') + (r.grade === 'check' ? ':' + r.candidates.map(c => c.product.id).join(',') : ''); };
const Q = (id, wc, wp, c, s, n) => ({ id, code: 'P' + String(id).padStart(6, '0'), wholesale_company: wc, wholesale_product: wp, color: c, size: s, mall_names: n ? [{ name: n }] : [] });
const lux = [
  Q(1, '노블', '세리ops', '네이비 L', '', '스판 반팔 셔링 원피스/세리ops/네이비， L/1개'),                 // 컬러 칸에 컬러+사이즈
  Q(2, '라온', '5147', '브라운 S(24.25)', '', '사이드지퍼 세미와이드 슬랙스 /브라운, S(24.25)/ 1개'),
  Q(3, 'S소울', '로렌jk', '블랙', 'M', '노카라 페블럼 스판 자켓 /블랙, M/ 1개'),
  Q(4, 'S소울', '로렌sk', '블랙', 'M', '노카라 페블럼 스판 스커트 /블랙, M/ 1개'),
  Q(5, 'S소울', '면접무지jk', '블랙', '100(3XL)', '원버튼 정장 자켓/S소울/면접무지jk블랙, 100(3XL)1개'),
  Q(6, 'S소울', '면접무지jk', '블랙', '130(6XL)', '원버튼 정장 자켓/S소울/면접무지jk블랙, 130(6XL)/ 1개'),
  Q(7, '리마인드', '5120', '3진청XL롱', '', '융기모 데님 팬츠/리마인드/5120 3진청, XL, 롱/ 1개'),
  Q(8, 'KDG', '4087', '4연청', 'L기본(165)', '쿨링 부츠컷 청바지'), Q(9, 'KDG', '4087', '4연청', 'L숏(160)', '쿨링 부츠컷 청바지'),
  Q(10, '레주르', '이중샤sk', '블랙 FREE', '', '봄여름 샤 롱스커트(색상 : 블랙 / 사이즈 : FREE)'),
  Q(11, '플로라', '송윤아ops', '', '', '테일러드 롱원피스 /색상=차콜, 사이즈=M / 1개'),                    // 칸이 비고 이름에만 옵션
];
[['스판 반팔 셔링 원피스/세리ops/색상=네이비， 사이즈=L/1개', 'sure:1', '색상=·사이즈= 머리글자와 전각 쉼표'],
 ['스판 반팔 셔링 원피스/세리ops/네이비, L/1개', 'sure:1', '머리글자 없는 새 이름'],
 ['스판 반팔 셔링 원피스/세리ops/네이비, XL/1개', 'diff', '사이즈 다름 → 다른 상품'],
 ['스판 반팔 셔링 원피스/세리ops/블랙, L/1개', 'diff', '컬러 다름 → 다른 상품'],
 ['사이드지퍼 세미와이드 슬랙스 /색상=브라운, 사이즈=S(24.25)/ 1개', 'sure:2', '괄호 붙은 사이즈'],
 ['노카라 페블럼 스판 자켓 / 블랙 / M', 'sure:3', '자켓'],
 ['노카라 페블럼 스판 자켓 세일 / 블랙 / M', 'check:3', '상품명이 비슷하기만 함 → 확인 필요'],
 ['원버튼 정장 자켓/S소울/면접무지jk색상=블랙, 사이즈=100(3XL)1개', 'sure:5', '100(3XL) 은 130(6XL) 이 아님'],
 ['원버튼 정장 자켓/S소울/면접무지jk색상=블랙, 사이즈=130(6XL)/ 1개', 'sure:6', '130(6XL)'],
 ['융기모 데님 팬츠/리마인드/5120 색상=3.진청, 사이즈=XL, 길이=롱/ 1개', 'sure:7', '붙여 적은 컬러 칸 + 3.진청 = 3진청'],
 ['융기모 데님 팬츠/리마인드/5120 색상=3.진청, 사이즈=XL, 길이=숏/ 1개', 'diff', '길이 다름'],
 ['쿨링 부츠컷 청바지', 'check:8,9', '주문에 옵션이 없고 재고가 여러 개 → 확인 필요'],
 ['쿨링 부츠컷 청바지 /색상=4연청, 사이즈=L, 길이선택=숏(160)ver / 1개', 'sure:9', '길이로 구분'],
 ['봄여름 샤 롱스커트(색상 : 블랙 / 사이즈 : FREE)', 'sure:10', '괄호 안 옵션'],
 ['봄여름 샤 롱스커트(색상 : 크림 / 사이즈 : FREE)', 'diff', '괄호 안 옵션 · 컬러 다름'],
 ['테일러드 롱원피스 /차콜, M / 1개', 'sure:11', '칸이 빈 재고: 이름의 옵션으로 비교'],
 ['테일러드 롱원피스 /색상=모카, 사이즈=M / 1개', 'diff', '칸이 빈 재고 · 컬러 다름'],
 ['없는 상품 / 블랙 / M', '', '못 찾음'],
].forEach(([t, want, name]) => check('등급: ' + name, G(t, lux) === want, G(t, lux) + ' ← ' + t));
check('등급: 상품명 뒤에 띄어쓰기로 적은 컬러 (플라워 니트 검정)', G('플라워 니트 검정', [Q(1, 'a', '꽃니트', '검정', 'F', '플라워 니트'), Q(2, 'a', '꽃니트', '아이보리', 'F', '플라워 니트')]) === 'sure:1', G('플라워 니트 검정', [Q(1, 'a', '꽃니트', '검정', 'F', '플라워 니트'), Q(2, 'a', '꽃니트', '아이보리', 'F', '플라워 니트')]));
check('등급: 상품명 뒤 낱말이 컬러·사이즈가 아니면 비슷한 이름 (플라워 니트 가디건)', G('플라워 니트 가디건', [Q(1, 'a', '꽃니트', '검정', 'F', '플라워 니트')]) === 'check:1', G('플라워 니트 가디건', [Q(1, 'a', '꽃니트', '검정', 'F', '플라워 니트')]));
check('등급: 연핑크는 핑크로 자동 연결하지 않음 (확인 필요)', G('머메이드 원피스 / 연핑크 / S', [Q(1, 'a', 'ops', '핑크', 'S', '머메이드 원피스')]) === 'check:1', G('머메이드 원피스 / 연핑크 / S', [Q(1, 'a', 'ops', '핑크', 'S', '머메이드 원피스')]));
check('등급: 영문 뒤에 붙은 컬러(ops핑크)는 읽어냄', G('머메이드 원피스/미샤ops핑크, S/ 1개', [Q(1, 'a', 'ops', '핑크', 'S', '머메이드 원피스')]) === 'sure:1', G('머메이드 원피스/미샤ops핑크, S/ 1개', [Q(1, 'a', 'ops', '핑크', 'S', '머메이드 원피스')]));
check('등급: 한글 상품명에 붙은 컬러(리우리우블랙)는 확인 필요', G('보정팬티/리우리우블랙, L(90-95) / 1개', [Q(1, 'a', '보정', '블랙', 'L(90-95)', '보정팬티')]) === 'check:1', G('보정팬티/리우리우블랙, L(90-95) / 1개', [Q(1, 'a', '보정', '블랙', 'L(90-95)', '보정팬티')]));
check('등급: 도매처·도매상품명이 같으면 같은 상품명으로 봄', G({ product: '우리끼리 부르는 이름 / 블랙 / M', wholesale_company: 'S소울', wholesale_product: '로렌jk' }, lux) === 'sure:3', '');
console.log(`\nRESULT: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
