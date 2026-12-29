(() => {
'use strict';
const C = window.DIARY_CONFIG || {};
const DEMO = !C.url || !C.key;
const LOCK_MS = 5 * 60 * 1000;
const app = document.getElementById('app'), tabs = document.getElementById('tabs');
const S = { uid: null, vault: null, raw: null, key: null, entries: [], view: '', draft: null };

/* ---------- 작은 도구 ---------- */
// 사용자가 쓴 글은 언제나 글자로만 넣습니다 (HTML로 해석하지 않음).
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(k => k != null && k !== false));
  return el;
}
const put = (...kids) => { app.replaceChildren(...kids.flat().filter(Boolean)); window.scrollTo(0, 0); };
const btn = (text, fn, cls = '') => h('button', { type: 'button', class: ('btn ' + cls).trim(), onclick: fn }, text);
const link = (text, fn, cls = '') => h('button', { type: 'button', class: ('link ' + cls).trim(), onclick: fn }, text);
let toastTimer;
function toast(text) {
  const t = document.getElementById('toast');
  t.textContent = text; t.className = 'on';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 2600);
}
function dialog(kids, actions) {
  return new Promise(done => {
    const d = h('dialog', {}, h('div', { class: 'stack' }, kids,
      actions.map(([text, val, cls]) => btn(text, () => { d.close(); done(val); }, cls))));
    d.addEventListener('cancel', () => done(false));
    d.addEventListener('close', () => d.remove());
    document.body.append(d); d.showModal();
  });
}
async function busy(button, err, fn) {
  if (button.disabled) return;
  const old = button.textContent;
  button.disabled = true; button.textContent = '잠시만요…'; err.textContent = '';
  try { await fn(); }
  catch (e) { err.textContent = say(e); }
  finally { button.disabled = false; button.textContent = old; }
}
class Told extends Error {}
function say(e) {
  if (e instanceof Told) return e.message;
  const m = String(e && e.message || e);
  console.error(m);
  if (m.includes('daily_limit')) return '하루에 50편까지 쓸 수 있습니다. 내일 다시 써 주세요.';
  if (/fetch|network|load failed/i.test(m)) return '인터넷 연결을 확인하고 다시 눌러 주세요. 쓰던 글은 그대로 있습니다.';
  if (/jwt|session|refresh/i.test(m)) return '로그인이 끊겼습니다. 새로고침한 뒤 다시 로그인해 주세요.';
  return '잘되지 않았습니다. 잠시 뒤 다시 눌러 주세요.';
}
function today() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}
function niceDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  const day = '일월화수목금토'[new Date(y, m - 1, d).getDay()];
  return `${y}년 ${m}월 ${d}일 ${day}요일`;
}
function save(name, text) {
  const url = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/* ---------- 암호화 ---------- */
const ITER = 600000;
const enc = new TextEncoder(), dec = new TextDecoder();
const rand = n => crypto.getRandomValues(new Uint8Array(n));
const b64 = u => { let s = ''; for (const b of new Uint8Array(u)) s += String.fromCharCode(b); return btoa(s); };
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function derive(secret, salt, iter) {
  const base = await crypto.subtle.importKey('raw', enc.encode(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
// 일기 열쇠를 비밀번호(pw) 또는 복구 키(rc)로 잠급니다.
async function wrap(raw, secret, slot) {
  const salt = rand(16), iv = rand(12);
  const k = await derive(secret, salt, S.vault ? S.vault.iter : ITER);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(S.uid + ':' + slot) }, k, raw);
  return { ['salt_' + slot]: b64(salt), ['iv_' + slot]: b64(iv), ['key_' + slot]: b64(ct) };
}
async function unwrap(v, secret, slot) {
  const k = await derive(secret, un64(v['salt_' + slot]), v.iter);
  try {
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: un64(v['iv_' + slot]), additionalData: enc.encode(S.uid + ':' + slot) }, k, un64(v['key_' + slot])));
  } catch { return null; }
}
const importKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(id, obj) {
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(S.uid + ':' + id) }, S.key, enc.encode(JSON.stringify(obj)));
  return { iv: b64(iv), ct: b64(ct) };
}
async function open(row) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(row.iv), additionalData: enc.encode(S.uid + ':' + row.id) }, S.key, un64(row.ct));
  return { id: row.id, at: row.created_at, ...JSON.parse(dec.decode(pt)) };
}
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 I O 0 1 제외, 32자
const newRecovery = () => [...rand(24)].map(b => ABC[b & 31]).join('').match(/.{4}/g).join('-');
const cleanRecovery = s => (s.toUpperCase().match(/[A-Z0-9]/g) || []).join('').match(/.{1,4}/g)?.join('-') || '';

