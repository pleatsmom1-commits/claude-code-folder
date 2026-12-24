// =====================================================================
// 관리자 > 정산서 발송
//  - 정산 거래처 연락처 관리 (엑셀 일괄 등록 / 개별 수정)
//  - 정산청구서 엑셀(.xlsm)의 정산서DB 시트 → 업체별 정산서 저장 → 링크 생성
//  index.html 의 supabaseClient, currentRole, escapeHtml, fetchAllRows, dbErrorMessage 를 사용합니다.
// =====================================================================

const SETTLE_PAGE_PATH = '/settle';
const SETTLE_RESULT_MESSAGE = { '청구': '입금 부탁드립니다.', '이월': '결제완료, 잔여금입니다.', '영수': '결제완료' };

let settleContacts = [];          // [{company, phone, memo}]
let settleSignupProfiles = [];    // 승인된 셀러 회원가입 정보 [{company, phone}] — 연락처 표 '확인 필요' 비교용
let settleContactIssueOnly = false; // 연락처 표: '확인 필요'만 보기
let settleContactChecked = new Set(); // 연락처 표에서 공지 문자 보낼 업체 (정산서와 상관없음)
let settleMsgMode = 'settle';     // 문자 창: 'settle' = 위 정산서 표, 'notice' = 연락처 표(일반 공지), 'unpaid' = 미납 업체 표
let settleExcelRows = null;       // 엑셀에서 읽은 정산서 (정산일 무관 전체)
let settleExcelFileName = '';
let settleSaved = [];             // 선택한 정산일의 저장된 정산서
let settleLoadedTab = false;
let settleChecked = new Set();     // 발송할 업체로 체크한 상호 (비어 있으면 전체 발송)
let settleCheckedDate = null;
let settleVersions = [];           // 선택한 정산일의 회차 기록 (settlement_versions)
let settleVersionsReady = true;    // settlement_versions.sql 을 실행하지 않았으면 false (회차 기록 없이 동작)
// 조회 조건 ([조회] 버튼을 눌렀을 때만 바뀜)
const SETTLE_QUERY_DEFAULT = { status: 'all', result: 'all', phone: 'all', keyword: '', sort: 'seq' };
let settleQuery = { ...SETTLE_QUERY_DEFAULT };

function settleNorm(value) {
    return String(value ?? '').replace(/\s+/g, '').toLowerCase();
}

// 숫자만 남겨 휴대폰/전화번호 형식이면 돌려주고, 아니면 null ("연락처 없음" 등)
function settlePhone(value) {
    const digits = String(value ?? '').replace(/\D/g, '');
    if (/^01\d{8,9}$/.test(digits) || /^0\d{8,10}$/.test(digits)) return digits;
    return null;
}

function settlePhoneLabel(phone) {
    if (!phone) return '';
    if (phone.length === 11) return `${phone.slice(0, 3)}-${phone.slice(3, 7)}-${phone.slice(7)}`;
    if (phone.length === 10) return `${phone.slice(0, 3)}-${phone.slice(3, 6)}-${phone.slice(6)}`;
    return phone;
}

function settleWon(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toLocaleString('ko-KR') : '';
}

function settleRandomToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function settleLink(token) {
    return `${location.origin}${SETTLE_PAGE_PATH}?t=${token}`;
}

// 엑셀 날짜(일련번호 / 문자열 / Date) → 'YYYY-MM-DD'
function settleDateKey(value) {
    if (value == null || value === '') return null;
    if (typeof value === 'number') {
        const d = new Date(Math.round((value - 25569) * 86400000));
        return d.toISOString().slice(0, 10);
    }
    if (value instanceof Date) {
        return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    }
    const m = String(value).trim().match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null;
}

// DB(jsonb)는 키 순서를 바꿔 저장하므로, 비교할 때는 키를 정렬해서 문자열로 만듭니다.
function settleStableJson(value) {
    if (Array.isArray(value)) return '[' + value.map(settleStableJson).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + settleStableJson(value[k])).join(',') + '}';
    }
    return JSON.stringify(value ?? null);
}

// 정산서 내용 비교용: 엑셀에서 몇 번째 줄이었는지(seq)는 내용이 아니므로 뺍니다.
// 금액뿐 아니라 사입내역·송장번호·택배비·기타청구 내용 등 정산서에 보이는 모든 값이 하나라도 다르면 '바뀜'입니다.
function settleContentKey(data) {
    if (!data || typeof data !== 'object') return settleStableJson(data);
    const { seq, ...rest } = data;
    return settleStableJson(rest);
}

// 사입내역(매장별) 바뀐 점: 추가/빠짐/금액·사입정보 변경
function settleStoresDiff(prev, cur) {
    const key = s => String(s.name ?? '').trim();
    const pm = new Map(prev.map(s => [key(s), s]));
    const cm = new Map(cur.map(s => [key(s), s]));
    const out = [];
    for (const [name, s] of cm) {
        const o = pm.get(name);
        if (!o) out.push(`사입 추가: ${name || '(매장명 없음)'}`);
        else if (settleStableJson(o) !== settleStableJson(s)) {
            out.push(Number(o.amount) !== Number(s.amount)
                ? `${name} 대납 ${settleWon(o.amount)} → ${settleWon(s.amount)}`
                : `${name} 사입정보 ${o.info ?? ''} → ${s.info ?? ''}`);
        }
    }
    for (const name of pm.keys()) if (!cm.has(name)) out.push(`사입 빠짐: ${name || '(매장명 없음)'}`);
    return out;
}

// 청구 안내문 아래 참고사항: 입금은 정산일 오전에 입금 확인한 시점까지 반영 (요일은 날짜로 자동 계산, settle.html 과 같은 문구)
function settlePayNoteLines(key) {
    const m = String(key || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return [];
    const day = '일월화수목금토'[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()];
    return [
        `[ 청구관련 참고사항 ]`,
        `나 오늘 오전에 입금했는데 왜 청구액이 다르지?`,
        `입금액은 ${Number(m[2])}월 ${Number(m[3])}일(${day}) 오전에 입금 확인한 시점까지 들어온 금액입니다.`,
        `그 이후에 입금하셨다면 다음 정산서에 반영되니 걱정하지 않으셔도 되십니다.`,
        ``,
    ];
}

function settleShortDate(key) {
    const [, m, d] = String(key || '').split('-');
    return m && d ? `${m}/${d}` : key;
}

// ---------------------------------------------------------------------
// 탭 진입
// ---------------------------------------------------------------------
function onSettleTabOpened() {
    if (settleLoadedTab) return;
    settleLoadedTab = true;
    const dateInput = document.getElementById('settle-date');
    if (!dateInput.value) dateInput.value = settleDateKey(new Date());
    fetchSettleContacts();
    loadSavedSettlements();
    document.getElementById('settle-hist-from').value = settleDateOffset(7);
    document.getElementById('settle-hist-to').value = settleDateOffset(0);
}

// ---------------------------------------------------------------------
// 1. 정산 거래처 연락처
// ---------------------------------------------------------------------
async function fetchSettleContacts() {
    if (!supabaseClient || currentRole !== 'admin') return;
    const { data, error } = await fetchAllRows(() =>
        supabaseClient.from('settle_contacts').select('*').order('company')
    );
    if (error) {
        alert('정산 거래처 연락처를 불러오지 못했습니다.\n\n' + dbErrorMessage(error)
            + '\n\n(Supabase에서 supabase/settlement.sql 을 실행했는지 확인해주세요)');
        return;
    }
    settleContacts = data;
    // 회원가입(승인된 셀러) 연락처: 같은 상호인데 번호가 다른 곳을 찾는 데 씁니다.
    const prof = await fetchAllRows(() =>
        supabaseClient.from('profiles').select('company,phone,role,status').eq('role', 'seller').eq('status', 'approved'));
    settleSignupProfiles = prof.error ? [] : (prof.data || []);
    renderSettleContacts();
    renderSettleTable();
}

// 거래처 1곳의 보낼 번호 목록: [대표 연락처, 추가 연락처들…] (정산서·문자는 이 번호 모두에게 감)
//  phone2(추가 연락처)는 여러 개면 쉼표로 구분해 저장 — worker/alimtalk.js contactPhoneMap 과 같은 규칙
function settleContactPhones(c) {
    if (!c) return [];
    const list = [c.phone, ...String(c.phone2 ?? '').split(/[,;/\n]+/)].map(settlePhone).filter(Boolean);
    return [...new Set(list)];
}

function settleExtraPhones(c) {
    return String(c && c.phone2 || '').split(/[,;/\n]+/).map(settlePhone).filter(Boolean);
}

function settleContactByName(company) {
    const key = settleNorm(company);
    return settleContacts.find(x => settleNorm(x.company) === key);
}

// 대표 연락처(없으면 추가 연락처 첫 번호). 없으면 null
function settleContactPhone(company) {
    return settleContactPhones(settleContactByName(company))[0] || null;
}

// 정산서·미납 표의 연락처 칸: 번호 + (추가 연락처가 있으면) '외 N개'
function settlePhoneCell(company) {
    const phones = settleContactPhones(settleContactByName(company));
    if (!phones.length) return '<span class="text-rose-500 font-bold">연락처 없음</span>';
    const more = phones.length > 1
        ? ` <span class="settle-extra-tag px-1 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold" title="${escapeHtml(phones.slice(1).map(settlePhoneLabel).join(', '))} 에도 함께 보냅니다">+추가 ${phones.length - 1}</span>`
        : '';
    return escapeHtml(settlePhoneLabel(phones[0])) + more;
}

// 확인이 필요한 연락처 줄
//  same  : 같은 번호가 다른 상호로도 등록됨 → [그 상호들]
//  signup: 같은 상호로 회원가입했는데 가입 번호가 다름 → [가입 번호들]
//  sig   : [그대로 두기]를 누른 내용과 같으면 다시 표시하지 않기 위한 표시값
function settleContactIssue(c) {
    const same = c.phone ? settleContacts.filter(x => x.company !== c.company && x.phone === c.phone).map(x => x.company).sort() : [];
    const key = settleNorm(c.company);
    const signup = [...new Set(settleSignupProfiles
        .filter(p => settleNorm(p.company) === key)
        .map(p => settlePhone(p.phone))
        .filter(ph => ph && ph !== c.phone))].sort();
    if (!same.length && !signup.length) return null;
    const sig = `P:${c.phone || ''}|S:${same.join(',')}|G:${signup.join(',')}`;
    if (c.check_ok === sig) return null;
    return { same, signup, sig };
}

function settleIssueHtml(c, issue) {
    if (!issue) return '';
    const b = (label, fn, cls) => `<button data-company="${escapeHtml(c.company)}" onclick="${fn}" class="px-2 py-0.5 rounded border text-[11px] font-bold ${cls}">${label}</button>`;
    const lines = [];
    if (issue.same.length) lines.push(`<div>⚠️ <b>번호가 같은 다른 상호:</b> ${issue.same.map(n => `<a href="javascript:void(0)" data-company="${escapeHtml(n)}" onclick="settleShowContact(this.dataset.company)" class="underline">${escapeHtml(n)}</a>`).join(', ')} <span class="font-normal text-amber-700">→ 같은 업체면 둘 중 하나를 [삭제]하세요</span></div>`);
    if (issue.signup.length) lines.push(`<div>⚠️ <b>회원가입 번호가 달라요:</b> ${issue.signup.map(settlePhoneLabel).join(', ')}
        ${issue.signup.length === 1 ? b('가입 번호로 바꾸기', 'useSettleSignupPhone(this.dataset.company)', 'bg-white border-amber-300 text-amber-800 hover:bg-amber-100') : ''}</div>`);
    return `<div class="settle-issue mt-1 p-1.5 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1 font-normal">${lines.join('')}
        <div>${b('그대로 두기', 'keepSettleContact(this.dataset.company)', 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100')}</div></div>`;
}

function toggleSettleIssueOnly() {
    settleContactIssueOnly = !settleContactIssueOnly;
    renderSettleContacts();
}

// [그대로 두기]: 지금 내용 그대로 괜찮다고 기록 → 표시가 사라짐 (번호나 상호가 또 바뀌면 다시 표시)
async function keepSettleContact(company) {
    const c = settleContacts.find(x => x.company === company);
    const issue = c && settleContactIssue(c);
    if (!issue) return;
    const { error } = await supabaseClient.from('settle_contacts').update({ check_ok: issue.sig }).eq('company', company);
    if (error) { alert('저장 실패: ' + dbErrorMessage(error) + '\n\n(Supabase에서 supabase/settle_contact_auto.sql 을 실행했는지 확인해주세요)'); return; }
    c.check_ok = issue.sig;
    // 같은 번호로 묶인 다른 상호도 (가입 번호 문제가 없으면) 함께 '그대로 두기'
    for (const name of issue.same) {
        const o = settleContacts.find(x => x.company === name);
        const oi = o && settleContactIssue(o);
        if (!oi || oi.signup.length) continue;
        const r = await supabaseClient.from('settle_contacts').update({ check_ok: oi.sig }).eq('company', name);
        if (!r.error) o.check_ok = oi.sig;
    }
    renderSettleContacts();
}

// [가입 번호로 바꾸기]
async function useSettleSignupPhone(company) {
    const c = settleContacts.find(x => x.company === company);
    const issue = c && settleContactIssue(c);
    if (!issue || issue.signup.length !== 1) return;
    const phone = issue.signup[0];
    if (!confirm(`[${company}] 연락처를 회원가입 번호로 바꿀까요?\n\n지금: ${settlePhoneLabel(c.phone) || '(없음)'}\n바꿀 번호: ${settlePhoneLabel(phone)}`)) return;
    const { error } = await supabaseClient.from('settle_contacts').update({ phone, updated_at: new Date().toISOString() }).eq('company', company);
    if (error) { alert('저장 실패: ' + dbErrorMessage(error)); return; }
    c.phone = phone;
    renderSettleContacts();
    renderSettleTable();
}

function renderSettleContacts() {
    if (settleUnpaidRows.length) renderSettleUnpaid(); // 연락처가 바뀌면 미납 표의 연락처·체크칸도 다시 그림
    const keyword = settleNorm(document.getElementById('settle-contact-search').value);
    const withPhone = settleContacts.filter(c => settleContactPhones(c).length).length;
    const withExtra = settleContacts.filter(c => settleExtraPhones(c).length).length;
    document.getElementById('settle-contact-count').textContent =
        `총 ${settleContacts.length}곳 · 연락처 있음 ${withPhone} · 없음 ${settleContacts.length - withPhone}${withExtra ? ` · 추가 연락처 ${withExtra}곳` : ''}`;
    const issues = new Map();
    settleContacts.forEach(c => { const i = settleContactIssue(c); if (i) issues.set(c.company, i); });
    const issueBtn = document.getElementById('settle-issue-btn');
    if (issueBtn) {
        issueBtn.classList.toggle('hidden', !issues.size && !settleContactIssueOnly);
        issueBtn.textContent = settleContactIssueOnly ? `전체 보기 (확인 필요 ${issues.size}곳)` : `⚠️ 확인 필요 ${issues.size}곳만 보기`;
        issueBtn.classList.toggle('bg-amber-50', !settleContactIssueOnly);
        issueBtn.classList.toggle('bg-slate-100', settleContactIssueOnly);
    }

    const list = settleContacts.filter(c =>
        (!settleContactIssueOnly || issues.has(c.company)) &&
        (!keyword || settleNorm(c.company).includes(keyword) || `${c.phone || ''},${c.phone2 || ''}`.includes(keyword.replace(/\D/g, '') || '@@')));
    settleContactShown = list;
    settleUpdateNoticeButton();
    const tbody = document.getElementById('settle-contact-list');
    const all = document.getElementById('settle-contact-check-all');
    if (all) {
        const can = list.filter(c => settleContactPhones(c).length);
        all.checked = can.length > 0 && can.every(c => settleContactChecked.has(c.company));
    }
    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="5" class="p-6 text-center text-slate-400">${settleContacts.length ? '검색 결과가 없습니다.' : '등록된 연락처가 없습니다. [연락처 엑셀 올리기]로 등록하세요.'}</td></tr>`;
        return;
    }
    tbody.innerHTML = list.map(c => `
        <tr class="hover:bg-slate-50 ${settleContactChecked.has(c.company) ? 'bg-amber-50/60' : ''}">
            <td class="p-2.5"><input type="checkbox" data-company="${escapeHtml(c.company)}" ${settleContactPhones(c).length ? '' : 'disabled title="연락처가 없어 문자를 보낼 수 없습니다"'}
                ${settleContactChecked.has(c.company) ? 'checked' : ''} onchange="toggleSettleContactCheck(this.dataset.company, this.checked)" class="w-4 h-4 align-middle cursor-pointer disabled:cursor-not-allowed"></td>
            <td class="p-2.5 font-bold">${escapeHtml(c.company)}${c.memo === '회원가입 자동 등록' ? ' <span class="settle-auto-tag ml-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold" title="셀러 회원가입을 승인할 때 자동으로 추가된 거래처입니다">회원가입</span>' : ''}${settleIssueHtml(c, issues.get(c.company))}</td>
            <td class="p-2.5 align-top">
                <input type="text" value="${escapeHtml(settlePhoneLabel(c.phone))}" placeholder="연락처 없음"
                    data-company="${escapeHtml(c.company)}" onchange="saveSettleContactPhone(this)"
                    class="w-36 px-2 py-1 border rounded text-xs ${c.phone ? '' : 'bg-rose-50 border-rose-200'}">
            </td>
            <td class="p-2.5 align-top">
                <input type="text" value="${escapeHtml(settleExtraPhones(c).map(settlePhoneLabel).join(', '))}" placeholder="없음 (여러 개는 쉼표로)"
                    data-company="${escapeHtml(c.company)}" onchange="saveSettleContactPhone2(this)"
                    class="settle-phone2 w-56 px-2 py-1 border rounded text-xs ${settleExtraPhones(c).length ? 'bg-sky-50 border-sky-200' : ''}">
            </td>
            <td class="p-2.5 text-center">
                <button data-company="${escapeHtml(c.company)}" onclick="deleteSettleContact(this.dataset.company)"
                    class="px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50 rounded">삭제</button>
            </td>
        </tr>`).join('');
}

let settleContactShown = [];       // 지금 연락처 표에 보이는 업체 (검색 반영)

function toggleSettleContactCheck(company, on) {
    if (on) settleContactChecked.add(company); else settleContactChecked.delete(company);
    renderSettleContacts();
}

// 머리줄 체크: 지금 보이는(검색된) 업체 중 연락처 있는 곳 전체 체크/해제
function toggleSettleContactAll(on) {
    settleContactShown.filter(c => settleContactPhones(c).length).forEach(c => on ? settleContactChecked.add(c.company) : settleContactChecked.delete(c.company));
    renderSettleContacts();
}

function settleUpdateNoticeButton() {
    const n = settleContacts.filter(c => settleContactPhones(c).length && settleContactChecked.has(c.company)).length;
    const btn = document.getElementById('settle-notice-btn');
    if (btn) btn.lastChild.textContent = ` 공지 문자 보내기 (${n}곳)`;
}

async function saveSettleContactPhone(input) {
    const company = input.dataset.company;
    const raw = input.value.trim();
    const phone = settlePhone(raw);
    if (raw && !phone) {
        alert('연락처 형식이 올바르지 않습니다. (예: 010-1234-5678)\n연락처를 모르면 칸을 비워두세요.');
        input.focus();
        return;
    }
    const { error } = await supabaseClient.from('settle_contacts')
        .upsert({ company, phone, updated_at: new Date().toISOString() });
    if (error) { alert('저장 실패: ' + dbErrorMessage(error)); return; }
    const c = settleContacts.find(x => x.company === company);
    if (c) c.phone = phone;
    renderSettleContacts();
    renderSettleTable();
}

// 추가 연락처: 여러 개는 쉼표로. 대표 연락처와 같은 번호·중복은 빼고 저장 (빈칸이면 지움)
async function saveSettleContactPhone2(input) {
    const company = input.dataset.company;
    const parts = input.value.split(/[,;/\n]+/).map(v => v.trim()).filter(Boolean);
    const bad = parts.filter(v => !settlePhone(v));
    if (bad.length) {
        alert(`추가 연락처 형식이 올바르지 않습니다: ${bad.join(', ')}\n\n여러 번호는 쉼표(,)로 구분해 주세요. (예: 010-1234-5678, 010-2222-3333)`);
        input.focus();
        return;
    }
    const c = settleContacts.find(x => x.company === company);
    const main = c ? c.phone : null;
    const list = [...new Set(parts.map(settlePhone))].filter(p => p !== main);
    const phone2 = list.length ? list.join(',') : null;
    const { error } = await supabaseClient.from('settle_contacts')
        .update({ phone2, updated_at: new Date().toISOString() }).eq('company', company);
    if (error) {
        alert('저장 실패: ' + dbErrorMessage(error) + '\n\n(Supabase에서 supabase/settle_contact_extra.sql 을 실행했는지 확인해주세요)');
        return;
    }
    if (c) c.phone2 = phone2;
    renderSettleContacts();
    renderSettleTable();
}

async function addSettleContact() {
    const company = (prompt('추가할 상호를 입력하세요 (정산청구서와 같은 표기)') || '').trim();
    if (!company) return;
    // 이미 있는 상호면 추가하지 않습니다. (띄어쓰기·대소문자만 다른 상호도 같은 상호로 봅니다)
    // 예전에는 같은 상호를 다시 추가하면서 연락처를 비우면 기존 연락처가 지워졌습니다.
    const dupMsg = name => `이미 등록된 상호입니다: [${name}]\n\n추가하지 않았습니다. 연락처를 바꾸려면 표에서 그 상호의 연락처 칸을 고친 뒤 Enter 를 눌러 주세요.`;
    const same = settleContacts.find(x => settleNorm(x.company) === settleNorm(company));
    if (same) { alert(dupMsg(same.company)); settleShowContact(same.company); return; }
    const raw = (prompt(`[${company}] 연락처 (모르면 비워두세요)`) || '').trim();
    const phone = settlePhone(raw);
    if (raw && !phone) { alert('연락처 형식이 올바르지 않습니다.'); return; }
    // upsert(덮어쓰기)가 아니라 insert(새로 넣기)라서, 혹시 화면에 없던 같은 상호가 DB 에 있어도 덮어쓰지 않습니다.
    const { error } = await supabaseClient.from('settle_contacts')
        .insert({ company, phone, updated_at: new Date().toISOString() });
    if (error && error.code === '23505') { alert(dupMsg(company)); fetchSettleContacts(); return; }
    if (error) { alert('저장 실패: ' + dbErrorMessage(error)); return; }
    fetchSettleContacts();
}

// 검색칸에 상호를 넣어 그 거래처만 보이게 합니다.
function settleShowContact(company) {
    const box = document.getElementById('settle-contact-search');
    if (!box) return;
    box.value = company;
    renderSettleContacts();
}

async function deleteSettleContact(company) {
    if (!confirm(`[${company}] 연락처를 삭제할까요?`)) return;
    const { error } = await supabaseClient.from('settle_contacts').delete().eq('company', company);
    if (error) { alert('삭제 실패: ' + dbErrorMessage(error)); return; }
    fetchSettleContacts();
}

// 첫 줄에 '상호'와 '연락처' 머리글이 있는 시트를 찾아 일괄 등록
function uploadSettleContacts(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (evt) => {
        try {
            const wb = XLSX.read(new Uint8Array(evt.target.result), { type: 'array' });
            let rows = null;
            let extraCol = false;   // '추가 연락처' 머리글이 있으면 그 칸도 저장
            for (const name of wb.SheetNames) {
                const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' });
                const head = (aoa[0] || []).map(v => settleNorm(v));
                const ci = head.findIndex(h => h === '상호' || h.startsWith('상호('));
                const pi = head.findIndex(h => !h.startsWith('추가') && (h.includes('연락처') || h.includes('핸드폰') || h.includes('휴대폰') || h.includes('전화')));
                const ai = head.findIndex(h => h.startsWith('추가') && (h.includes('연락처') || h.includes('번호')));
                if (ci >= 0 && pi >= 0) {
                    extraCol = ai >= 0;
                    rows = aoa.slice(1).map(r => ({ company: String(r[ci] || '').trim(), raw: String(r[pi] || '').trim(), raw2: ai >= 0 ? String(r[ai] || '').trim() : '' }))
                        .filter(r => r.company);
                    break;
                }
            }
            if (!rows) {
                alert('첫 줄에 "상호"와 "연락처" 머리글이 있는 시트를 찾지 못했습니다.');
                return;
            }
            const map = new Map();
            const extraBy = new Map();
            for (const r of rows) {   // 같은 상호가 여러 번이면 마지막 값
                map.set(r.company, settlePhone(r.raw));
                const ex = [...new Set(r.raw2.split(/[,;/\n]+/).map(settlePhone).filter(Boolean))].filter(p => p !== settlePhone(r.raw));
                if (ex.length) extraBy.set(r.company, ex.join(','));
            }
            // 파일에 연락처가 비어 있으면, 이미 등록된 연락처는 지우지 않고 그대로 둡니다.
            let kept = 0;
            const payload = [...map].map(([company, phone]) => {
                const old = settleContacts.find(x => x.company === company);
                if (!phone && old && old.phone) { phone = old.phone; kept++; }
                const row = { company, phone, updated_at: new Date().toISOString() };
                // 추가 연락처 칸이 있는 파일만: 파일에 적힌 추가 연락처로 저장 (비어 있으면 기존 것 그대로)
                // (한 번에 올리는 줄들이 같은 칸을 가져야 해서, 추가 연락처가 빈 줄은 기존 값을 그대로 넣음)
                if (extraCol) row.phone2 = extraBy.has(company) ? extraBy.get(company) : (old ? old.phone2 || null : null);
                return row;
            });
            const withPhone = payload.filter(p => p.phone).length;
            if (!confirm(`${payload.length}곳을 등록합니다. (연락처 있음 ${withPhone}곳 / 없음 ${payload.length - withPhone}곳)\n\n이미 등록된 상호는 이 파일의 연락처로 바뀝니다.${kept ? `\n(파일에 연락처가 비어 있는 ${kept}곳은 기존 연락처를 그대로 둡니다)` : ''} 계속할까요?`)) return;

            for (let i = 0; i < payload.length; i += 500) {
                const { error } = await supabaseClient.from('settle_contacts').upsert(payload.slice(i, i + 500));
                if (error) { alert('등록 실패: ' + dbErrorMessage(error)); return; }
            }
            alert(`${payload.length}곳 등록 완료`);
            fetchSettleContacts();
        } catch (err) {
            alert('엑셀을 읽지 못했습니다: ' + err.message);
        }
    };
    reader.readAsArrayBuffer(file);
}

// ---------------------------------------------------------------------
// 2. 정산청구서 엑셀 → 업체별 정산서
// ---------------------------------------------------------------------
// 정산서DB 시트의 열 순서 (1번째 열 = 0). 단가 열(8,12,17,19)은 거래처에게 보여주지 않으므로 읽지 않습니다.
function settleRowToData(r) {
    const v = i => (r[i] === '' || r[i] == null ? null : r[i]);
    const stores = [];
    for (let i = 29; i < r.length; i += 3) {
        if (v(i) == null && v(i + 1) == null && v(i + 2) == null) continue;
        stores.push({ name: v(i), info: v(i + 1), amount: v(i + 2) });
    }
    return {
        company: String(r[0]).trim(),
        phone: v(1),
        date: settleDateKey(r[3]),
        account: v(4),
        deliveryType: v(5),
        pickupStores: v(6),
        pickupCost: v(8),           // ① 총 픽업/반납 비용
        prepaid: v(9),              // ② 총 대납금액
        unsentStores: v(10),
        unsentCost: v(12),          // ③ 총 대납미송/기타방문 비용
        shippingFee: v(13),         // ④ 적용택배비
        trackingNo: v(14),
        fulfillCount: v(15),
        fulfillExtraCount: v(17),
        fulfillExtraShipping: v(19),
        fulfillCost: v(20),         // ⑤ 풀필 총 비용
        etcCost: v(21),             // ⑥ 기타비용청구
        etcNote: v(22),
        paid: v(23),                // 입금액
        serviceTotal: v(24),        // ⑦ 당일 서비스 비용 합계
        vat: v(25),                 // ⑧ 부가세합계
        carryOver: v(26),           // ⑨ 전일 청구금 / 이월잔여금
        total: v(27),               // 총 청구금액
        result: v(28),              // 청구 / 영수 / 이월
        stores,
    };
}

function uploadSettleWorkbook(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    const status = document.getElementById('settle-file-status');
    status.textContent = `"${file.name}" 읽는 중... (파일이 커서 몇 초 걸릴 수 있습니다)`;
    const reader = new FileReader();
    reader.onload = (evt) => {
        setTimeout(() => {
            try {
                const wb = XLSX.read(new Uint8Array(evt.target.result), { type: 'array', sheets: ['정산서DB'], dense: true });
                const ws = wb.Sheets['정산서DB'];
                if (!ws) throw new Error('"정산서DB" 시트가 없습니다. 정산청구서 파일이 맞는지 확인해주세요.');
                const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
                const head = aoa[0] || [];
                if (settleNorm(head[0]) !== settleNorm('상호(입금자명)') || !String(head[28] || '').includes('결과값')) {
                    throw new Error('정산서DB 시트의 머리글 순서가 예상과 다릅니다. (A열 상호, AC열 결과값)');
                }
                settleExcelRows = [];
                aoa.slice(1).forEach((r, idx) => {
                    if (!String(r[0] || '').trim()) return;
                    const data = settleRowToData(r);
                    if (!data.date) return;
                    data.seq = idx + 1;
                    settleExcelRows.push(data);
                });
                settleExcelFileName = file.name;

                const dates = [...new Set(settleExcelRows.map(r => r.date))].sort();
                const latest = dates[dates.length - 1];
                document.getElementById('settle-date').value = latest || '';
                status.textContent = `"${file.name}" · 정산서 ${settleExcelRows.length.toLocaleString()}건 · 마지막 정산일 ${latest || '-'}`;
                loadSavedSettlements();
            } catch (err) {
                settleExcelRows = null;
                status.textContent = '';
                alert('정산청구서를 읽지 못했습니다.\n\n' + err.message);
            }
        }, 30);
    };
    reader.readAsArrayBuffer(file);
}

async function loadSavedSettlements() {
    const date = document.getElementById('settle-date').value;
    if (date !== settleCheckedDate) { settleChecked.clear(); settleRoundChecked.clear(); settleRoundView = 'latest'; settleCheckedDate = date; }
    settleSaved = [];
    if (date && supabaseClient && currentRole === 'admin') {
        const { data, error } = await supabaseClient.from('settlements')
            .select('id, token, company, settle_date, seq, total, result, data, sent_at, send_status, send_error, updated_at')
            .eq('settle_date', date).order('seq');
        if (error) {
            alert('저장된 정산서를 불러오지 못했습니다.\n\n' + dbErrorMessage(error)
                + '\n\n(Supabase에서 supabase/settlement.sql 을 실행했는지 확인해주세요)');
        } else {
            settleSaved = data.map(settleApplyStale);
        }
        settleVersions = await settleFetchVersions(date);
        // 회차 기록이 있으면 더 정확하게: 가장 최근 '바뀐 회차'를 아직 안 보냈으면 미발송
        if (settleVersions.length) settleSaved = settleSaved.map(s => {
            const latest = settleVersions.filter(v => v.company === s.company && v.changed).sort((a, b) => b.round - a.round)[0];
            return latest && latest.round > 1 && s.sent_at && !latest.sent_at ? { ...s, sent_at: null, stale_sent_at: s.sent_at } : s;
        });
    }
    renderSettleTable();
}

// 화면에 보여줄 목록: 엑셀을 올렸으면 엑셀 기준(저장 여부 표시), 아니면 저장된 정산서
function settleCurrentList() {
    const date = document.getElementById('settle-date').value;
    const savedBy = new Map(settleSaved.map(s => [s.company, s]));
    if (settleExcelRows) {
        const rows = settleExcelRows.filter(r => r.date === date);
        if (rows.length) {
            return rows.map(r => {
                const saved = savedBy.get(r.company);
                return {
                    company: r.company, total: r.total, result: r.result, data: r,
                    token: saved ? saved.token : null,
                    changed: saved ? settleContentKey(saved.data) !== settleContentKey(r) : false,
                    sent_at: saved ? saved.sent_at : null,
                    send_status: saved ? saved.send_status : null,
                    send_error: saved ? saved.send_error : null,
                    stale_sent_at: saved ? saved.stale_sent_at : null,
                };
            });
        }
    }
    return settleSaved.map(s => ({
        company: s.company, total: s.total, result: s.result, data: s.data, token: s.token, changed: false,
        sent_at: s.sent_at, send_status: s.send_status, send_error: s.send_error, stale_sent_at: s.stale_sent_at,
    }));
}

function renderSettleTable() {
    const tbody = document.getElementById('settle-list');
    if (!tbody) return;
    settleFillRoundOptions();
    if (settleRoundView !== 'latest') { renderSettleRoundTable(tbody); return; }
    const list = settleCurrentList();
    const date = document.getElementById('settle-date').value;
    const unsaved = list.filter(r => !r.token || r.changed).length;
    const noPhone = list.filter(r => !settleContactPhone(r.company)).length;

    document.getElementById('settle-summary').innerHTML = list.length
        ? `<b>${escapeHtml(date)}</b> 정산 <b>${list.length}</b>곳 · 연락처 없음 <b class="${noPhone ? 'text-rose-600' : ''}">${noPhone}</b>곳`
          + (unsaved ? ` · <span class="text-amber-600 font-bold">저장 안 됨 ${unsaved}곳</span>` : ' · <span class="text-emerald-600 font-bold">모두 저장됨</span>')
        : (settleExcelRows ? '이 날짜의 정산서가 엑셀에 없습니다.' : '정산청구서 엑셀을 올리거나, 저장된 정산일을 고르세요.');
    document.getElementById('settle-save-btn').disabled = !settleExcelRows || !unsaved;
    document.getElementById('settle-test-btn').disabled = !list.some(r => r.token && !r.changed);

    if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-slate-400">표시할 정산서가 없습니다.</td></tr>`;
        document.getElementById('settle-filter-count').textContent = '';
        settleUpdateCheckUI(list);
        return;
    }
    settleFillResultOptions(list);
    const shown = settleFilteredList(list);
    document.getElementById('settle-filter-count').textContent = `조회 ${shown.length}곳 / 전체 ${list.length}곳`;
    if (!shown.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-slate-400">조회 조건에 맞는 정산서가 없습니다.</td></tr>`;
        settleUpdateCheckUI(list);
        return;
    }
    tbody.innerHTML = shown.map(r => {
        const i = r.__seq - 1;   // 순번은 조회와 상관없이 원래 순서
        const phone = settleContactPhone(r.company);
        const state = !r.token ? '<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-bold">저장 전</span>'
            : r.changed ? `<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-bold">변경됨·다시 저장</span> <button data-company="${escapeHtml(r.company)}" onclick="openSettleDiffMain(this.dataset.company)" class="ml-1 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 border border-indigo-200 hover:bg-indigo-50 rounded">비교</button>`
            : r.sent_at ? `<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold" title="${escapeHtml(new Date(r.sent_at).toLocaleString('ko-KR'))}">발송완료</span><div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(settleSentTime(r.sent_at))}</div>`
            : r.stale_sent_at ? `<span class="px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 font-bold" title="이전 정산서를 보낸 뒤 내용이 바뀌어 다시 저장됐습니다. 바뀐 정산서는 아직 안 보냈습니다.">수정됨·미발송</span><div class="text-[10px] text-slate-400 mt-0.5">이전 발송 ${escapeHtml(settleSentTime(r.stale_sent_at))}</div>`
            : r.send_status === '실패' ? `<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-bold" title="${escapeHtml(r.send_error || '')}">발송실패</span><div class="text-[10px] text-rose-500 mt-0.5">${escapeHtml(r.send_error || '')}</div>`
            : '<span class="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold">링크 생성됨</span>';
        const resultColor = r.result === '청구' ? 'text-rose-600' : 'text-emerald-600';
        const checkable = settleCheckable(r);
        return `
        <tr class="hover:bg-slate-50 ${settleChecked.has(r.company) ? 'bg-amber-50/60' : ''}">
            <td class="p-2.5"><input type="checkbox" data-company="${escapeHtml(r.company)}" ${checkable ? '' : 'disabled title="저장한 뒤 선택할 수 있습니다"'}
                ${settleChecked.has(r.company) ? 'checked' : ''} onchange="toggleSettleCheck(this.dataset.company, this.checked)" class="w-4 h-4 align-middle cursor-pointer disabled:cursor-not-allowed"></td>
            <td class="p-2.5 text-slate-400">${i + 1}</td>
            <td class="p-2.5 font-bold">${escapeHtml(r.company)}${settleRoundBadge(r.company)}</td>
            <td class="p-2.5 font-bold ${resultColor}">${escapeHtml(r.result || '')}</td>
            <td class="p-2.5 text-right font-bold">${settleWon(r.total)}</td>
            <td class="p-2.5">${settlePhoneCell(r.company)}</td>
            <td class="p-2.5">${state}</td>
            <td class="p-2.5 whitespace-nowrap">
                ${r.token ? `
                <a href="${escapeHtml(settleLink(r.token))}" target="_blank" class="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 rounded">보기</a>
                <button data-company="${escapeHtml(r.company)}" onclick="copySettleMessage(this.dataset.company)" class="px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 rounded">링크 복사</button>
                ${settleDeletable(r) ? `<button data-company="${escapeHtml(r.company)}" onclick="deleteSettlements([this.dataset.company])" class="px-2 py-1 text-[11px] font-bold text-rose-500 hover:bg-rose-50 rounded" title="아직 안 보낸 정산서라 삭제할 수 있습니다">삭제</button>` : ''}
                ${IS_PRODUCTION && !r.changed && phone && (r.sent_at || r.send_status === '실패') ? `<button data-company="${escapeHtml(r.company)}" onclick="resendSettlement(this.dataset.company)" class="px-2 py-1 text-[11px] font-bold text-amber-700 hover:bg-amber-50 rounded">다시 보내기</button>` : ''}`
                : `<button data-company="${escapeHtml(r.company)}" onclick="previewSettle(this.dataset.company)" class="px-2 py-1 text-[11px] font-bold text-slate-500 hover:bg-slate-100 rounded">미리보기</button>`}
            </td>
        </tr>`;
    }).join('');
    settleUpdateCheckUI(list);
}