/* ---------- 저장소: Supabase 또는 시험 모드 ---------- */
function remote() {
  const sb = window.supabase.createClient(C.url, C.key, { auth: { flowType: 'pkce' } });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async session() { return ok(await sb.auth.getSession()).session?.user.id || null; },
    async signIn(provider) {
      ok(await sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname } }));
    },
    async signOut() { await sb.auth.signOut({ scope: 'local' }); },
    onOut(fn) { sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') setTimeout(fn, 0); }); },
    async profile() { return ok(await sb.from('profiles').select('user_id').eq('user_id', S.uid).maybeSingle()); },
    async agree() { ok(await sb.from('profiles').insert({ user_id: S.uid, is_over_14: true, policy_version: C.policyVersion })); },
    async vault() { return ok(await sb.from('vaults').select('*').eq('user_id', S.uid).maybeSingle()); },
    async addVault(v) { ok(await sb.from('vaults').insert({ user_id: S.uid, ...v })); },
    async setVault(v) {
      const rows = ok(await sb.from('vaults').update(v).eq('user_id', S.uid).select('user_id'));
      if (rows.length !== 1) throw new Error('vault not saved');
    },
    async list() {
      const all = [];
      for (let from = 0; ; from += 500) {
        const rows = ok(await sb.from('entries').select('id,iv,ct,created_at').eq('user_id', S.uid)
          .order('created_at', { ascending: false }).order('id').range(from, from + 499));
        all.push(...rows);
        if (rows.length < 500) return all;
      }
    },
    async add(id, e) { return ok(await sb.from('entries').insert({ id, user_id: S.uid, ...e }).select('id,iv,ct,created_at').single()); },
    async edit(id, e) { return ok(await sb.from('entries').update(e).eq('id', id).select('id,iv,ct,created_at').single()); },
    async remove(id) { ok(await sb.from('entries').delete().eq('id', id)); },
    async wipe() { ok(await sb.rpc('delete_my_account')); await sb.auth.signOut({ scope: 'local' }); },
    async stats() { return ok(await sb.rpc('admin_stats')); }
  };
}
function local() {
  const K = 'diary-demo2';
  const get = () => JSON.parse(localStorage.getItem(K) || '{"in":false,"entries":[]}');
  const set = fn => { const d = get(); const r = fn(d); localStorage.setItem(K, JSON.stringify(d)); return r; };
  return {
    async session() { return get().in ? 'demo' : null; },
    async signIn() { set(d => { d.in = true; }); await start(); },
    async signOut() { set(d => { d.in = false; }); },
    onOut() {},
    async profile() { return get().agreed ? {} : null; },
    async agree() { set(d => { d.agreed = true; }); },
    async vault() { return get().vault || null; },
    async addVault(v) { set(d => { d.vault = v; }); },
    async setVault(v) { set(d => { Object.assign(d.vault, v); }); },
    async list() { return get().entries; },
    async add(id, e) { return set(d => { const r = { id, ...e, created_at: new Date().toISOString() }; d.entries.unshift(r); return r; }); },
    async edit(id, e) { return set(d => Object.assign(d.entries.find(x => x.id === id), e)); },
    async remove(id) { set(d => { d.entries = d.entries.filter(x => x.id !== id); }); },
    async wipe() { localStorage.removeItem(K); },
    async stats() { return null; }
  };
}
let db;