async function saveSettlements() {
    const date = document.getElementById('settle-date').value;
    const list = settleCurrentList().filter(r => !r.token || r.changed);
    if (!list.length) return;

    // 같은 날 같은 상호가 정산서DB에 두 번 이상 있으면 저장하지 않음 (엑셀에서 고친 뒤 다시 올려야 함)
    const dupMsg = settleDuplicateMessage(date, settleCurrentList());
    if (dupMsg) { alert(dupMsg); return; }

    if (!confirm(`${date} 정산서 ${list.length}곳을 저장하고 링크를 만듭니다. 계속할까요?`)) return;

    const now = new Date().toISOString();
    const payload = list.map(r => ({
        token: r.token || settleRandomToken(),
        company: r.company,
        settle_date: date,
        seq: r.data.seq,
        total: Number.isFinite(Number(r.total)) ? Number(r.total) : null,
        result: r.result,
        data: r.data,
        updated_at: now,
    }));
    const btn = document.getElementById('settle-save-btn');
    btn.disabled = true;
    // 회차 기록이 아직 없는 날짜에 예전에 저장한 정산서가 있으면, 덮어쓰기 전에 그것을 1차로 남깁니다.
    await settleRecordBaseline(date);
    const { error } = await supabaseClient.from('settlements').upsert(payload, { onConflict: 'company,settle_date' });
    if (error) {
        alert(/cannot affect row a second time/i.test(error.message || '')
            ? (settleDuplicateMessage(date, list) || `저장하지 않았습니다.\n\n정산서DB에 ${date} 같은 상호가 두 번 이상 있습니다.\n엑셀에서 고친 뒤 다시 올려 주세요.`)
            : '저장 실패: ' + dbErrorMessage(error));
        btn.disabled = false;
        return;
    }
    const round = await settleRecordRound(date);
    await loadSavedSettlements();
    alert(`${payload.length}곳 저장 완료${round ? ` (${round}차)` : ''}. 이제 [보기]로 확인하고 [링크 복사]로 보낼 수 있습니다.`
        + (round > 1 ? `\n\n이전 회차와 내용이 같은 업체는 '중복값이라 미전송'으로 기록됩니다.` : ''));
}

// 연락처가 없거나 직접 보낼 때: 카톡에 바로 붙여넣을 안내문 + 링크 복사
async function copySettleMessage(company) {
    const r = settleCurrentList().find(x => x.company === company);
    if (!r || !r.token) return;
    const d = r.data || {};
    await settleCopyText(company, d.date || document.getElementById('settle-date').value, r.result, r.total, d.account, r.token);
}

// 기록 조회 표의 [링크 복사]: 그 날짜·업체의 정산서 링크(지금 저장된 최신 내용)를 다시 복사
async function copySettleHistoryLink(id) {
    const v = settleHistoryRows.find(x => x.id === id);
    if (!v) return;
    const { data, error } = await supabaseClient.from('settlements')
        .select('token, total, result, data').eq('company', v.company).eq('settle_date', v.settle_date).maybeSingle();
    if (error) { alert('정산서 링크를 불러오지 못했습니다.\n\n' + dbErrorMessage(error)); return; }
    if (!data || !data.token) { alert(`[${v.company}] ${v.settle_date} 정산서가 삭제되어 링크가 없습니다.`); return; }
    await settleCopyText(v.company, v.settle_date, data.result, data.total, (data.data || {}).account, data.token);
}

async function settleCopyText(company, date, result, total, account, token) {
    const lines = [
        `[밤낮딜리버리 정산 안내]`,
        `${company}님, ${settleShortDate(date)} 정산서를 안내드립니다.`,
        ``,
        `■ 정산결과: ${result || ''}`,
        `■ 청구금액: ${settleWon(total)}원`,
        account ? `■ 입금계좌: ${account}` : null,
        ``,
        ...(result === '청구' ? settlePayNoteLines(date) : []),
        `상세 정산서: ${settleLink(token)}`,
    ].filter(x => x !== null);
    try {
        await navigator.clipboard.writeText(lines.join('\n'));
        alert(`[${company}] 안내문과 링크를 복사했습니다. 카톡방에 붙여넣으세요.`);
    } catch (e) {
        prompt('아래 내용을 복사하세요 (Ctrl+C)', lines.join('\n'));
    }
}

// 저장 전 미리보기: 새 창에 정산서 화면을 그대로 띄움
function previewSettle(company) {
    const r = settleCurrentList().find(x => x.company === company);
    if (!r) return;
    try { localStorage.setItem('settlePreview', JSON.stringify({ company, settle_date: r.data.date, data: r.data })); } catch (e) { /* 무시 */ }
    window.open(`${SETTLE_PAGE_PATH}?preview=1`, '_blank');
}

// ---------------------------------------------------------------------
// 3. 알림톡 발송 (서버: worker/alimtalk.js, 솔라피)
// ---------------------------------------------------------------------
async function settleSendApi(payload, path = '/api/settle/send') {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session) throw new Error('로그인이 필요합니다. 다시 로그인해 주세요.');
    const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `발송 서버 오류 (HTTP ${res.status})`);
    return data;
}

function settleResultReport(data) {
    const failed = data.results.filter(r => r.status === 'failed');
    const skipped = data.results.filter(r => r.status === 'skipped');
    let msg = `발송 접수 ${data.summary.sent}곳`;
    if (failed.length) msg += `\n\n❌ 실패 ${failed.length}곳\n` + failed.map(r => `- ${r.company}: ${r.message}`).join('\n');
    if (skipped.length) msg += `\n\n⏭ 건너뜀 ${skipped.length}곳\n` + skipped.map(r => `- ${r.company}: ${r.message}`).join('\n');
    return msg;
}

async function sendSettlementsAlimtalk() {
    const date = document.getElementById('settle-date').value;
    const list = settleCurrentList();
    const plan = settleSendPlan(list);
    const targets = [...plan.fresh, ...plan.again];
    const filtered = settleFilteredList(list).length !== list.length;
    if (!targets.length) {
        alert(plan.selected ? '체크한 업체 중 보낼 수 있는 곳이 없습니다. (연락처 없음 / 저장 전)' : '보낼 정산서가 없습니다. (저장 전이거나, 이미 모두 발송했습니다)');
        return;
    }
    let msg = plan.selected
        ? `${date} 정산서를 체크한 ${targets.length}곳에만 알림톡으로 보냅니다.\n(${targets.slice(0, 5).map(r => r.company).join(', ')}${targets.length > 5 ? ` 외 ${targets.length - 5}곳` : ''})`
        : filtered ? `${date} 정산서를 지금 조회된 업체 중 ${targets.length}곳에 알림톡으로 보냅니다.`
        : `${date} 정산서를 ${targets.length}곳 전체에 알림톡으로 보냅니다.`;
    if (plan.again.length) msg += `\n· 이미 보낸 ${plan.again.length}곳(${plan.again.map(r => r.company).join(', ')})도 다시 보냅니다`;
    if (plan.noPhone.length) msg += `\n· 연락처 없는 ${plan.noPhone.length}곳은 건너뜁니다 ([링크 복사]로 따로 보내주세요)`;
    if (plan.unsaved) msg += `\n· 저장 안 된 ${plan.unsaved}곳은 보내지 않습니다`;
    if (!confirm(msg + '\n\n보낼까요?')) return;

    const btn = document.getElementById('settle-send-btn');
    btn.disabled = true;
    try {
        const data = await settleSendInChunks(targets.map(r => r.company), { date, resend: plan.again.length > 0 || targets.some(r => r.stale_sent_at) },
            (done, total) => { btn.lastChild.textContent = ` 보내는 중 ${done}/${total}`; });
        alert(settleResultReport(data));
        settleChecked.clear();
    } finally {
        await loadSavedSettlements();
    }
}

// 여러 곳을 한 번에 보내면 Cloudflare 무료 요금제의 '요청 1번당 외부 연결 50회' 제한에 걸려 중간에 끊기므로,
// 10곳씩 나눠 보냅니다. 한 묶음이 통째로 실패하면 그 묶음 업체들을 이름과 함께 실패로 표시합니다.
const SETTLE_SEND_CHUNK = 10;
async function settleSendInChunks(companies, base, onProgress, path = '/api/settle/send') {
    const results = [];
    for (let i = 0; i < companies.length; i += SETTLE_SEND_CHUNK) {
        const chunk = companies.slice(i, i + SETTLE_SEND_CHUNK);
        if (onProgress) onProgress(i, companies.length);
        try {
            const data = await settleSendApi({ ...base, companies: chunk }, path);
            results.push(...data.results);
        } catch (err) {
            chunk.forEach(company => results.push({ company, status: 'failed', message: err.message }));
        }
    }
    return {
        results,
        summary: {
            sent: results.filter(r => r.status === 'sent').length,
            failed: results.filter(r => r.status === 'failed').length,
            skipped: results.filter(r => r.status === 'skipped').length,
        },
    };
}

async function resendSettlement(company) {
    const date = document.getElementById('settle-date').value;
    if (!confirm(`[${company}]에게 ${date} 정산서를 다시 보낼까요?`)) return;
    try {
        const data = await settleSendApi({ date, companies: [company], resend: true });
        alert(settleResultReport(data));
    } catch (err) {
        alert('발송하지 못했습니다.\n\n' + err.message);
    }
    await loadSavedSettlements();
}

// 시험 발송: 첫 번째 저장된 정산서 1건을 내 휴대폰으로만 보냄 (거래처에게는 안 감, 발송 기록도 안 남음)
async function sendSettlementTest() {
    const date = document.getElementById('settle-date').value;
    const list = settleCurrentList();
    const first = list.find(r => settleChecked.has(r.company) && r.token && !r.changed) || list.find(r => r.token && !r.changed);
    if (!first) { alert('먼저 [정산서 저장]을 해 주세요.'); return; }
    const raw = prompt(`시험으로 받을 휴대폰 번호를 입력하세요.\n([${first.company}] 정산서 내용으로 1건만 갑니다. 거래처에게는 가지 않습니다)`, '');
    if (raw === null) return;
    const phone = settlePhone(raw);
    if (!phone) { alert('휴대폰 번호 형식이 올바르지 않습니다.'); return; }
    try {
        const data = await settleSendApi({ date, companies: [first.company], testPhone: phone });
        const r = data.results[0];
        alert(r.status === 'sent' ? `시험 발송 접수 완료 (${r.to})\n잠시 후 카톡을 확인해 주세요.` : `시험 발송 실패\n\n${r.message}`);
    } catch (err) {
        alert('시험 발송하지 못했습니다.\n\n' + err.message);
    }
}

// ---------------------------------------------------------------------
// 4. 체크박스: 체크한 업체만 발송 (아무것도 체크 안 하면 전체 발송)
// ---------------------------------------------------------------------
function settleCheckable(r) { return !!(r.token && !r.changed); }

// 이번에 보낼 대상: 체크가 있으면 체크한 곳(이미 보낸 곳은 다시 보냄), 없으면 아직 안 보낸 전체
// (체크가 없으면 지금 [조회]로 보이는 업체만 대상)
function settleSendPlan(list) {
    const selected = list.some(r => settleChecked.has(r.company));
    const pool = selected ? list.filter(r => settleChecked.has(r.company)) : settleFilteredList(list);
    const ready = pool.filter(r => settleCheckable(r) && settleContactPhone(r.company));
    return {
        selected,
        fresh: ready.filter(r => !r.sent_at),
        again: selected ? ready.filter(r => r.sent_at) : [],
        noPhone: pool.filter(r => settleCheckable(r) && !settleContactPhone(r.company) && (selected || !r.sent_at)),
        unsaved: pool.filter(r => !settleCheckable(r)).length,
    };
}

function toggleSettleCheck(company, checked) {
    if (checked) settleChecked.add(company); else settleChecked.delete(company);
    renderSettleTable();
}

function toggleSettleCheckAll(checked) {
    if (settleRoundView !== 'latest') {
        settleRoundChecked.clear();
        if (checked) settleRoundRows().filter(v => !v.sent_at).forEach(v => settleRoundChecked.add(v.id));
        renderSettleTable();
        return;
    }
    settleChecked.clear();
    if (checked) settleFilteredList(settleCurrentList()).filter(settleCheckable).forEach(r => settleChecked.add(r.company));
    renderSettleTable();
}

// 빠른 체크: 지금 조회된 업체 중 발송완료(sent) / 미발송(unsent)만 체크
function checkSettleByState(which) {
    const rows = settleFilteredList(settleCurrentList()).filter(settleCheckable)
        .filter(r => (which === 'sent' ? !!r.sent_at : !r.sent_at));
    settleChecked.clear();
    rows.forEach(r => settleChecked.add(r.company));
    renderSettleTable();
    if (!rows.length) alert(which === 'sent' ? '조회된 업체 중 발송완료된 곳이 없습니다.' : '조회된 업체 중 미발송인 곳이 없습니다. (저장 전인 곳은 먼저 [정산서 저장]을 해주세요)');
}

// ---------------------------------------------------------------------
// 5. 조회: 상태 / 결과 / 연락처 / 상호 검색 / 정렬
// ---------------------------------------------------------------------
function settleStateKey(r) {
    if (!r.token || r.changed) return 'unsaved';
    if (r.sent_at) return 'sent';
    if (r.send_status === '실패') return 'failed';
    return 'ready';
}

function settleFilteredList(list) {
    const { status, result, phone, keyword, sort } = settleQuery;
    const kw = (keyword || '').trim().toLowerCase();
    const digits = kw.replace(/\D/g, '');
    const rows = list.map((r, i) => ({ ...r, __seq: i + 1 })).filter(r => {
        const st = settleStateKey(r);
        if (status === 'unsent' ? st === 'sent' : (status !== 'all' && st !== status)) return false;
        if (result !== 'all' && (r.result || '') !== result) return false;
        const p = settleContactPhone(r.company);
        if (phone === 'yes' && !p) return false;
        if (phone === 'no' && p) return false;
        if (kw) {
            const hit = String(r.company || '').toLowerCase().includes(kw)
                || (digits.length >= 3 && String(p || '').replace(/\D/g, '').includes(digits));
            if (!hit) return false;
        }
        return true;
    });
    if (sort === 'company') rows.sort((a, b) => String(a.company).localeCompare(String(b.company), 'ko'));
    else if (sort === 'total_desc') rows.sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0));
    else if (sort === 'total_asc') rows.sort((a, b) => (Number(a.total) || 0) - (Number(b.total) || 0));
    return rows;
}

// 결과(청구 등) 선택지는 지금 정산일의 값으로 채웁니다.
function settleFillResultOptions(list) {
    const sel = document.getElementById('settle-f-result');
    if (!sel) return;
    const values = [...new Set(list.map(r => r.result || '').filter(Boolean))].sort();
    const current = sel.value;
    sel.innerHTML = '<option value="all">결과 전체</option>' + values.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
    sel.value = values.includes(current) ? current : 'all';
}

function runSettleSearch() {
    settleQuery = {
        status: document.getElementById('settle-f-status').value,
        result: document.getElementById('settle-f-result').value,
        phone: document.getElementById('settle-f-phone').value,
        keyword: document.getElementById('settle-f-keyword').value,
        sort: document.getElementById('settle-f-sort').value,
    };
    renderSettleTable();
}

function resetSettleSearch() {
    document.getElementById('settle-f-status').value = 'all';
    document.getElementById('settle-f-result').value = 'all';
    document.getElementById('settle-f-phone').value = 'all';
    document.getElementById('settle-f-keyword').value = '';
    document.getElementById('settle-f-sort').value = 'seq';
    settleQuery = { ...SETTLE_QUERY_DEFAULT };
    renderSettleTable();
}

function settleUpdateCheckUI(list) {
    const checkable = list.filter(settleCheckable);
    for (const c of [...settleChecked]) if (!checkable.some(r => r.company === c)) settleChecked.delete(c);
    const all = document.getElementById('settle-check-all');
    if (all) {
        const shownCheckable = settleFilteredList(list).filter(settleCheckable);
        const shownChecked = shownCheckable.filter(r => settleChecked.has(r.company)).length;
        all.checked = shownCheckable.length > 0 && shownChecked === shownCheckable.length;
        all.indeterminate = shownChecked > 0 && shownChecked < shownCheckable.length;
        all.disabled = !shownCheckable.length;
    }
    const plan = settleSendPlan(list);
    const count = plan.fresh.length + plan.again.length;
    const btn = document.getElementById('settle-send-btn');
    btn.disabled = !IS_PRODUCTION || !count;
    const filtered = settleFilteredList(list).length !== list.length;
    btn.lastChild.textContent = plan.selected ? ` 선택 ${count}곳 발송` : ` 알림톡 발송 (${filtered ? '조회된' : '전체'} ${count}곳)`;
    btn.title = !IS_PRODUCTION ? '테스트 사이트에서는 실제 거래처에게 보낼 수 없습니다 (시험 발송만 가능)'
        : count ? (plan.selected ? '체크한 업체에만 보냅니다' : '아직 안 보낸 업체 전체에 보냅니다. 일부만 보내려면 왼쪽 칸을 체크하세요')
        : '보낼 정산서가 없습니다';
}

// 같은 정산일에 같은 상호가 두 번 이상 있으면 안내 문구, 없으면 ''
function settleDuplicateMessage(date, list) {
    const groups = new Map();
    for (const r of list) {
        const key = settleNorm(r.company);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(r);
    }
    const dups = [...groups.values()].filter(g => g.length > 1);
    if (!dups.length) return '';
    const lines = dups.map(g => `· ${g[0].company} (${g.length}번: ${g.map(r => settleWon(r.total) + '원').join(' / ')})`);
    return `저장하지 않았습니다.\n\n정산서DB에 ${date} 같은 상호가 두 번 이상 기록되어 있습니다.\n${lines.join('\n')}\n\n엑셀 정산서DB 시트에서 중복된 줄을 고친 뒤 다시 올려 주세요.\n(아무것도 저장되지 않았습니다)`;
}

// ---------------------------------------------------------------------
// 5. 문자 보내기: 체크한 업체에 직접 쓴 문자 (정정·긴급 안내용, 서버: /api/settle/message)
// ---------------------------------------------------------------------
function settleMessageTargets() {
    if (settleMsgMode === 'unpaid') return settleUnpaidRows.filter(r => (settleUnpaidOne ? r.company === settleUnpaidOne : settleUnpaidChecked.has(r.company)) && settleContactPhone(r.company)).map(r => ({ company: r.company, date: r.lastDate }));
    if (settleMsgMode === 'notice') return settleContacts.filter(c => settleContactPhones(c).length && settleContactChecked.has(c.company)).map(c => ({ company: c.company }));
    return settleCurrentList().filter(r => settleChecked.has(r.company));
}