/* ---------- 시작 ---------- */
function forget() { S.raw = S.key = null; S.entries = []; tabs.hidden = true; }
async function start() {
  try {
    S.uid = await db.session();
    if (!S.uid) return login();
    if (!await db.profile()) {
      if (localStorage.getItem('diary-agreed') !== C.policyVersion) return consent();
      await db.agree();
    }
    S.vault = await db.vault();
    S.vault ? unlock() : setup();
  } catch (e) {
    put(h('h1', {}, '일기장을 열지 못했어요'), h('p', {}, say(e)), btn('다시 열기', start));
  }
}
function inApp() {
  const kakao = /KAKAOTALK/i.test(navigator.userAgent);
  put(h('h1', {}, '크롬이나 사파리로 열어 주세요'),
    h('p', {}, '지금은 다른 앱 안에서 열려 있어 로그인이 되지 않습니다.'),
    kakao && btn('기본 브라우저로 열기', () => { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href); }),
    btn('주소 복사하기', async () => {
      try { await navigator.clipboard.writeText(location.href); toast('주소를 복사했습니다'); }
      catch { toast('주소를 길게 눌러 복사해 주세요'); }
    }, 'second'),
    h('p', { class: 'center' }, location.origin + location.pathname),
    h('p', { class: 'muted' }, '버튼이 되지 않으면 화면의 메뉴(점 세 개)에서 "다른 브라우저로 열기"를 누르거나, 복사한 주소를 크롬이나 사파리에 붙여넣어 주세요.'));
}
function agreeBoxes(onchange) {
  const age = h('input', { type: 'checkbox', onchange }), priv = h('input', { type: 'checkbox', onchange });
  const el = h('div', {},
    h('label', { class: 'check' }, age, h('span', {}, '만 14세 이상입니다 (필수)')),
    h('label', { class: 'check' }, priv, h('span', {}, '개인정보 수집·이용에 동의합니다 (필수)')),
    h('p', { class: 'muted' }, '계정 확인을 위해 이메일과 이름, 프로필 사진을 받고 탈퇴할 때까지 보관합니다. 동의하지 않으셔도 되지만, 그러면 일기장을 쓸 수 없습니다. ',
      h('a', { href: 'privacy.html', target: '_blank', rel: 'noopener' }, '자세히 보기')));
  return { el, ok: () => age.checked && priv.checked };
}
function login(msg) {
  forget(); S.uid = S.vault = null;
  const err = h('p', { class: 'error', role: 'alert' }, msg || '');
  const known = localStorage.getItem('diary-agreed') === C.policyVersion;
  const go = p => ev => busy(ev.currentTarget, err, async () => {
    if (!known && !boxes.ok()) throw new Told('위의 두 항목을 확인하고 체크해 주세요.');
    localStorage.setItem('diary-agreed', C.policyVersion);
    await db.signIn(p);
  });
  const boxes = known ? null : agreeBoxes(() => { err.textContent = ''; });
  put(h('div', { class: 'tight' }, h('h1', {}, '비밀 칭찬 일기'), h('p', {}, '내가 쓴 일기는 나만 볼 수 있습니다.')),
    rules(true),
    boxes && boxes.el, err,
    h('div', { class: 'tight' },
      C.google !== false && btn('구글로 시작하기', go('google'), 'google'),
      C.kakao && btn('카카오로 시작하기', go('kakao'), 'kakao')),
    known && h('p', { class: 'center' }, h('a', { href: 'privacy.html' }, '개인정보 처리방침')));
}
function consent() {
  forget();
  const err = h('p', { class: 'error', role: 'alert' });
  const boxes = agreeBoxes(() => { err.textContent = ''; });
  put(h('h1', {}, '시작하기 전에 확인해 주세요'), boxes.el, err,
    btn('동의하고 시작하기', ev => busy(ev.currentTarget, err, async () => {
      if (!boxes.ok()) throw new Told('위의 두 항목을 확인하고 체크해 주세요.');
      await db.agree(); localStorage.setItem('diary-agreed', C.policyVersion); await start();
    })),
    btn('동의하지 않고 가입 취소하기', ev => busy(ev.currentTarget, err, async () => { await db.wipe(); login('가입을 취소하고 계정 정보를 지웠습니다.'); }), 'second'));
}

/* ---------- 일기 비밀번호 ---------- */
function pwFields() {
  const a = h('input', { type: 'password', id: 'pw1', autocomplete: 'new-password' });
  const b = h('input', { type: 'password', id: 'pw2', autocomplete: 'new-password' });
  return {
    el: h('div', { class: 'stack' },
      h('div', { class: 'tight' }, h('label', { for: 'pw1' }, '새 일기 비밀번호 (8자 이상)'), a),
      h('div', { class: 'tight' }, h('label', { for: 'pw2' }, '한 번 더'), b)),
    get() {
      if ([...a.value].length < 8) throw new Told('비밀번호는 8자 이상으로 정해 주세요.');
      if (a.value !== b.value) throw new Told('두 비밀번호가 서로 다릅니다.');
      return a.value;
    }
  };
}
function setup() {
  tabs.hidden = true;
  const err = h('p', { class: 'error', role: 'alert' }), f = pwFields();
  put(h('h1', {}, '일기 비밀번호를 정해 주세요'),
    h('p', {}, '일기를 열 때마다 쓰는 비밀번호입니다. 구글이나 카카오 비밀번호와 다르게 정해 주세요.'),
    f.el, err,
    btn('다음', ev => busy(ev.currentTarget, err, async () => {
      const pw = f.get(), raw = rand(32), rc = newRecovery();
      const v = { iter: ITER, ...await wrap(raw, pw, 'pw'), ...await wrap(raw, rc, 'rc') };
      try { await db.addVault(v); }
      catch (e) {
        // 다른 기기에서 먼저 정했다면 그 비밀번호를 씁니다. 덮어쓰지 않습니다.
        if (e.code === '23505') { S.vault = await db.vault(); return unlock('다른 기기에서 이미 비밀번호를 정하셨습니다. 그 비밀번호를 넣어 주세요.'); }
        throw e;
      }
      S.vault = v; S.raw = raw; S.key = await importKey(raw); S.entries = [];
      showRecovery(rc, () => go('list'));
    })));
}
function showRecovery(rc, next) {
  tabs.hidden = true; S.view = 'recovery';
  const err = h('p', { class: 'error', role: 'alert' });
  const box = h('input', { type: 'checkbox' });
  put(h('h1', {}, '복구 키를 꼭 보관해 주세요'),
    h('p', {}, '비밀번호를 잊었을 때 일기를 여는 유일한 방법입니다. 둘 다 잃으면 운영자도 일기를 되살릴 수 없습니다.'),
    h('div', { class: 'key' }, rc),
    btn('파일로 저장하기', () => save('비밀 칭찬 일기 복구 키.txt', `비밀 칭찬 일기 복구 키\r\n\r\n${rc}\r\n\r\n비밀번호를 잊었을 때 필요합니다. 다른 사람에게 보여 주지 마세요.\r\n`), 'second'),
    btn('복사하기', async () => { try { await navigator.clipboard.writeText(rc); toast('복구 키를 복사했습니다'); } catch { toast('글자를 길게 눌러 복사해 주세요'); } }, 'second'),
    h('p', { class: 'muted' }, '종이에 적어 두셔도 좋습니다. 이 화면을 나가면 같은 키를 다시 볼 수 없습니다.'),
    h('label', { class: 'check' }, box, h('span', {}, '복구 키를 안전한 곳에 보관했습니다')), err,
    btn('계속하기', () => { if (!box.checked) { err.textContent = '복구 키를 보관한 뒤 체크해 주세요.'; return; } next(); }));
}
async function enter(raw) {
  const key = await importKey(raw);
  S.raw = raw; S.key = key;
  const rows = await db.list();
  const out = await Promise.allSettled(rows.map(open));
  S.entries = out.filter(r => r.status === 'fulfilled').map(r => r.value);
  sortEntries();
  const bad = out.length - S.entries.length;
  if (bad) toast(`일기 ${bad}편을 열지 못했습니다`);
}
const sortEntries = () => S.entries.sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));
function unlock(msg) {
  S.view = 'unlock'; tabs.hidden = true;
  const err = h('p', { class: 'error', role: 'alert' }, msg || '');
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password' });
  const b = btn('일기장 열기', () => busy(b, err, async () => {
    const raw = await unwrap(S.vault, pw.value, 'pw');
    if (!raw) throw new Told('비밀번호가 맞지 않습니다. 다시 넣어 주세요.');
    await enter(raw); go(drafting() ? 'write' : 'list');
  }));
  pw.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) b.click(); });
  put(h('div', {}, h('p', { class: 'brand' }, '비밀 칭찬 일기'), h('h1', {}, '일기장이 잠겨 있습니다')),
    h('div', { class: 'tight' }, h('label', { for: 'pw' }, '일기 비밀번호'), pw), err, b,
    h('div', { class: 'center' }, link('비밀번호를 잊었어요', recover), link('로그아웃', signOut)));
  pw.focus({ preventScroll: true });
}
function recover() {
  const err = h('p', { class: 'error', role: 'alert' }), f = pwFields();
  const rc = h('input', { type: 'text', id: 'rc', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCD-EFGH-…' });
  put(h('h1', {}, '복구 키로 열기'), h('p', {}, '처음에 보관해 둔 복구 키를 넣고 새 비밀번호를 정해 주세요.'),
    h('div', { class: 'tight' }, h('label', { for: 'rc' }, '복구 키 24자'), rc), f.el, err,
    btn('비밀번호 바꾸고 열기', ev => busy(ev.currentTarget, err, async () => {
      const pw = f.get();
      const raw = await unwrap(S.vault, cleanRecovery(rc.value), 'rc');
      if (!raw) throw new Told('복구 키가 맞지 않습니다. 빠진 글자가 없는지 확인해 주세요.');
      const v = await wrap(raw, pw, 'pw');
      await db.setVault(v); Object.assign(S.vault, v);
      await enter(raw); toast('새 비밀번호로 바꿨습니다'); go(drafting() ? 'write' : 'list');
    })),
    link('돌아가기', () => unlock()),
    h('p', { class: 'muted' }, '복구 키도 없다면 지난 일기는 열 수 없습니다. 새로 시작하려면 아래에서 탈퇴한 뒤 다시 가입해 주세요.'),
    link('일기를 모두 지우고 탈퇴하기', leave, 'danger'));
}

/* ---------- 화면 이동 ---------- */
function menu(view) {
  const items = h('nav', { id: 'menu', 'aria-label': '메뉴', hidden: true }, [['list', '내 일기'], ['settings', '설정']].map(([v, t]) =>
    h('button', { type: 'button', 'aria-current': (view === 'settings') === (v === 'settings') ? 'page' : null, onclick: () => { go(v); document.getElementById('menubtn').focus({ preventScroll: true }); } }, t)));
  const b = h('button', { type: 'button', id: 'menubtn', 'aria-label': '메뉴', 'aria-expanded': 'false', 'aria-controls': 'menu', onclick: () => openMenu(items.hidden) },
    h('i'), h('i'), h('i'));
  return h('div', { class: 'bar' }, h('span', {}, '비밀 칭찬 일기'), b, items);
}
function openMenu(on) {
  const m = document.getElementById('menu'), b = document.getElementById('menubtn');
  if (!m) return;
  m.hidden = !on; b.setAttribute('aria-expanded', String(on));
}
document.addEventListener('click', e => { if (!e.target.closest('.bar')) openMenu(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.getElementById('menu')?.hidden === false) { openMenu(false); document.getElementById('menubtn').focus(); }
});
function go(view) {
  S.view = view; tabs.hidden = false;
  tabs.replaceChildren(menu(view));
  ({ write, list, settings })[view]();
}
const RULES = [
  ['부모님 ', '모르게', ' 적는다'],
  ['부모님을 ', '세심하게 관찰', '하여 칭찬한다'],
  ['칭찬 내용이 반복되지 않게 ', '다양하게', ' 칭찬한다'],
  ['마음을 ', '자연스럽게', ' 표현한다']
];
function rules(always) {
  const d = h('details', { class: 'rules', open: always || localStorage.getItem('diary-rules') !== 'closed' },
    h('summary', {}, '쉿! 비밀이야 칭찬일기 규칙'),
    h('ol', {}, RULES.map(([a, b, c]) => h('li', {}, a, h('strong', {}, b), c))));
  if (!always) d.addEventListener('toggle', () => localStorage.setItem('diary-rules', d.open ? 'open' : 'closed'));
  return d;
}
const people = () => [...new Set(S.entries.map(e => e.who))];
const QS = [['situation', '칭찬의 상황'], ['words', '칭찬한 말'], ['reaction', '부모님의 반응'], ['feeling', '오늘 칭찬 활동에 대한 나의 소감']];
const blank = () => ({ id: null, date: today(), who: '', situation: '', words: '', reaction: '', feeling: '' });
const isEmpty = d => !d.who && !QS.some(([k]) => d[k]);
const drafting = () => !!S.draft && !isEmpty(S.draft);
function write() {
  if (!S.draft || (!S.draft.id && isEmpty(S.draft))) S.draft = blank();
  const d = S.draft, err = h('p', { class: 'error', role: 'alert' });
  if (!d.id) d.date = today();
  const who = h('input', { type: 'text', id: 'who', maxlength: 30, value: d.who, autocomplete: 'off', placeholder: '예: 엄마, 아빠, 할머니', oninput: () => { d.who = who.value; } });
  const names = people().slice(0, 6);
  const rows = QS.map(([k, q]) => {
    const t = h('textarea', { id: k, rows: 2, maxlength: 1000, value: d[k], oninput: () => { d[k] = t.value; fit(); } });
    const fit = () => { t.style.height = 'auto'; t.style.height = Math.max(80, t.scrollHeight) + 'px'; };
    requestAnimationFrame(fit);
    return h('div', { class: 'q' }, h('label', { for: k }, q), t);
  });
  put(h('div', {}, d.id && h('p', { class: 'brand' }, '칭찬 고치기'), h('h1', {}, niceDate(d.date))),
    h('div', { class: 'card' }, h('div', { class: 'q' }, h('label', { for: 'who' }, '칭찬할 분'), who,
      names.length > 0 && h('div', { class: 'chips' }, names.map(n => h('button', { type: 'button', class: 'chip', onclick: () => { who.value = d.who = n; } }, n)))),
      rows), err,
    btn(d.id ? '고친 내용 저장하기' : '저장하기', ev => busy(ev.currentTarget, err, async () => {
      const body = { who: d.who.trim(), date: d.date };
      for (const [k] of QS) body[k] = d[k].trim();
      if (!body.who) throw new Told('칭찬할 분을 적어 주세요.');
      if (!QS.some(([k]) => body[k])) throw new Told('네 칸 가운데 한 칸은 적어 주세요.');
      const id = d.id || crypto.randomUUID(), box = await seal(id, body);
      const row = d.id ? await db.edit(id, box) : await db.add(id, box);
      S.entries = S.entries.filter(e => e.id !== id);
      S.entries.push({ id, at: row.created_at, ...body }); sortEntries();
      S.draft = null; go('list'); toast('저장했습니다');
      document.getElementById('e-' + id)?.scrollIntoView({ block: 'center' });
    })),
    d.id ? link('고치지 않고 돌아가기', () => { S.draft = null; go('list'); }) : link('돌아가기', () => go('list')),
    h('p', { class: 'muted center' }, '나만 볼 수 있습니다. 운영자도 읽을 수 없습니다.'));
}
const isAsc = () => localStorage.getItem('diary-order') !== 'desc';
function list() {
  const asc = isAsc(), shown = asc ? [...S.entries].reverse() : S.entries;
  const order = (on, text) => h('button', { type: 'button', 'aria-pressed': String(asc === on), onclick: () => {
    const y = window.scrollY; localStorage.setItem('diary-order', on ? 'asc' : 'desc'); list(); window.scrollTo(0, y);
  } }, text);
  put(h('h1', {}, '내 일기'), rules(false),
    btn(drafting() ? '쓰던 일기 이어 쓰기' : '새 일기 쓰기', () => go('write')),
    S.entries.length ? h('div', { class: 'orderbar' }, h('p', { class: 'muted' }, `지금까지 ${S.entries.length}편`),
      h('div', { class: 'order', role: 'group', 'aria-label': '날짜 순서' }, order(true, '오름차순'), order(false, '내림차순')))
      : h('p', { class: 'muted center' }, '아직 쓴 일기가 없습니다. 일기를 쓰면 여기에 날짜순으로 모입니다.'),
    shown.map(e => h('article', { class: 'card entry', id: 'e-' + e.id },
      h('h2', {}, h('span', {}, niceDate(e.date)), e.who),
      QS.filter(([k]) => e[k]).map(([k, q]) => h('div', { class: 'q' }, h('b', {}, q), h('p', {}, e[k]))),
      h('div', { class: 'acts' },
        link('고치기', async () => {
          if (S.draft && !S.draft.id && !isEmpty(S.draft) && !await dialog([h('p', {}, '쓰던 새 일기가 있습니다. 지우고 이 일기를 고칠까요?')], [['지우고 고치기', true], ['그만두기', false, 'second']])) return;
          S.draft = blank(); for (const k in S.draft) S.draft[k] = e[k] || ''; go('write');
        }),
        link('지우기', async () => {
          if (!await dialog([h('h2', {}, '이 일기를 지울까요?'), h('p', {}, '지우면 되돌릴 수 없습니다.')], [['지우기', true], ['그만두기', false, 'second']])) return;
          try {
            await db.remove(e.id); S.entries = S.entries.filter(x => x.id !== e.id);
            if (S.draft?.id === e.id) S.draft = null;
            list(); toast('지웠습니다');
          } catch (x) { toast(say(x)); }
        }, 'danger')))));
}

/* ---------- 설정 ---------- */
function settings() {
  const T = window.DIARY_THEME;
  const colors = h('div', { class: 'colors', role: 'group', 'aria-labelledby': 'clabel' }, T.COLORS.map(([id, name]) =>
    h('button', { type: 'button', class: 'color', 'data-color': id, 'aria-pressed': String(T.get() === id), onclick: ev => {
      T.set(id);
      for (const b of colors.children) b.setAttribute('aria-pressed', String(b === ev.currentTarget));
    } }, h('i', { 'aria-hidden': 'true' }), name)));
  put(h('h1', {}, '설정'),
    h('div', { class: 'card' }, h('div', { class: 'q' }, h('b', { id: 'clabel' }, '색상'), colors)),
    btn('일기장 잠그기', () => { lock(); }, 'second'),
    btn('일기 비밀번호 바꾸기', changePw, 'second'),
    btn('복구 키 새로 받기', async () => {
      if (!await dialog([h('h2', {}, '새 복구 키를 받을까요?'), h('p', {}, '예전 복구 키는 더 이상 쓸 수 없게 됩니다.')], [['새로 받기', true], ['그만두기', false, 'second']])) return;
      try {
        const rc = newRecovery(), v = await wrap(S.raw, rc, 'rc');
        await db.setVault(v); Object.assign(S.vault, v); showRecovery(rc, () => go('settings'));
      } catch (e) { toast(say(e)); }
    }, 'second'),
    btn('내 일기 내려받기', async () => {
      if (!S.entries.length) return toast('아직 쓴 일기가 없습니다');
      if (!await dialog([h('h2', {}, '일기를 파일로 내려받을까요?'), h('p', {}, '내려받은 파일은 잠겨 있지 않아 누구나 열어 볼 수 있습니다. 안전한 곳에 보관해 주세요.')], [['내려받기', true], ['그만두기', false, 'second']])) return;
      save('비밀 칭찬 일기.txt', [...S.entries].reverse().map(e => [`${e.date}  ${e.who}`, ...QS.filter(([k]) => e[k]).map(([k, q]) => `${q}\n${e[k]}`)].join('\n')).join('\n\n----------\n\n').replace(/\r?\n/g, '\r\n'));
    }, 'second'),
    h('div', { id: 'admin' }),
    h('div', { class: 'center' }, h('a', { href: 'privacy.html' }, '개인정보 처리방침')),
    h('div', { class: 'center' }, link('로그아웃', signOut), link('탈퇴하기', leave, 'danger')));
  db.stats().then(s => {
    const slot = document.getElementById('admin');
    if (s && slot) slot.replaceChildren(btn('운영자 현황 보기', () => admin(s), 'second'));
  }).catch(() => {});
}
function admin(s) {
  put(h('div', { class: 'tight' }, h('span', { class: 'brand' }, '운영자 전용'), h('h1', {}, `오늘 ${s.days[0].writers}명이 썼습니다`)),
    h('div', { class: 'card filters' },
      h('div', {}, h('p', { class: 'muted' }, '전체 가입자'), h('p', { class: 'big' }, s.members + '명')),
      h('div', {}, h('p', { class: 'muted' }, '쓴 일기'), h('p', { class: 'big' }, s.entries + '편'))),
    h('h2', {}, '날짜별 쓴 사람'),
    h('div', { class: 'card' }, h('div', {}, s.days.map(d => h('div', { class: 'stat' }, h('span', {}, niceDate(d.day)), h('b', {}, d.writers + '명'))))),
    h('p', { class: 'muted' }, '일기 내용과 칭찬한 분의 이름은 잠겨 있어 운영자도 볼 수 없습니다.'),
    btn('설정으로 돌아가기', () => go('settings'), 'second'));
}
function changePw() {
  const err = h('p', { class: 'error', role: 'alert' }), f = pwFields();
  const cur = h('input', { type: 'password', id: 'cur', autocomplete: 'current-password' });
  put(h('h1', {}, '일기 비밀번호 바꾸기'), h('div', { class: 'tight' }, h('label', { for: 'cur' }, '지금 비밀번호'), cur), f.el, err,
    btn('바꾸기', ev => busy(ev.currentTarget, err, async () => {
      const pw = f.get();
      if (!await unwrap(S.vault, cur.value, 'pw')) throw new Told('지금 비밀번호가 맞지 않습니다.');
      const v = await wrap(S.raw, pw, 'pw');
      await db.setVault(v); Object.assign(S.vault, v); go('settings'); toast('비밀번호를 바꿨습니다');
    })), btn('그만두기', () => go('settings'), 'second'));
}
function lock() { const d = S.draft; forget(); S.draft = d; document.querySelectorAll('dialog').forEach(x => x.close()); unlock(); }
async function signOut() {
  S.draft = null;
  try { await db.signOut(); } finally { login(); }
}
async function leave() {
  if (!await dialog([h('h2', {}, '정말 탈퇴할까요?'), h('p', {}, '계정과 모든 일기가 바로 지워지고 되살릴 수 없습니다. 남기고 싶은 일기는 먼저 내려받아 주세요.')], [['모두 지우고 탈퇴하기', true], ['그만두기', false, 'second']])) return;
  try { await db.wipe(); S.draft = null; localStorage.removeItem('diary-agreed'); login('탈퇴했습니다. 일기를 모두 지웠습니다.'); }
  catch (e) { toast(say(e)); }
}

/* ---------- 5분 넘게 자리를 비우면 잠금 ---------- */
let away = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) away = Date.now();
  else if (S.key && S.view !== 'recovery' && away && Date.now() - away > LOCK_MS) lock();
});
window.addEventListener('beforeunload', e => { if (S.draft && !isEmpty(S.draft)) e.preventDefault(); });

document.getElementById('demo').hidden = !DEMO;
if (/KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|\bLine\//i.test(navigator.userAgent)) { inApp(); return; }
if (!window.crypto?.subtle) { put(h('h1', {}, '이 브라우저에서는 열 수 없어요'), h('p', {}, '주소가 https로 시작하는지 확인하고, 최신 크롬이나 사파리로 열어 주세요.')); return; }
db = DEMO ? local() : remote();
db.onOut(() => { if (S.uid) login('로그아웃되었습니다.'); });
const q = new URLSearchParams(location.search);
if (q.has('error') || /[#&]error=/.test(location.hash)) {
  history.replaceState(null, '', location.pathname);
  login('로그인을 마치지 못했습니다. 다시 눌러 주세요.');
} else start();
})();