// mode: 'settle' = 정산서 표에서 체크한 업체, 'notice' = 연락처 표에서 체크한 업체에 일반 공지 (정산서 링크 없음),
//       'unpaid' = 미납 업체 표에서 체크한 업체 (링크는 그 업체 마지막 정산서)
function openSettleMessage(mode = 'settle', one = null) {
    const prevMode = settleMsgMode;
    settleMsgMode = mode;
    settleUnpaidOne = mode === 'unpaid' ? one : null; // 미납 표 줄마다 [독촉 문자]: 그 업체 1곳만
    const targets = settleMessageTargets();
    if (!targets.length) {
        alert(mode === 'notice' ? '공지 보낼 거래처를 [정산 거래처 연락처] 표 왼쪽 칸에서 먼저 체크해 주세요.'
            : mode === 'unpaid' ? '문자 보낼 미납 업체를 [미납 업체 조회] 표 왼쪽 칸에서 먼저 체크해 주세요. (연락처 있는 곳만 보낼 수 있습니다)'
            : '문자 보낼 업체를 표 왼쪽 칸에서 먼저 체크해 주세요.');
        return;
    }
    const linkBox = document.getElementById('settle-msg-link');
    if (mode === 'notice') linkBox.checked = false;
    document.getElementById('settle-msg-link-row').classList.toggle('hidden', mode === 'notice');
    document.getElementById('settle-msg-title').textContent = mode === 'notice' ? '공지 문자 보내기' : mode === 'unpaid' ? '미납 안내 문자' : '문자 보내기';
    const box = document.getElementById('settle-msg-text');
    if (mode === 'unpaid' && (prevMode !== 'unpaid' || !box.value.trim() || box.value.trim() === '[밤낮딜리버리] {상호}님,')) {
        box.value = SETTLE_UNPAID_TEXT;
        linkBox.checked = true;
    }
    if (!box.value.trim()) box.value = '[밤낮딜리버리] {상호}님, ';
    document.getElementById('settle-msg-count').textContent = targets.length;
    document.getElementById('settle-msg-targets').textContent = targets
        .map(r => r.company + (settleContactPhone(r.company) ? '' : ' (연락처 없음)')).join(', ');
    const send = document.getElementById('settle-msg-send');
    send.disabled = !IS_PRODUCTION;
    send.title = IS_PRODUCTION ? '' : '테스트 사이트에서는 거래처에게 보낼 수 없습니다 (내 번호로 시험만 가능)';
    const modal = document.getElementById('settle-msg-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    updateSettleMessageInfo();
    box.focus();
}

function closeSettleMessage() {
    settleUnpaidOne = null;
    const modal = document.getElementById('settle-msg-modal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

// 문자 길이: 한글 2바이트 기준 90바이트까지 단문(SMS), 넘으면 장문(LMS)
function settleMessageBytes(text) {
    let n = 0;
    for (const ch of text) n += ch.charCodeAt(0) > 0x7f ? 2 : 1;
    return n;
}

function updateSettleMessageInfo() {
    const first = settleMessageTargets()[0];
    let sample = document.getElementById('settle-msg-text').value.replace(/\{상호\}/g, first ? first.company : '');
    if (document.getElementById('settle-msg-link').checked) sample += `\n\n정산서 보기: ${location.origin}${SETTLE_PAGE_PATH}?t=` + 'x'.repeat(32);
    const bytes = settleMessageBytes(sample);
    document.getElementById('settle-msg-bytes').textContent = `${bytes}바이트 · ${bytes <= 90 ? '단문(SMS)' : '장문(LMS)'}`;
}

async function sendSettleMessage(isTest) {
    const notice = settleMsgMode === 'notice';
    const one = settleUnpaidOne;
    const date = (!notice && document.getElementById('settle-date').value) || settleDateOffset(0);
    const targets = settleMessageTargets();
    const text = document.getElementById('settle-msg-text').value.trim();
    const includeLink = !notice && document.getElementById('settle-msg-link').checked;
    if (!targets.length) { alert('문자 보낼 업체를 체크해 주세요.'); return; }
    if (!text || text === '[밤낮딜리버리] {상호}님,') { alert('보낼 내용을 입력해 주세요.'); return; }

    const payload = { date, companies: targets.map(r => r.company), text, includeLink };
    // 미납 안내: 업체마다 마지막 정산일이 달라서, 링크를 그 업체 마지막 정산서로 붙이도록 날짜를 같이 보냄
    if (settleMsgMode === 'unpaid') payload.companyDates = Object.fromEntries(targets.map(r => [r.company, r.date]));
    if (isTest) {
        const raw = prompt(`시험으로 받을 휴대폰 번호를 입력하세요.\n([${targets[0].company}] 기준 내용으로 1건만 갑니다. 거래처에게는 가지 않습니다)`, '');
        if (raw === null) return;
        const phone = settlePhone(raw);
        if (!phone) { alert('휴대폰 번호 형식이 올바르지 않습니다.'); return; }
        payload.testPhone = phone;
    } else {
        const noPhone = targets.filter(r => !settleContactPhone(r.company)).length;
        let msg = `${one ? '' : '체크한 '}${targets.length}곳에 문자를 보냅니다.\n(${targets.slice(0, 5).map(r => r.company).join(', ')}${targets.length > 5 ? ` 외 ${targets.length - 5}곳` : ''})`;
        if (noPhone) msg += `\n· 연락처 없는 ${noPhone}곳은 건너뜁니다`;
        if (!confirm(msg + '\n\n보낼까요?')) return;
    }
    try {
        if (isTest) {
            const data = await settleSendApi(payload, '/api/settle/message');
            const r = data.results[0];
            alert(r.status === 'sent' ? `시험 문자 접수 완료 (${r.to})\n잠시 후 휴대폰을 확인해 주세요.` : `시험 문자 실패\n\n${r.message}`);
            return;
        }
        const send = document.getElementById('settle-msg-send');
        send.disabled = true;
        const { companies, ...base } = payload;
        const data = await settleSendInChunks(companies, base, (done, total) => { send.textContent = `보내는 중 ${done}/${total}`; }, '/api/settle/message');
        send.textContent = '보내기';
        send.disabled = false;
        alert(settleResultReport(data).replace('발송 접수', '문자 접수'));
        closeSettleMessage();
        if (settleMsgMode === 'unpaid') { if (!one) settleUnpaidChecked.clear(); renderSettleUnpaid(); }
        else if (notice) { settleContactChecked.clear(); renderSettleContacts(); }
        else { settleChecked.clear(); renderSettleTable(); }
    } catch (err) {
        alert('문자를 보내지 못했습니다.\n\n' + err.message);
    }
}

// 발송완료 아래에 보낸 시각 (예: 10/26 15:32) — 다시 보낸 업체를 시각으로 구분할 수 있게
function settleSentTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const p = n => String(n).padStart(2, '0');
    return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 보낸 뒤에 정산서 내용이 바뀌어 다시 저장됐으면(저장 시각이 발송 시각보다 2분 넘게 늦으면) '아직 안 보냄'으로 봅니다.
// 바뀐 정산서는 거래처가 받지 못했으므로 발송완료로 보이면 안 되고, 다음 [알림톡 발송]에 다시 포함돼야 합니다.
// (컴퓨터와 서버 시계 차이를 감안해 2분 여유)  ※ 같은 규칙이 worker/alimtalk.js 에도 있습니다.
const SETTLE_STALE_MARGIN_MS = 2 * 60 * 1000;
function settleApplyStale(s) {
    const sent = s.sent_at ? new Date(s.sent_at).getTime() : NaN;
    const updated = s.updated_at ? new Date(s.updated_at).getTime() : NaN;
    if (sent && updated && updated - sent > SETTLE_STALE_MARGIN_MS) {
        return { ...s, sent_at: null, stale_sent_at: s.sent_at };
    }
    return { ...s, stale_sent_at: null };
}

// ---------------------------------------------------------------------
// 6. 회차(1차·2차·3차) 기록: supabase/settlement_versions.sql
// ---------------------------------------------------------------------
const SETTLE_DIFF_FIELDS = [
    ['total', '총 청구금액', true], ['result', '결과'], ['serviceTotal', '서비스 비용', true], ['vat', '부가세', true],
    ['carryOver', '전일 청구금/이월', true], ['paid', '입금액', true], ['prepaid', '대납금액', true],
    ['pickupStores', '픽업/반납 매장 수'], ['pickupCost', '픽업/반납 비용', true], ['unsentStores', '대납미송/기타방문 매장 수'],
    ['unsentCost', '대납미송/기타방문 비용', true], ['shippingFee', '택배비', true], ['trackingNo', '송장번호'],
    ['fulfillCount', '풀필 건수'], ['fulfillExtraCount', '풀필 추가 개수'], ['fulfillExtraShipping', '풀필 추가 택배요금', true],
    ['fulfillCost', '풀필 비용', true], ['etcCost', '기타비용', true], ['etcNote', '기타청구 내용'],
    ['deliveryType', '택배유형'], ['account', '입금계좌'],
];

function settleVersionsMissing(error) {
    return error && (['PGRST205', '42P01'].includes(error.code) || /settlement_versions/i.test(error.message || ''));
}

async function settleFetchVersions(date) {
    if (!settleVersionsReady) return [];
    const { data, error } = await supabaseClient.from('settlement_versions')
        .select('id, settlement_id, company, settle_date, round, data, total, result, changed, sent_at, send_status, send_error, saved_at')
        .eq('settle_date', date).order('round');
    if (error) {
        if (settleVersionsMissing(error)) settleVersionsReady = false;
        else console.warn('회차 기록 불러오기 실패:', error);
        return [];
    }
    return data;
}

// 바뀐 항목 목록 (예: 총 청구금액 7,260 → 8,000)
function settleDiffText(prev, cur, max = 3) {
    if (!prev || !cur) return '';
    const out = [];
    for (const [key, label, money] of SETTLE_DIFF_FIELDS) {
        const a = prev[key] ?? null, b = cur[key] ?? null;
        if (settleStableJson(a) === settleStableJson(b)) continue;
        const fmt = v => v == null || v === '' ? '없음' : money ? settleWon(v) : String(v);
        out.push(`${label} ${fmt(a)} → ${fmt(b)}`);
    }
    out.push(...settleStoresDiff(prev.stores || [], cur.stores || []));
    if (out.length > max) return out.slice(0, max).join(', ') + ` 외 ${out.length - max}개`;
    return out.join(', ');
}

// 메인 표: 상호 아래 "2차 · 1차와 다름" 표시
function settleRoundBadge(company) {
    if (!settleVersions.length) return '';
    const maxRound = Math.max(...settleVersions.map(v => v.round));
    if (maxRound < 2) return '';
    const mine = settleVersions.filter(v => v.company === company);
    const cur = mine.find(v => v.round === maxRound);
    if (!cur) return '';
    const prev = mine.filter(v => v.round < maxRound).sort((a, b) => b.round - a.round)[0];
    if (!cur.changed) return '';  // 바뀌지 않은 업체는 표시하지 않음 (차수를 골라 보면 '동일'로 나옴)
    if (!prev) return `<div class="text-[10px] font-bold text-orange-600 mt-0.5">${maxRound}차 · 새로 추가</div>`;
    const diff = settleDiffText(prev.data, cur.data, 2);
    return `<div class="text-[10px] font-bold text-orange-600 mt-0.5" title="${escapeHtml(settleDiffText(prev.data, cur.data, 99))}">${maxRound}차 · ${prev.round}차와 다름${diff ? `<span class="font-normal text-slate-500"> (${escapeHtml(diff)})</span>` : ''} <button data-company="${escapeHtml(company)}" onclick="openSettleDiffMain(this.dataset.company)" class="ml-1 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 border border-indigo-200 hover:bg-indigo-50 rounded">비교</button></div>`;
}

// 회차 기록이 없는 날짜에 예전에 저장된 정산서가 있으면 1차로 남김 (기능이 생기기 전 저장분)
async function settleRecordBaseline(date) {
    if (!settleVersionsReady || !settleSaved.length) return;
    const existing = await settleFetchVersions(date);
    if (!settleVersionsReady || existing.length) return;
    const rows = settleSaved.map(s => ({
        settlement_id: s.id, company: s.company, settle_date: date, round: 1, data: s.data,
        total: s.total, result: s.result, changed: true,
        // 보낸 뒤 내용이 바뀐(stale) 정산서는 지금 내용이 발송된 게 아니므로 미발송으로 기록
        sent_at: s.sent_at || null, send_status: s.sent_at ? (s.send_status || null) : null, send_error: s.send_error || null,
        saved_at: s.updated_at || new Date().toISOString(),
    }));
    const { error } = await supabaseClient.from('settlement_versions').insert(rows);
    if (error) console.warn('1차 기록 저장 실패:', error);
}

// [정산서 저장] 후: 이번 회차 기록. 바뀐 업체는 changed, 같으면 '중복값이라 미전송'. 회차 번호를 돌려줌 (기록 못 하면 0)
async function settleRecordRound(date) {
    if (!settleVersionsReady) return 0;
    const [{ data: saved, error: e1 }, versions] = await Promise.all([
        supabaseClient.from('settlements').select('id, company').eq('settle_date', date),
        settleFetchVersions(date),
    ]);
    if (e1 || !settleVersionsReady) return 0;
    const idBy = new Map((saved || []).map(s => [s.company, s.id]));
    const latestBy = new Map();
    for (const v of versions) {
        const cur = latestBy.get(v.company);
        if (!cur || v.round > cur.round) latestBy.set(v.company, v);
    }
    const round = versions.length ? Math.max(...versions.map(v => v.round)) + 1 : 1;
    const now = new Date().toISOString();
    const rows = settleCurrentList().filter(r => idBy.has(r.company)).map(r => {
        const prev = latestBy.get(r.company);
        const changed = !prev || settleContentKey(prev.data) !== settleContentKey(r.data);
        return {
            settlement_id: idBy.get(r.company), company: r.company, settle_date: date, round,
            data: r.data, total: Number.isFinite(Number(r.total)) ? Number(r.total) : null, result: r.result,
            changed, send_status: changed ? null : '중복값이라 미전송', saved_at: now,
        };
    });
    if (!rows.length) return 0;
    const { error } = await supabaseClient.from('settlement_versions').insert(rows);
    if (error) {
        if (settleVersionsMissing(error)) settleVersionsReady = false;
        console.warn('회차 기록 저장 실패:', error);
        return 0;
    }
    return round;
}

// ---- 기간 조회 (회차별 기록)
function settleDateOffset(days) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return settleDateKey(d);
}

function setSettleHistoryPreset(days) {
    document.getElementById('settle-hist-from').value = settleDateOffset(days);
    document.getElementById('settle-hist-to').value = settleDateOffset(0);
    loadSettleHistory();
}

let settleHistoryRows = [];

function settleHistoryState(v, all) {
    if (!v.changed) return { key: 'dup', html: '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-bold">중복값이라 미전송</span>' };
    if (v.send_status === '실패') return { key: 'failed', html: `<span class="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 font-bold">발송실패</span><div class="text-[10px] text-rose-500 mt-0.5">${escapeHtml(v.send_error || '')}</div>` };
    if (v.sent_at) return { key: 'sent', html: `<span class="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold">발송완료</span><div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(settleSentTime(v.sent_at))}</div>` };
    const replaced = all.some(o => o.settle_date === v.settle_date && o.company === v.company && o.round > v.round && o.changed);
    return { key: 'unsent', html: `<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 font-bold">미발송</span>${replaced ? '<div class="text-[10px] text-slate-400 mt-0.5">다음 회차로 대체됨</div>' : ''}` };
}

async function loadSettleHistory() {
    const fromEl = document.getElementById('settle-hist-from');
    const toEl = document.getElementById('settle-hist-to');
    if (!fromEl.value || !toEl.value) { fromEl.value = settleDateOffset(7); toEl.value = settleDateOffset(0); }
    const from = fromEl.value <= toEl.value ? fromEl.value : toEl.value;
    const to = fromEl.value <= toEl.value ? toEl.value : fromEl.value;
    const tbody = document.getElementById('settle-history-list');
    tbody.innerHTML = '<tr><td colspan="8" class="p-6 text-center text-slate-400">불러오는 중...</td></tr>';
    const { data, error } = await fetchAllRows(() => supabaseClient.from('settlement_versions')
        .select('id, company, settle_date, round, data, total, result, changed, sent_at, send_status, send_error, saved_at')
        .gte('settle_date', from).lte('settle_date', to)
        .order('settle_date', { ascending: false }).order('round', { ascending: false }).order('company'));
    if (error) {
        tbody.innerHTML = `<tr><td colspan="8" class="p-6 text-center text-rose-500">${settleVersionsMissing(error)
            ? '회차 기록 기능을 쓰려면 Supabase SQL Editor에서 supabase/settlement_versions.sql 을 한 번 실행해 주세요.'
            : escapeHtml('불러오지 못했습니다: ' + dbErrorMessage(error))}</td></tr>`;
        return;
    }
    settleHistoryRows = data;
    renderSettleHistory();
}

function renderSettleHistory() {
    const keyword = settleNorm(document.getElementById('settle-hist-keyword').value);
    const stateFilter = document.getElementById('settle-hist-state').value;
    const onlyChanged = document.getElementById('settle-hist-changed').checked;
    const roundFilter = Number(document.getElementById('settle-hist-round').value) || 0;
    const all = settleHistoryRows;
    const roundSel = document.getElementById('settle-hist-round');
    const maxR = all.length ? Math.max(...all.map(v => v.round)) : 0;
    if (roundSel.options.length !== maxR + 1) {
        roundSel.innerHTML = '<option value="">차수 전체</option>' + Array.from({ length: maxR }, (_, i) => `<option value="${i + 1}">${i + 1}차</option>`).join('');
        roundSel.value = roundFilter && roundFilter <= maxR ? String(roundFilter) : '';
    }
    const list = all.filter(v => (!keyword || settleNorm(v.company).includes(keyword))
        && (!roundFilter || v.round === roundFilter)
        && (!onlyChanged || (v.changed && v.round > 1))
        && (!stateFilter || settleHistoryState(v, all).key === stateFilter));
    document.getElementById('settle-hist-count').textContent = `${list.length}건`;
    const tbody = document.getElementById('settle-history-list');
    if (!list.length) { tbody.innerHTML = '<tr><td colspan="8" class="p-6 text-center text-slate-400">조회된 기록이 없습니다.</td></tr>'; return; }
    tbody.innerHTML = list.map(v => {
        const prev = all.filter(o => o.settle_date === v.settle_date && o.company === v.company && o.round < v.round)
            .sort((a, b) => b.round - a.round)[0];
        const change = !prev ? '<span class="text-slate-400">최초</span>'
            : v.changed ? `<b class="text-orange-600">${prev.round}차와 다름</b> <button data-id="${v.id}" onclick="openSettleDiffHistory(Number(this.dataset.id))" class="ml-1 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 border border-indigo-200 hover:bg-indigo-50 rounded">비교</button><div class="text-[10px] text-slate-500">${escapeHtml(settleDiffText(prev.data, v.data, 4))}</div>`
            : `<span class="text-slate-400">${prev.round}차와 동일</span>`;
        const resultColor = v.result === '청구' ? 'text-rose-600' : 'text-emerald-600';
        return `<tr class="hover:bg-slate-50 ${v.changed ? '' : 'text-slate-400'}">
            <td class="p-2.5 whitespace-nowrap">${escapeHtml(v.settle_date)}</td>
            <td class="p-2.5 font-bold whitespace-nowrap">${v.round}차</td>
            <td class="p-2.5 font-bold">${escapeHtml(v.company)}</td>
            <td class="p-2.5 font-bold ${resultColor}">${escapeHtml(v.result || '')}</td>
            <td class="p-2.5 text-right font-bold">${settleWon(v.total)}</td>
            <td class="p-2.5">${change}</td>
            <td class="p-2.5 whitespace-nowrap">${settleHistoryState(v, all).html}</td>
            <td class="p-2.5 whitespace-nowrap"><button data-id="${v.id}" onclick="previewSettleVersion(Number(this.dataset.id))" class="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 rounded">보기</button><button data-id="${v.id}" onclick="copySettleHistoryLink(Number(this.dataset.id))" class="px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 rounded" title="이 날짜 정산서 링크(지금 저장된 최신 내용)를 안내문과 함께 복사합니다">링크 복사</button>${v.sent_at ? '' : `<button data-id="${v.id}" onclick="deleteSettleVersions([Number(this.dataset.id)])" class="px-2 py-1 text-[11px] font-bold text-rose-500 hover:bg-rose-50 rounded" title="아직 안 보낸 기록이라 삭제할 수 있습니다">삭제</button>`}</td>
        </tr>`;
    }).join('');
}

// 회차 기록의 정산서 화면 (그 회차 내용 그대로)
function previewSettleVersion(id) {
    const v = settleHistoryRows.find(x => x.id === id);
    if (!v) return;
    try { localStorage.setItem('settlePreview', JSON.stringify({ company: v.company, settle_date: v.settle_date, data: v.data })); } catch (e) { /* 무시 */ }
    window.open(`${SETTLE_PAGE_PATH}?preview=1`, '_blank');
}

// ---------------------------------------------------------------------
// 7. 바뀐 내용 상세 비교 창
// ---------------------------------------------------------------------
let settleDiffCurrent = null; // { prev, cur, prevLabel, curLabel }

// 메인 표: '변경됨·다시 저장'이면 저장된 정산서 ↔ 새로 올린 엑셀, 아니면 이전 회차 ↔ 최신 회차
function openSettleDiffMain(company) {
    const r = settleCurrentList().find(x => x.company === company);
    if (!r) return;
    const date = document.getElementById('settle-date').value;
    if (r.changed) {
        const saved = settleSaved.find(s => s.company === company);
        if (!saved) return;
        const maxRound = settleVersions.length ? Math.max(...settleVersions.map(v => v.round)) : 0;
        openSettleDiff(company, date, saved.data, r.data,
            maxRound ? `지금 저장된 ${maxRound}차` : '지금 저장된 정산서', '새로 올린 엑셀 (저장 전)');
        return;
    }
    const mine = settleVersions.filter(v => v.company === company).sort((a, b) => b.round - a.round);
    const cur = mine[0], prev = mine[1];
    if (!cur || !prev) { alert('비교할 이전 회차가 없습니다.'); return; }
    openSettleDiff(company, date, prev.data, cur.data, `${prev.round}차`, `${cur.round}차`);
}

function openSettleDiffHistory(id) {
    const v = settleHistoryRows.find(x => x.id === id);
    if (!v) return;
    const prev = settleHistoryRows.filter(o => o.settle_date === v.settle_date && o.company === v.company && o.round < v.round)
        .sort((a, b) => b.round - a.round)[0];
    if (!prev) { alert('비교할 이전 회차가 없습니다.'); return; }
    openSettleDiff(v.company, v.settle_date, prev.data, v.data, `${prev.round}차`, `${v.round}차`);
}

function openSettleDiff(company, date, prev, cur, prevLabel, curLabel) {
    settleDiffCurrent = { prev: prev || {}, cur: cur || {}, prevLabel, curLabel };
    document.getElementById('settle-diff-title').textContent = `${company} · 바뀐 내용 비교`;
    document.getElementById('settle-diff-sub').textContent = `정산일 ${date} · ${prevLabel} → ${curLabel}`;
    document.getElementById('settle-diff-only').checked = true;
    renderSettleDiff();
    const modal = document.getElementById('settle-diff-modal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

function closeSettleDiff() {
    const modal = document.getElementById('settle-diff-modal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
}

function renderSettleDiff() {
    if (!settleDiffCurrent) return;
    const { prev, cur, prevLabel, curLabel } = settleDiffCurrent;
    const only = document.getElementById('settle-diff-only').checked;
    const fmt = (v, money) => v == null || v === '' ? '<span class="text-slate-300">없음</span>' : escapeHtml(money ? settleWon(v) : String(v));
    const changedCls = 'bg-amber-50 font-bold';

    // 1) 정산 항목
    const items = SETTLE_DIFF_FIELDS.map(([key, label, money]) => ({
        label, a: fmt(prev[key], money), b: fmt(cur[key], money),
        changed: settleStableJson(prev[key] ?? null) !== settleStableJson(cur[key] ?? null),
    })).filter(x => !only || x.changed);

    // 2) 사입내역 (매장 이름 기준)
    const key = s => String(s.name ?? '').trim();
    const pm = new Map((prev.stores || []).map(s => [key(s), s]));
    const cm = new Map((cur.stores || []).map(s => [key(s), s]));
    const names = [...new Set([...cm.keys(), ...pm.keys()])];
    const stores = names.map(name => {
        const a = pm.get(name), b = cm.get(name);
        const state = !a ? '추가' : !b ? '빠짐' : settleStableJson(a) !== settleStableJson(b) ? '변경' : '';
        return { name, a, b, state };
    }).filter(x => !only || x.state);
    const stateBadge = st => st === '추가' ? '<span class="text-emerald-600 font-bold">추가</span>'
        : st === '빠짐' ? '<span class="text-rose-600 font-bold">빠짐</span>'
        : st === '변경' ? '<span class="text-orange-600 font-bold">변경</span>' : '';

    const head = `<thead class="bg-slate-800 text-slate-200"><tr>`;
    let html = `<h4 class="font-bold text-slate-800 mb-2">정산 항목</h4>`;
    html += items.length ? `<table class="w-full mb-5 border border-slate-200">${head}
            <th class="p-2 text-left">항목</th><th class="p-2 text-right">${escapeHtml(prevLabel)}</th><th class="p-2 text-right">${escapeHtml(curLabel)}</th></tr></thead>
            <tbody class="divide-y divide-slate-100">${items.map(x => `<tr class="${x.changed ? changedCls : ''}">
                <td class="p-2">${escapeHtml(x.label)}</td><td class="p-2 text-right">${x.a}</td><td class="p-2 text-right">${x.b}</td></tr>`).join('')}</tbody></table>`
        : `<p class="text-slate-400 mb-5">바뀐 정산 항목이 없습니다.</p>`;

    html += `<h4 class="font-bold text-slate-800 mb-2">사입내역</h4>`;
    html += stores.length ? `<table class="w-full border border-slate-200">${head}
            <th class="p-2 text-left">매장명</th><th class="p-2">사입정보 (${escapeHtml(prevLabel)} → ${escapeHtml(curLabel)})</th>
            <th class="p-2 text-right">대납금액 ${escapeHtml(prevLabel)}</th><th class="p-2 text-right">대납금액 ${escapeHtml(curLabel)}</th><th class="p-2">상태</th></tr></thead>
            <tbody class="divide-y divide-slate-100">${stores.map(x => {
                const infoA = x.a ? (x.a.info ?? '') : '', infoB = x.b ? (x.b.info ?? '') : '';
                return `<tr class="${x.state ? changedCls : ''}">
                    <td class="p-2">${escapeHtml(x.name || '(매장명 없음)')}</td>
                    <td class="p-2 text-center">${infoA === infoB ? escapeHtml(infoB) : `${escapeHtml(infoA || '-')} → ${escapeHtml(infoB || '-')}`}</td>
                    <td class="p-2 text-right">${x.a ? fmt(x.a.amount, true) : '-'}</td>
                    <td class="p-2 text-right">${x.b ? fmt(x.b.amount, true) : '-'}</td>
                    <td class="p-2 text-center">${stateBadge(x.state)}</td></tr>`;
            }).join('')}</tbody></table>`
        : `<p class="text-slate-400">${only ? '바뀐 사입내역이 없습니다.' : '사입내역이 없습니다.'}</p>`;
    document.getElementById('settle-diff-body').innerHTML = html;
}

// ---------------------------------------------------------------------
// 8. 정산서 삭제: 아직 거래처에 한 번도 보내지 않은 정산서만
//    (한 번이라도 보냈으면 거래처 카톡의 [정산서 보기] 링크가 깨지므로 막음)
//    회차 기록(settlement_versions)도 함께 지워집니다. 엑셀은 그대로라 다시 올려 저장하면 다시 생깁니다.
// ---------------------------------------------------------------------
function settleDeletable(r) {
    if (!r.token) return false;                       // 저장 전(엑셀에만 있음)은 지울 것이 없음
    if (r.sent_at || r.stale_sent_at) return false;   // 한 번이라도 보냄
    return !settleVersions.some(v => v.company === r.company && v.sent_at);
}

function deleteCheckedSettlements() {
    if (settleRoundView !== 'latest') {
        if (!settleRoundChecked.size) { alert('삭제할 기록을 표 왼쪽 칸에서 체크해 주세요.'); return; }
        deleteSettleVersions([...settleRoundChecked]);
        return;
    }
    const companies = settleCurrentList().filter(r => settleChecked.has(r.company)).map(r => r.company);
    if (!companies.length) { alert('삭제할 정산서를 표 왼쪽 칸에서 체크해 주세요.'); return; }
    deleteSettlements(companies);
}

async function deleteSettlements(companies) {
    const date = document.getElementById('settle-date').value;
    const list = settleCurrentList().filter(r => companies.includes(r.company));
    const ok = list.filter(settleDeletable);
    const blocked = list.filter(r => r.token && !settleDeletable(r));
    if (!ok.length) {
        alert('삭제할 수 있는 정산서가 없습니다.\n\n이미 거래처에 보낸 정산서는 삭제할 수 없습니다. (거래처가 받은 링크가 깨지기 때문)\n잘못 보냈다면 엑셀을 고쳐 다시 저장한 뒤 다시 보내 주세요.');
        return;
    }
    let msg = `${date} 정산서 ${ok.length}곳을 삭제합니다.\n(${ok.slice(0, 8).map(r => r.company).join(', ')}${ok.length > 8 ? ` 외 ${ok.length - 8}곳` : ''})\n\n· 회차 기록도 함께 지워집니다.\n· 엑셀은 그대로라, 같은 엑셀을 다시 올려 [정산서 저장]을 누르면 다시 생깁니다.`;
    if (blocked.length) msg += `\n\n이미 보낸 ${blocked.length}곳(${blocked.map(r => r.company).join(', ')})은 삭제하지 않습니다.`;
    if (!confirm(msg + '\n\n삭제할까요?')) return;
    const ids = ok.map(r => (settleSaved.find(s => s.company === r.company) || {}).id).filter(Boolean);
    const { error } = await supabaseClient.from('settlements').delete().in('id', ids);
    if (error) { alert('삭제 실패: ' + dbErrorMessage(error)); return; }
    ok.forEach(r => settleChecked.delete(r.company));
    await loadSavedSettlements();
    alert(`${ids.length}곳 삭제 완료` + (blocked.length ? `\n(이미 보낸 ${blocked.length}곳은 그대로 두었습니다)` : ''));
}

// ---------------------------------------------------------------------
// 9. 차수별 보기 (메인 표) + 회차 기록 삭제
//    - 차수를 고르면 그 회차에 접수된 기록만 보여줌 (기본: 바뀐 것만, '동일(중복) 건도 보기'로 전부)
//    - 아직 안 보낸 기록은 삭제 가능. 업체의 가장 최근 회차를 지우면 정산서가 바로 이전 회차 내용으로 돌아가고,
//      남은 회차가 없으면 그 업체 정산서도 삭제. 지운 뒤 남은 회차들의 '이전과 다름/동일'을 다시 계산.
// ---------------------------------------------------------------------
let settleRoundView = 'latest';
let settleRoundChecked = new Set();   // 차수 보기에서 체크한 기록 id

function settleFillRoundOptions() {
    const sel = document.getElementById('settle-round-view');
    if (!sel) return;
    const rounds = [...new Set(settleVersions.map(v => v.round))].sort((a, b) => a - b);
    if (settleRoundView !== 'latest' && !rounds.includes(Number(settleRoundView))) settleRoundView = 'latest';
    sel.innerHTML = '<option value="latest">최신 (업체별 마지막)</option>' + rounds.map(r => {
        const changed = settleVersions.filter(v => v.round === r && v.changed).length;
        return `<option value="${r}">${r}차 (접수 ${changed}곳)</option>`;
    }).join('');
    sel.value = String(settleRoundView);
    const dupWrap = document.getElementById('settle-round-dup-wrap');
    dupWrap.classList.toggle('hidden', settleRoundView === 'latest');
    dupWrap.classList.toggle('flex', settleRoundView !== 'latest');
}

function settleRoundViewChanged() {
    settleRoundView = document.getElementById('settle-round-view').value;
    settleRoundChecked.clear();
    document.getElementById('settle-round-dup').checked = false;  // 차수를 바꾸면 기본(바뀐 것만)으로
    renderSettleTable();
}

function settleRoundRows() {
    const round = Number(settleRoundView);
    const showDup = document.getElementById('settle-round-dup').checked;
    return settleVersions.filter(v => v.round === round && (showDup || v.changed))
        .sort((a, b) => (Number(a.data && a.data.seq) || 0) - (Number(b.data && b.data.seq) || 0));
}

function renderSettleRoundTable(tbody) {
    const round = Number(settleRoundView);
    const date = document.getElementById('settle-date').value;
    const all = settleVersions.filter(v => v.round === round);
    const rows = settleRoundRows();
    const dup = all.filter(v => !v.changed).length;
    document.getElementById('settle-summary').innerHTML =
        `<b>${escapeHtml(date)}</b> <b>${round}차</b> · 접수(바뀐 것) <b>${all.length - dup}</b>곳 · 동일(중복) ${dup}곳`
        + ` <span class="text-slate-400">· 발송은 [차수: 최신]에서 합니다</span>`;
    document.getElementById('settle-filter-count').textContent = `${rows.length}건`;
    for (const id of [...settleRoundChecked]) if (!rows.some(v => v.id === id && !v.sent_at)) settleRoundChecked.delete(id);

    if (!rows.length) {
        tbody.innerHTML = `<tr><td colspan="8" class="p-8 text-center text-slate-400">${round}차에 바뀐 정산서가 없습니다. ('동일(중복) 건도 보기'를 켜면 전부 보입니다)</td></tr>`;
    } else {
        tbody.innerHTML = rows.map(v => {
            const prev = settleVersions.filter(o => o.company === v.company && o.round < v.round).sort((a, b) => b.round - a.round)[0];
            const change = !prev ? '' : v.changed
                ? `<div class="text-[10px] font-bold text-orange-600 mt-0.5">${prev.round}차와 다름 <span class="font-normal text-slate-500">(${escapeHtml(settleDiffText(prev.data, v.data, 2))})</span> <button data-id="${v.id}" onclick="openSettleDiffVersion(Number(this.dataset.id))" class="ml-1 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 border border-indigo-200 hover:bg-indigo-50 rounded">비교</button></div>`
                : `<div class="text-[10px] text-slate-400 mt-0.5">${prev.round}차와 동일</div>`;
            const phone = settleContactPhone(v.company);
            const resultColor = v.result === '청구' ? 'text-rose-600' : 'text-emerald-600';
            const canDel = !v.sent_at;
            return `<tr class="hover:bg-slate-50 ${settleRoundChecked.has(v.id) ? 'bg-amber-50/60' : ''} ${v.changed ? '' : 'text-slate-400'}">
                <td class="p-2.5"><input type="checkbox" data-id="${v.id}" ${canDel ? '' : 'disabled title="이미 보낸 기록은 삭제할 수 없습니다"'} ${settleRoundChecked.has(v.id) ? 'checked' : ''}
                    onchange="toggleSettleRoundCheck(Number(this.dataset.id), this.checked)" class="w-4 h-4 align-middle cursor-pointer disabled:cursor-not-allowed"></td>
                <td class="p-2.5 text-slate-400">${escapeHtml(String((v.data && v.data.seq) || ''))}</td>
                <td class="p-2.5 font-bold">${escapeHtml(v.company)}${change}</td>
                <td class="p-2.5 font-bold ${resultColor}">${escapeHtml(v.result || '')}</td>
                <td class="p-2.5 text-right font-bold">${settleWon(v.total)}</td>
                <td class="p-2.5">${settlePhoneCell(v.company)}</td>
                <td class="p-2.5">${settleHistoryState(v, settleVersions).html}</td>
                <td class="p-2.5 whitespace-nowrap">
                    <button data-id="${v.id}" onclick="previewSettleRoundVersion(Number(this.dataset.id))" class="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 rounded">보기</button>
                    ${canDel ? `<button data-id="${v.id}" onclick="deleteSettleVersions([Number(this.dataset.id)])" class="px-2 py-1 text-[11px] font-bold text-rose-500 hover:bg-rose-50 rounded" title="아직 안 보낸 기록이라 삭제할 수 있습니다">삭제</button>` : ''}
                </td></tr>`;
        }).join('');
    }
    // 차수 보기에서는 발송 버튼 잠금, 전체 체크는 삭제용
    const all2 = document.getElementById('settle-check-all');
    const deletable = rows.filter(v => !v.sent_at);
    all2.checked = deletable.length > 0 && deletable.every(v => settleRoundChecked.has(v.id));
    all2.indeterminate = settleRoundChecked.size > 0 && !all2.checked;
    all2.disabled = !deletable.length;
    const btn = document.getElementById('settle-send-btn');
    btn.disabled = true;
    btn.lastChild.textContent = ' 알림톡 발송';
    btn.title = "발송은 [차수: 최신 (업체별 마지막)]에서 합니다";
    document.getElementById('settle-save-btn').disabled = true;
}

function toggleSettleRoundCheck(id, checked) {
    if (checked) settleRoundChecked.add(id); else settleRoundChecked.delete(id);
    renderSettleTable();
}

function previewSettleRoundVersion(id) {
    const v = settleVersions.find(x => x.id === id);
    if (!v) return;
    try { localStorage.setItem('settlePreview', JSON.stringify({ company: v.company, settle_date: v.settle_date, data: v.data })); } catch (e) { /* 무시 */ }
    window.open(`${SETTLE_PAGE_PATH}?preview=1`, '_blank');
}

function openSettleDiffVersion(id) {
    const v = settleVersions.find(x => x.id === id);
    if (!v) return;
    const prev = settleVersions.filter(o => o.company === v.company && o.round < v.round).sort((a, b) => b.round - a.round)[0];
    if (!prev) { alert('비교할 이전 회차가 없습니다.'); return; }
    openSettleDiff(v.company, v.settle_date, prev.data, v.data, `${prev.round}차`, `${v.round}차`);
}

// 회차 기록 삭제 (아직 안 보낸 것만). ids: settlement_versions.id
async function deleteSettleVersions(ids) {
    const { data: targets, error: e0 } = await supabaseClient.from('settlement_versions')
        .select('id, settlement_id, company, settle_date, round, changed, sent_at').in('id', ids);
    if (e0) { alert('기록을 불러오지 못했습니다: ' + dbErrorMessage(e0)); return; }
    const ok = targets.filter(v => !v.sent_at);
    const blocked = targets.filter(v => v.sent_at);
    if (!ok.length) { alert('삭제할 수 있는 기록이 없습니다.\n\n이미 거래처에 보낸 기록은 삭제할 수 없습니다.'); return; }
    const names = ok.slice(0, 8).map(v => `${v.company} ${v.round}차${v.changed ? '' : '(중복)'}`).join(', ');
    let msg = `회차 기록 ${ok.length}건을 삭제합니다.\n(${names}${ok.length > 8 ? ` 외 ${ok.length - 8}건` : ''})\n\n`
        + '· 업체의 가장 최근 회차를 지우면 정산서가 바로 이전 회차 내용으로 돌아갑니다.\n'
        + '· 1차까지 모두 지우면 그 업체 정산서도 삭제됩니다.';
    if (blocked.length) msg += `\n\n이미 보낸 ${blocked.length}건은 삭제하지 않습니다.`;
    if (!confirm(msg + '\n\n삭제할까요?')) return;

    const { error: e1 } = await supabaseClient.from('settlement_versions').delete().in('id', ok.map(v => v.id));
    if (e1) { alert('삭제 실패: ' + dbErrorMessage(e1)); return; }

    // 업체별로 남은 회차 정리
    const groups = new Map();
    for (const v of ok) groups.set(`${v.settle_date}|${v.company}`, v);
    let reverted = 0, removed = 0;
    for (const v of groups.values()) {
        const { data: rest } = await supabaseClient.from('settlement_versions')
            .select('id, round, data, total, result, changed, sent_at, send_status, saved_at')
            .eq('settle_date', v.settle_date).eq('company', v.company).order('round');
        const { data: sRows } = await supabaseClient.from('settlements')
            .select('id, data, sent_at').eq('id', v.settlement_id);
        const settlement = (sRows || [])[0];
        if (!rest || !rest.length) {
            if (settlement && !settlement.sent_at) {
                await supabaseClient.from('settlements').delete().eq('id', settlement.id);
                removed++;
            }
            continue;
        }
        // 남은 회차의 '이전과 다름/동일' 다시 계산
        let prev = null;
        for (const r of rest) {
            const changed = !prev || settleContentKey(prev.data) !== settleContentKey(r.data);
            if (changed !== r.changed) {
                const patch = { changed };
                if (!r.sent_at) patch.send_status = changed ? null : '중복값이라 미전송';
                await supabaseClient.from('settlement_versions').update(patch).eq('id', r.id);
            }
            prev = r;
        }
        // 정산서 내용을 남은 가장 최근 회차로 맞춤
        const latest = rest[rest.length - 1];
        if (settlement && settleContentKey(settlement.data) !== settleContentKey(latest.data)) {
            await supabaseClient.from('settlements').update({
                data: latest.data, total: latest.total, result: latest.result, updated_at: latest.saved_at,
            }).eq('id', settlement.id);
            reverted++;
        }
    }
    settleRoundChecked.clear();
    await loadSavedSettlements();
    if (settleHistoryRows.length) loadSettleHistory();
    alert(`${ok.length}건 삭제 완료`
        + (reverted ? `\n· ${reverted}곳은 정산서가 이전 회차 내용으로 돌아갔습니다.` : '')
        + (removed ? `\n· ${removed}곳은 남은 회차가 없어 정산서도 삭제됐습니다.` : '')
        + (blocked.length ? `\n· 이미 보낸 ${blocked.length}건은 그대로 두었습니다.` : ''));
}

// ---------------------------------------------------------------------
// 미납 업체 조회: 정산서를 보낸 지 N일이 지났는데 입금 없이 청구금액이 그대로인 업체
//  - 업체별로 가장 최근 정산서부터 거꾸로 보며, '그 다음 정산서에 입금액이 0이고 청구금액이 그대로이거나 늘어난'
//    청구 정산서를 묶습니다. (매일 서비스를 받아 입금 없이 금액이 쌓이는 업체도 포함)
//    입금이 있으면 다음 정산서에 입금액이 찍히거나 금액이 줄어 묶음이 끊깁니다.
//  - 묶음 안에서 가장 먼저 보낸 날부터 N일(달력 날짜)이 지났으면 미납으로 봅니다.
// ---------------------------------------------------------------------
let settleUnpaidRows = [];
let settleUnpaidShown = [];
let settleUnpaidChecked = new Set();
let settleUnpaidOne = null; // [독촉 문자] 를 누른 업체 (체크칸과 상관없이 그 1곳에만 보냄)
const SETTLE_UNPAID_TEXT = '[밤낮딜리버리] {상호} 대표님, 결제가 아직 확인되지 않고 있습니다. 정산서 확인 후 빠른 결제 부탁드립니다. 이미 결제하셨다면 이 문자는 무시해 주세요.';

// 미납 표 [링크 복사]: 독촉 안내문 + 미납 금액 + 마지막 정산서 링크를 복사 (카톡방에 붙여넣기용)
async function copySettleUnpaidLink(company) {
    const r = settleUnpaidRows.find(x => x.company === company);
    if (!r || !r.token) { alert(`[${company}] 정산서 링크가 없습니다.`); return; }
    const text = [
        `[밤낮딜리버리 결제 안내]`,
        `${company} 대표님, 결제가 아직 확인되지 않고 있습니다.`,
        `정산서 확인 후 빠른 결제 부탁드립니다.`,
        ``,
        `■ 미납 청구금액: ${settleWon(r.total)}원 (${settleShortDate(r.lastDate)} 정산서 기준)`,
        ``,
        `상세 정산서: ${settleLink(r.token)}`,
    ].join('\n');
    try {
        await navigator.clipboard.writeText(text);
        alert(`[${company}] 결제 안내문과 링크를 복사했습니다. 카톡방에 붙여넣으세요.`);
    } catch (e) {
        prompt('아래 내용을 복사하세요 (Ctrl+C)', text);
    }
}

function settleFindUnpaid(rows, minDays, now = Date.now()) {
    const byCompany = new Map();
    for (const r of rows) {
        if (!byCompany.has(r.company)) byCompany.set(r.company, []);
        byCompany.get(r.company).push(r);
    }
    const out = [];
    for (const [company, list] of byCompany) {
        list.sort((a, b) => (a.settle_date < b.settle_date ? 1 : -1));
        const latest = list[0];
        const total = Number(latest.total) || 0;
        if (latest.result !== '청구' || total <= 0) continue;
        let chain = [latest];
        for (let i = 1; i < list.length; i++) {
            const newer = list[i - 1], older = list[i];
            const olderTotal = Number(older.total) || 0;
            if (older.result !== '청구' || olderTotal <= 0 || olderTotal > (Number(newer.total) || 0) || (Number(newer.paid) || 0) !== 0) break;
            chain.push(older);
        }
        const sent = chain.filter(r => r.sent_at).sort((a, b) => (a.sent_at < b.sent_at ? -1 : 1))[0];
        if (!sent) continue;
        const day0 = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
        const days = Math.round((day0(now) - day0(sent.sent_at)) / 86400000); // 달력 날짜 기준 (11/3 보냄 → 11/5 = 2일)
        if (days < minDays) continue;
        out.push({ company, total, firstTotal: Number(sent.total) || 0, firstDate: sent.settle_date, firstSentAt: sent.sent_at, days, lastDate: latest.settle_date, token: latest.token });
    }
    return out.sort((a, b) => b.days - a.days || b.total - a.total);
}

async function loadSettleUnpaid() {
    const tbody = document.getElementById('settle-unpaid-list');
    tbody.innerHTML = '<tr><td colspan="8" class="p-6 text-center text-slate-400">불러오는 중...</td></tr>';
    const { data, error } = await fetchAllRows(() => supabaseClient.from('settlements')
        .select('company, settle_date, token, total, result, sent_at, paid:data->>paid')
        .gte('settle_date', settleDateOffset(90)).order('settle_date', { ascending: false }).order('company'));
    if (error) {
        tbody.innerHTML = `<tr><td colspan="8" class="p-6 text-center text-rose-500">${escapeHtml('불러오지 못했습니다: ' + dbErrorMessage(error))}</td></tr>`;
        return;
    }
    const minDays = Math.max(0, Number(document.getElementById('settle-unpaid-days').value) || 0);
    settleUnpaidRows = settleFindUnpaid(data, minDays);
    settleUnpaidChecked = new Set([...settleUnpaidChecked].filter(c => settleUnpaidRows.some(r => r.company === c)));
    renderSettleUnpaid();
}

function renderSettleUnpaid() {
    const keyword = settleNorm(document.getElementById('settle-unpaid-keyword').value);
    const list = settleUnpaidRows.filter(r => !keyword || settleNorm(r.company).includes(keyword));
    settleUnpaidShown = list;
    const sum = list.reduce((n, r) => n + r.total, 0);
    document.getElementById('settle-unpaid-count').textContent = `${list.length}곳 · ${settleWon(sum)}원`;
    const n = settleUnpaidRows.filter(r => settleUnpaidChecked.has(r.company) && settleContactPhone(r.company)).length;
    const btn = document.getElementById('settle-unpaid-msg-btn');
    if (btn) btn.lastChild.textContent = ` 미납 안내 문자 (${n}곳)`;
    const can = list.filter(r => settleContactPhone(r.company));
    document.getElementById('settle-unpaid-check-all').checked = can.length > 0 && can.every(r => settleUnpaidChecked.has(r.company));
    const tbody = document.getElementById('settle-unpaid-list');
    if (!list.length) { tbody.innerHTML = '<tr><td colspan="8" class="p-6 text-center text-slate-400">미납 업체가 없습니다.</td></tr>'; return; }
    tbody.innerHTML = list.map(r => {
        const phone = settleContactPhone(r.company);
        return `<tr class="hover:bg-slate-50 ${settleUnpaidChecked.has(r.company) ? 'bg-amber-50/60' : ''}">
            <td class="p-2.5"><input type="checkbox" data-company="${escapeHtml(r.company)}" ${phone ? '' : 'disabled title="연락처가 없어 문자를 보낼 수 없습니다"'}
                ${settleUnpaidChecked.has(r.company) ? 'checked' : ''} onchange="toggleSettleUnpaidCheck(this.dataset.company, this.checked)" class="w-4 h-4 align-middle cursor-pointer disabled:cursor-not-allowed"></td>
            <td class="p-2.5 font-bold">${escapeHtml(r.company)}</td>
            <td class="p-2.5 text-right font-bold text-rose-600">${settleWon(r.total)}${r.firstTotal && r.firstTotal !== r.total ? `<div class="text-[10px] font-normal text-slate-400">처음 보낸 금액 ${settleWon(r.firstTotal)}</div>` : ''}</td>
            <td class="p-2.5 whitespace-nowrap">${escapeHtml(r.firstDate)} <span class="text-[10px] text-slate-400">(${escapeHtml(settleSentTime(r.firstSentAt))} 발송)</span></td>
            <td class="p-2.5 font-bold ${r.days >= 7 ? 'text-rose-600' : 'text-orange-600'}">${r.days}일째</td>
            <td class="p-2.5 whitespace-nowrap">${escapeHtml(r.lastDate)}</td>
            <td class="p-2.5">${settlePhoneCell(r.company)}</td>
            <td class="p-2.5 whitespace-nowrap">${r.token ? `<a href="${escapeHtml(settleLink(r.token))}" target="_blank" class="px-2 py-1 text-[11px] font-bold text-indigo-600 hover:bg-indigo-50 rounded">보기</a><button data-company="${escapeHtml(r.company)}" onclick="copySettleUnpaidLink(this.dataset.company)" class="px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100 rounded" title="결제 안내문과 정산서 링크를 복사합니다 (카톡 붙여넣기용)">링크 복사</button>` : ''}${phone ? `<button data-company="${escapeHtml(r.company)}" onclick="openSettleMessage('unpaid', this.dataset.company)" class="ml-1 px-2 py-1 text-[11px] font-bold text-white bg-rose-500 hover:bg-rose-600 rounded" title="이 업체 1곳에 결제 독촉 문자를 보냅니다">독촉 문자</button>` : ''}</td>
        </tr>`;
    }).join('');
}

function toggleSettleUnpaidCheck(company, on) {
    if (on) settleUnpaidChecked.add(company); else settleUnpaidChecked.delete(company);
    renderSettleUnpaid();
}

function toggleSettleUnpaidAll(on) {
    settleUnpaidShown.filter(r => settleContactPhone(r.company)).forEach(r => on ? settleUnpaidChecked.add(r.company) : settleUnpaidChecked.delete(r.company));
    renderSettleUnpaid();
}

// ---------------------------------------------------------------------
// 업체별 이용 현황: 기간 안 저장된 정산서(업체·날짜마다 최신 1장)를 업체별로 합침
//  - 세금계산서 금액 = ⑦ 서비스 비용 합계(공급가) + ⑧ 부가세 (대납금액은 제외, 정산서 계산식과 같음)
// ---------------------------------------------------------------------
const SETTLE_USAGE_COLS = [
    { key: 'pickupStores', label: '픽업/반납 매장', count: true },
    { key: 'pickupCost', label: '① 픽업/반납' },
    { key: 'prepaid', label: '② 대납금액' },
    { key: 'unsentStores', label: '대납미송/기타방문 매장', count: true },
    { key: 'unsentCost', label: '③ 대납미송/기타방문' },
    { key: 'shippingFee', label: '④ 택배비' },
    { key: 'fulfillCount', label: '풀필 건수', count: true },
    { key: 'fulfillCost', label: '⑤ 풀필' },
    { key: 'etcCost', label: '⑥ 기타' },
    { key: 'serviceTotal', label: '⑦ 서비스 합계(공급가)' },
    { key: 'vat', label: '⑧ 부가세' },
    { key: 'taxInvoice', label: '세금계산서 금액(⑦+⑧)', strong: true },
    { key: 'paid', label: '입금액' },
];
let settleUsageRows = [];      // 정산서 한 장씩 (업체·날짜)
let settleUsageOpen = new Set(); // 날짜별로 펼친 업체
let settleUsageLinked = new Set(); // 승인된 셀러 상호(정규화) — 업체 화면 연결 여부

function settleNum(v) {
    if (v == null || v === '') return 0;
    const n = Number(String(v).replace(/[,\s원]/g, ''));
    return isFinite(n) ? n : 0;
}

function setSettleUsagePreset(which) {
    const d = new Date();
    if (which === 'prev') d.setMonth(d.getMonth() - 1, 1); else d.setDate(1);
    const from = settleDateKey(d);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const today = new Date();
    document.getElementById('settle-usage-from').value = from;
    document.getElementById('settle-usage-to').value = settleDateKey(which === 'prev' || end < today ? end : today);
    loadSettleUsage();
}

async function loadSettleUsage() {
    const fromEl = document.getElementById('settle-usage-from');
    const toEl = document.getElementById('settle-usage-to');
    if (!fromEl.value || !toEl.value) { setSettleUsagePreset('month'); return; }
    const from = fromEl.value <= toEl.value ? fromEl.value : toEl.value;
    const to = fromEl.value <= toEl.value ? toEl.value : fromEl.value;
    const tbody = document.getElementById('settle-usage-list');
    tbody.innerHTML = '<tr><td class="p-6 text-center text-slate-400">불러오는 중...</td></tr>';
    const fields = ['pickupStores', 'pickupCost', 'prepaid', 'unsentStores', 'unsentCost', 'shippingFee', 'fulfillCount', 'fulfillCost', 'etcCost', 'serviceTotal', 'vat', 'paid'];
    const { data, error } = await fetchAllRows(() => supabaseClient.from('settlements')
        .select(['company', 'settle_date', 'total', 'result', 'token', ...fields.map(f => `${f}:data->>${f}`)].join(', '))
        .gte('settle_date', from).lte('settle_date', to)
        .order('company').order('settle_date'));
    if (error) {
        tbody.innerHTML = `<tr><td class="p-6 text-center text-rose-500">${escapeHtml('불러오지 못했습니다: ' + dbErrorMessage(error))}</td></tr>`;
        return;
    }
    settleUsageRows = data.map(r => {
        const o = { company: r.company, date: r.settle_date, total: settleNum(r.total), result: r.result, token: r.token };
        fields.forEach(f => { o[f] = settleNum(r[f]); });
        o.taxInvoice = o.serviceTotal + o.vat;
        return o;
    });
    // 승인된 셀러 상호 (업체가 로그인해서 볼 수 있는지 = 가입 상호와 정산서 상호가 같은지)
    const { data: sellers } = await supabaseClient.from('profiles').select('company').eq('role', 'seller').eq('status', 'approved');
    settleUsageLinked = new Set((sellers || []).map(p => settleNorm(p.company)));
    renderSettleUsage();
}

function settleUsageSummary(rows) {
    const map = new Map();
    for (const r of rows) {
        if (!map.has(r.company)) map.set(r.company, { company: r.company, days: 0, rows: [], last: null });
        const g = map.get(r.company);
        g.days++; g.rows.push(r);
        SETTLE_USAGE_COLS.forEach(c => { g[c.key] = (g[c.key] || 0) + r[c.key]; });
        if (!g.last || r.date > g.last.date) g.last = r;
    }
    return [...map.values()].sort((a, b) => b.taxInvoice - a.taxInvoice || a.company.localeCompare(b.company));
}

function settleUsageCell(v, c) {
    if (!v) return '<span class="text-slate-300">-</span>';
    return c.count ? v.toLocaleString('ko-KR') : settleWon(v);
}

function renderSettleUsage() {
    const keyword = settleNorm(document.getElementById('settle-usage-keyword').value);
    const groups = settleUsageSummary(settleUsageRows).filter(g => !keyword || settleNorm(g.company).includes(keyword));
    const head = document.getElementById('settle-usage-head');
    head.innerHTML = `<tr><th class="p-2.5 sticky left-0 bg-slate-800">상호</th><th class="p-2.5 text-right">정산 일수</th>${SETTLE_USAGE_COLS.map(c => `<th class="p-2.5 text-right">${c.label}</th>`).join('')}<th class="p-2.5 text-right">마지막 청구금액</th></tr>`;
    const sum = {}; SETTLE_USAGE_COLS.forEach(c => { sum[c.key] = groups.reduce((n, g) => n + g[c.key], 0); });
    document.getElementById('settle-usage-count').textContent = `${groups.length}곳 · 세금계산서 ${settleWon(sum.taxInvoice || 0)}원`;
    const tbody = document.getElementById('settle-usage-list');
    const colspan = SETTLE_USAGE_COLS.length + 3;
    if (!groups.length) { tbody.innerHTML = `<tr><td colspan="${colspan}" class="p-6 text-center text-slate-400">조회된 정산서가 없습니다.</td></tr>`; return; }
    const cells = (o, strongCls = '') => SETTLE_USAGE_COLS.map(c => `<td class="p-2.5 text-right ${c.strong ? 'font-bold text-indigo-700' : ''} ${strongCls}">${settleUsageCell(o[c.key], c)}</td>`).join('');
    let html = `<tr class="bg-indigo-50 font-bold"><td class="p-2.5 sticky left-0 bg-indigo-50">합계 (${groups.length}곳)</td><td class="p-2.5 text-right">${groups.reduce((n, g) => n + g.days, 0)}</td>${cells(sum)}<td class="p-2.5"></td></tr>`;
    for (const g of groups) {
        const open = settleUsageOpen.has(g.company);
        html += `<tr class="hover:bg-slate-50 cursor-pointer" data-company="${escapeHtml(g.company)}" onclick="toggleSettleUsageOpen(this.dataset.company)">
            <td class="p-2.5 font-bold sticky left-0 bg-white">${open ? '▾' : '▸'} ${escapeHtml(g.company)}
                ${settleUsageLinked.has(settleNorm(g.company))
                    ? `<a href="/usage?company=${encodeURIComponent(g.company)}" target="_blank" onclick="event.stopPropagation()" class="ml-1 px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 border border-indigo-200 hover:bg-indigo-50 rounded" title="이 업체가 로그인하면 보이는 화면">업체 화면</a>`
                    : '<span class="ml-1 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 bg-amber-50 rounded" title="같은 상호로 가입·승인된 셀러 계정이 없어 업체가 볼 수 없습니다">연결 안 됨</span>'}</td>
            <td class="p-2.5 text-right">${g.days}일</td>${cells(g)}
            <td class="p-2.5 text-right font-bold ${g.last.result === '청구' ? 'text-rose-600' : 'text-emerald-600'}">${settleWon(g.last.total)} <span class="text-[10px] font-normal text-slate-400">${escapeHtml(g.last.date.slice(5))}</span></td>
        </tr>`;
        if (open) {
            for (const r of [...g.rows].sort((a, b) => (a.date < b.date ? 1 : -1))) {
                html += `<tr class="bg-slate-50/70 text-slate-500">
                    <td class="p-2 pl-6 sticky left-0 bg-slate-50">${escapeHtml(r.date)} ${r.token ? `<a href="${escapeHtml(settleLink(r.token))}" target="_blank" onclick="event.stopPropagation()" class="ml-1 text-[11px] font-bold text-indigo-600">보기</a>` : ''}</td>
                    <td class="p-2"></td>${cells(r)}
                    <td class="p-2 text-right">${settleWon(r.total)} <span class="text-[10px]">${escapeHtml(r.result || '')}</span></td>
                </tr>`;
            }
        }
    }
    tbody.innerHTML = html;
    const unlinked = groups.filter(g => !settleUsageLinked.has(settleNorm(g.company)));
    const box = document.getElementById('settle-usage-unlinked');
    box.classList.toggle('hidden', !unlinked.length);
    box.innerHTML = unlinked.length ? `<b>가입 연결 안 된 업체 ${unlinked.length}곳</b> — 같은 상호로 가입·승인된 셀러 계정이 없어, 이 업체들은 로그인해도 이용 현황이 비어 보입니다. 정산청구서의 상호와 회원가입 상호를 똑같이 맞춰 주세요 (띄어쓰기·영문 대소문자는 무시).<div class="mt-1 text-amber-700">${unlinked.map(g => escapeHtml(g.company)).join(', ')}</div>` : '';
}

function toggleSettleUsageOpen(company) {
    if (settleUsageOpen.has(company)) settleUsageOpen.delete(company); else settleUsageOpen.add(company);
    renderSettleUsage();
}

function downloadSettleUsage() {
    if (!settleUsageRows.length) { alert('먼저 기간을 고르고 [조회]를 눌러 주세요.'); return; }
    const from = document.getElementById('settle-usage-from').value, to = document.getElementById('settle-usage-to').value;
    const groups = settleUsageSummary(settleUsageRows);
    const head = ['상호', '정산 일수', ...SETTLE_USAGE_COLS.map(c => c.label), '마지막 청구금액', '마지막 정산일'];
    const sumSheet = [head, ...groups.map(g => [g.company, g.days, ...SETTLE_USAGE_COLS.map(c => g[c.key]), g.last.total, g.last.date])];
    const dayHead = ['상호', '정산일', ...SETTLE_USAGE_COLS.map(c => c.label), '총 청구금액', '결과'];
    const daySheet = [dayHead, ...settleUsageRows.map(r => [r.company, r.date, ...SETTLE_USAGE_COLS.map(c => r[c.key]), r.total, r.result || ''])];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sumSheet), '업체별 합계');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(daySheet), '날짜별');
    XLSX.writeFile(wb, `업체별이용현황_${from}_${to}.xlsx`);
}
