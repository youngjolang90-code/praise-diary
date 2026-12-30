(() => {
'use strict';
const C = window.DIARY_CONFIG || {};
const DEMO = !C.url || !C.key;
const LOCK_MS = 5 * 60 * 1000;
const app = document.getElementById('app'), tabs = document.getElementById('tabs'), side = document.getElementById('side'), scrim = document.getElementById('scrim');
const POLICY = '2026-12-31', DOMAIN = '@id.gjyouthgroup.com';
const INAPP = /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|\bLine\//i.test(navigator.userAgent);
const S = { uid: null, id: null, legacy: false, vault: null, raw: null, key: null, entries: [], view: '', draft: null, day: null, me: null, meErr: false };
const MAX_PHOTOS = 4;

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
function svg(d, box = 24) {
  const ns = 'http://www.w3.org/2000/svg', el = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  el.setAttribute('viewBox', `0 0 ${box} ${box}`); el.setAttribute('aria-hidden', 'true');
  p.setAttribute('d', d); el.append(p); return el;
}
const ICON = {
  days: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8 13h3M8 16h8',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 20c1-4 4-6 8-6s7 2 8 6'
};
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
  if (/bucket not found|profile_cards/i.test(m)) return '사진과 프로필 기능이 아직 준비되지 않았습니다. 운영자에게 알려 주세요.';
  if (m.includes('daily_limit')) return '하루에 50편까지 쓸 수 있습니다. 내일 다시 써 주세요.';
  if (/invalid login credentials/i.test(m)) return '아이디나 비밀번호가 맞지 않습니다.';
  if (/already (been )?registered|already exists|id_taken/i.test(m)) return '이미 있는 아이디입니다. 다른 아이디로 정해 주세요.';
  if (/rate limit|too many/i.test(m)) return '짧은 시간에 여러 번 시도했습니다. 몇 분 뒤 다시 해 주세요.';
  if (/not allowed for this instance|signups.*disabled|logins are disabled|could not find the function/i.test(m)) return '아직 가입을 받을 준비가 되지 않았습니다. 운영자에게 알려 주세요.';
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
const goodDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= '1900-01-01' && s <= today();
function save(name, data) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob(['\ufeff' + data], { type: 'text/plain;charset=utf-8' }));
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
// 서버에는 비밀번호나 복구 키 대신, 되돌릴 수 없게 바꾼 값만 보냅니다.
async function secretFor(kind, id, text) {
  const base = await crypto.subtle.importKey('raw', enc.encode(text.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`praise-diary|${kind}|${id}`), iterations: ITER }, base, 256));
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
// 사진 파일: 앞 12바이트는 iv, 나머지는 암호문
async function sealPhoto(id, bytes) {
  const iv = rand(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(S.uid + ':photo:' + id) }, S.key, bytes));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
const openPhoto = async (id, buf, key) => new Uint8Array(await crypto.subtle.decrypt(
  { name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: enc.encode(S.uid + ':photo:' + id) }, key, buf.slice(12)));

/* ---------- 사진 ---------- */
// 크기와 화질을 자동으로 줄입니다. 다시 그리는 과정에서 촬영 위치 같은 숨은 정보도 빠집니다.
async function shrink(file, { side: max, limit, square }) {
  if (file.size > 60e6) throw new Told('사진이 너무 큽니다. 다른 사진을 골라 주세요.');
  const url = URL.createObjectURL(file), img = new Image();
  try { img.src = url; await img.decode(); }
  catch { throw new Told('이 사진은 열 수 없습니다. JPG나 PNG 사진으로 골라 주세요.'); }
  finally { URL.revokeObjectURL(url); }
  const W = img.naturalWidth, H = img.naturalHeight, cut = Math.min(W, H);
  const sw = square ? cut : W, sh = square ? cut : H;
  let scale = Math.min(1, max / Math.max(sw, sh));
  for (let round = 0; round < 6; round++, scale *= 0.8) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * scale)); c.height = Math.max(1, Math.round(sh * scale));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.72, 0.62]) {
      const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q));
      if (blob && blob.size <= limit) return { bytes: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
    }
  }
  throw new Told('사진 용량을 줄이지 못했습니다. 다른 사진을 골라 주세요.');
}
const urls = new Map(), blobs = new Map();
async function photoUrl(p) {
  if (urls.has(p.id)) return urls.get(p.id);
  const key = S.key, bytes = p.bytes || await openPhoto(p.id, await db.getPhoto(p.id), key);
  if (S.key !== key) throw new Error('locked');
  if (!urls.has(p.id)) {
    const blob = new Blob([bytes], { type: 'image/jpeg' });
    blobs.set(p.id, blob); urls.set(p.id, URL.createObjectURL(blob));
  }
  return urls.get(p.id);
}
const watcher = new IntersectionObserver(es => {
  for (const e of es) if (e.isIntersecting) { watcher.unobserve(e.target); e.target.load(); }
}, { rootMargin: '400px' });
function photoBox(p, alt, onclick) {
  const img = h('img', { alt: '' }), box = h('button', { type: 'button', class: 'photo', 'aria-label': alt }, img);
  let ok = false;
  box.load = async () => {
    try { img.src = await photoUrl(p); ok = true; box.classList.remove('bad'); }
    catch (e) { if (e.message !== 'locked') { box.classList.add('bad'); console.error(e.message || e); } }
  };
  box.addEventListener('click', () => ok ? onclick() : box.load());
  watcher.observe(box);
  return box;
}
async function viewPhoto(p, name) {
  const url = await photoUrl(p);
  if (await dialog([h('img', { class: 'big-photo', src: url, alt: name })], [['닫기', false], ['사진 저장하기', true, 'second']]))
    save(name + '.jpg', blobs.get(p.id));
}

const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 헷갈리는 I O 0 1 제외, 32자
const newRecovery = () => [...rand(24)].map(b => ABC[b & 31]).join('').match(/.{4}/g).join('-');
const cleanRecovery = s => (s.toUpperCase().match(/[A-Z0-9]/g) || []).join('').match(/.{1,4}/g)?.join('-') || '';

/* ---------- 저장소: Supabase 또는 시험 모드 ---------- */
function remote() {
  const sb = window.supabase.createClient(C.url, C.key, { auth: { flowType: 'pkce' } });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  const who = u => u ? { uid: u.id, id: u.email?.endsWith(DOMAIN) ? u.email.slice(0, -DOMAIN.length) : null } : null;
  return {
    async session() { return who(ok(await sb.auth.getSession()).session?.user); },
    async signUp(id, secret) {
      const { user, session } = ok(await sb.auth.signUp({ email: id + DOMAIN, password: secret }));
      if (!session) throw new Error('signups disabled');
      return who(user);
    },
    async logIn(id, secret) { return who(ok(await sb.auth.signInWithPassword({ email: id + DOMAIN, password: secret })).user); },
    async signIn(provider) {
      ok(await sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname } }));
    },
    async signOut() { await sb.auth.signOut({ scope: 'local' }); },
    onOut(fn) { sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') setTimeout(fn, 0); }); },
    async profile() { return ok(await sb.from('profiles').select('user_id').eq('user_id', S.uid).maybeSingle()); },
    async register() { ok(await sb.from('profiles').insert({ user_id: S.uid, policy_version: POLICY })); },
    async vault() { return ok(await sb.from('vaults').select('*').eq('user_id', S.uid).maybeSingle()); },
    async addVault(v, proof) { ok(await sb.rpc('create_vault', { v, p_proof: proof })); },
    async changePw(old, next, v) { ok(await sb.rpc('change_password', { p_old: old, p_new: next, v })); },
    async changeRc(v, proof) { ok(await sb.rpc('change_recovery', { v, p_proof: proof })); },
    async claim(id, secret, v, proof) { ok(await sb.rpc('claim_id', { p_id: id, p_new: secret, v, p_proof: proof })); },
    async openRc(id, proof) { return ok(await sb.rpc('recovery_open', { p_id: id, p_proof: proof })); },
    async resetPw(id, proof, secret, v) { return ok(await sb.rpc('recovery_reset', { p_id: id, p_proof: proof, p_new: secret, v })); },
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
    async card() { return ok(await sb.from('profile_cards').select('iv,ct').eq('user_id', S.uid).maybeSingle()); },
    async setCard(c) {
      if (!ok(await sb.from('profile_cards').update(c).eq('user_id', S.uid).select('user_id')).length)
        ok(await sb.from('profile_cards').insert({ user_id: S.uid, ...c }));
    },
    async putPhoto(id, bytes) {
      const { error } = await sb.storage.from('photos').upload(S.uid + '/' + id, bytes.buffer, { contentType: 'application/octet-stream' });
      if (error && /row-level security/i.test(error.message)) throw new Told('사진은 한 사람이 300장까지 넣을 수 있습니다. 지난 사진을 지운 뒤 다시 넣어 주세요.');
      if (error) throw error;
    },
    async getPhoto(id) { return new Uint8Array(await ok(await sb.storage.from('photos').download(S.uid + '/' + id)).arrayBuffer()); },
    async dropPhotos(ids) { if (ids.length) ok(await sb.storage.from('photos').remove(ids.map(id => S.uid + '/' + id))); },
    async wipe() {
      // 사진 파일은 계정과 따로 보관되므로 먼저 지웁니다. 다 지우지 못하면 탈퇴를 멈춥니다.
      for (let i = 0; i < 20; i++) {
        const { data, error } = await sb.storage.from('photos').list(S.uid, { limit: 100 });
        if (error && /bucket not found/i.test(error.message)) break;
        if (error) throw error;
        if (!data.length) break;
        await this.dropPhotos(data.map(f => f.name));
      }
      ok(await sb.rpc('delete_my_account')); await sb.auth.signOut({ scope: 'local' }); },
    async stats() { return ok(await sb.rpc('admin_stats')); }
  };
}
function local() {
  const K = 'diary-demo2';
  const get = () => JSON.parse(localStorage.getItem(K) || '{"in":false,"entries":[]}');
  const set = fn => { const d = get(); const r = fn(d); localStorage.setItem(K, JSON.stringify(d)); return r; };
  return {
    async session() { const d = get(); return d.in ? { uid: 'demo', id: d.id } : null; },
    async signUp(id, secret) {
      if (get().id) throw new Told(get().id === id ? '이미 있는 아이디입니다. 다른 아이디로 정해 주세요.' : '시험 모드에서는 계정을 하나만 만들 수 있습니다.');
      set(d => { d.id = id; d.secret = secret; d.in = true; }); return { uid: 'demo', id };
    },
    async logIn(id, secret) {
      const d = get(); if (!d.id || d.id !== id || d.secret !== secret) throw new Error('Invalid login credentials');
      set(d => { d.in = true; }); return { uid: 'demo', id };
    },
    async signOut() { set(d => { d.in = false; }); },
    onOut() {},
    async profile() { return get().agreed ? {} : null; },
    async register() { set(d => { d.agreed = true; }); },
    async vault() { return get().vault || null; },
    async addVault(v, proof) { set(d => { d.vault = v; d.proof = proof; }); },
    async changePw(old, next, v) { set(d => { if (d.secret !== old) throw new Error('wrong_password'); d.secret = next; Object.assign(d.vault, v); }); },
    async changeRc(v, proof) { set(d => { Object.assign(d.vault, v); d.proof = proof; }); },
    async openRc(id, proof) { const d = get(); return d.id === id && d.proof === proof ? { uid: 'demo', ...d.vault } : null; },
    async resetPw(id, proof, secret, v) { return set(d => { if (d.id !== id || d.proof !== proof) return false; d.secret = secret; d.in = false; Object.assign(d.vault, v); return true; }); },
    async list() { return get().entries; },
    async add(id, e) { return set(d => { const r = { id, ...e, created_at: new Date().toISOString() }; d.entries.unshift(r); return r; }); },
    async edit(id, e) { return set(d => Object.assign(d.entries.find(x => x.id === id), e)); },
    async remove(id) { set(d => { d.entries = d.entries.filter(x => x.id !== id); }); },
    async card() { return get().card || null; },
    async setCard(c) { set(d => { d.card = c; }); },
    async putPhoto(id, bytes) {
      try { localStorage.setItem(K + ':' + id, b64(bytes)); }
      catch { throw new Told('시험 모드에서는 사진을 몇 장만 넣을 수 있습니다.'); }
    },
    async getPhoto(id) { return un64(localStorage.getItem(K + ':' + id) || ''); },
    async dropPhotos(ids) { for (const id of ids) localStorage.removeItem(K + ':' + id); },
    async wipe() { for (const k of Object.keys(localStorage)) if (k.startsWith(K)) localStorage.removeItem(k); },
    async stats() { return null; }
  };
}
let db;

/* ---------- 시작 ---------- */
function frame(on) {
  tabs.hidden = !on; side.hidden = !on;
  document.body.classList.toggle('with-side', on);
  openSide(false);
}
function forget() {
  S.raw = S.key = S.me = S.day = null; S.entries = []; S.meErr = false;
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear(); blobs.clear(); side.replaceChildren(); frame(false);
}
const setWho = w => { S.uid = w?.uid || null; S.id = w?.id || null; S.legacy = !!w && !w.id; };
async function start() {
  try {
    setWho(await db.session());
    if (!S.uid) return login();
    if (!await db.profile()) { if (S.legacy) return signOut(); await db.register(); }
    S.vault = await db.vault();
    if (S.vault) unlock(); else if (S.legacy) await signOut(); else finish();
  } catch (e) {
    put(h('h1', {}, '일기장을 열지 못했어요'), h('p', {}, say(e)), btn('다시 열기', start));
  }
}
function inApp() {
  const kakao = /KAKAOTALK/i.test(navigator.userAgent);
  put(h('h1', {}, '크롬이나 사파리로 열어 주세요'),
    h('p', {}, '다른 앱 안에서는 구글 로그인이 되지 않습니다.'),
    kakao && btn('기본 브라우저로 열기', () => { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href); }),
    btn('주소 복사하기', async () => {
      try { await navigator.clipboard.writeText(location.href); toast('주소를 복사했습니다'); }
      catch { toast('주소를 길게 눌러 복사해 주세요'); }
    }, 'second'),
    h('p', { class: 'center' }, location.origin + location.pathname),
    h('p', { class: 'muted' }, '버튼이 되지 않으면 화면의 메뉴(점 세 개)에서 "다른 브라우저로 열기"를 누르거나, 복사한 주소를 크롬이나 사파리에 붙여넣어 주세요.'));
}
function field(id, text, props, hint) {
  const input = h('input', { type: 'text', id, ...props });
  return { input, el: h('div', { class: 'tight' }, h('label', { for: id }, text), input, hint && h('p', { class: 'muted' }, hint)) };
}
const idField = (value, isNew) => field('uid', '아이디', { value: value || '', maxlength: 20, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', inputmode: 'email' }, isNew && '영어 소문자, 숫자, 밑줄(_)로 4~20자');
const cleanId = f => f.input.value.trim().toLowerCase();
function newId(f) {
  const id = cleanId(f);
  if (!/^[a-z0-9_]{4,20}$/.test(id)) throw new Told('아이디는 영어 소문자, 숫자, 밑줄(_)로 4~20자로 정해 주세요.');
  return id;
}
const onEnter = (input, b) => input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) b.click(); });
const home = () => go(drafting() ? 'write' : 'list');

function login(msg) {
  forget(); setWho(null); S.vault = null; S.view = 'login';
  const err = h('p', { class: 'error', role: 'alert' }, msg || '');
  const id = idField(localStorage.getItem('diary-id')), pw = field('pw', '비밀번호', { type: 'password', autocomplete: 'current-password' });
  const b = btn('로그인', () => busy(b, err, async () => {
    const name = cleanId(id);
    if (!name || !pw.input.value) throw new Told('아이디와 비밀번호를 넣어 주세요.');
    if (!/^[a-z0-9_]{4,20}$/.test(name)) throw new Told('아이디나 비밀번호가 맞지 않습니다.');
    setWho(await db.logIn(name, await secretFor('login', name, pw.input.value)));
    localStorage.setItem('diary-id', name);
    if (!await db.profile()) await db.register();
    S.vault = await db.vault();
    if (!S.vault) return makeVault(pw.input.value);
    const raw = await unwrap(S.vault, pw.input.value, 'pw');
    if (!raw) throw new Told('일기를 여는 열쇠가 맞지 않습니다. "비밀번호를 잊었어요"에서 복구 키로 열어 주세요.');
    await enter(raw); home();
  }));
  onEnter(id.input, b); onEnter(pw.input, b);
  put(h('div', { class: 'tight' }, h('h1', {}, '비밀 칭찬 일기'), h('p', {}, '내가 쓴 일기는 나만 볼 수 있습니다.')),
    rules(true), id.el, pw.el, err,
    h('div', { class: 'tight' }, b, btn('처음이에요, 계정 만들기', () => signup(), 'second')),
    h('div', { class: 'center' }, link('비밀번호를 잊었어요', () => recover(cleanId(id))),
      C.google && !DEMO && link('구글로 쓰던 일기 이어 쓰기', async () => {
        if (INAPP) return inApp();
        try { await db.signIn('google'); } catch (e) { err.textContent = say(e); }
      })),
    h('p', { class: 'center' }, h('a', { href: 'privacy.html' }, '개인정보 처리방침')));
}
function signup() {
  S.view = 'signup';
  const err = h('p', { class: 'error', role: 'alert' }), id = idField('', true), f = pwFields('비밀번호');
  put(h('div', { class: 'tight' }, h('h1', {}, '계정 만들기'), h('p', {}, '이메일이나 전화번호는 받지 않습니다.')),
    id.el, f.el, err,
    btn('계정 만들기', ev => busy(ev.currentTarget, err, async () => {
      const name = newId(id), pw = f.get(name);
      setWho(await db.signUp(name, await secretFor('login', name, pw)));
      localStorage.setItem('diary-id', name);
      await db.register(); await makeVault(pw);
    })),
    h('div', { class: 'center' }, link('이미 계정이 있어요', () => login())),
    h('p', { class: 'center' }, h('a', { href: 'privacy.html' }, '개인정보 처리방침')));
}
/* ---------- 비밀번호 ---------- */
function pwFields(text) {
  const a = field('pw1', text + ' (8자 이상)', { type: 'password', autocomplete: 'new-password' }), b = field('pw2', text + ' 한 번 더', { type: 'password', autocomplete: 'new-password' });
  return {
    el: h('div', { class: 'stack' }, a.el, b.el),
    get(id) {
      if ([...a.input.value].length < 8) throw new Told('비밀번호는 8자 이상으로 정해 주세요.');
      if (id && a.input.value.toLowerCase() === id) throw new Told('비밀번호를 아이디와 다르게 정해 주세요.');
      if (a.input.value !== b.input.value) throw new Told('두 비밀번호가 서로 다릅니다.');
      return a.input.value;
    }
  };
}
// 새 일기 열쇠를 만들어 비밀번호와 복구 키로 각각 잠급니다.
async function makeVault(pw) {
  S.vault = null;
  const raw = rand(32), rc = newRecovery();
  const v = { iter: ITER, ...await wrap(raw, pw, 'pw'), ...await wrap(raw, rc, 'rc') };
  try { await db.addVault(v, await secretFor('recovery', S.id, rc)); }
  catch (e) {
    if (e.code === '23505') { S.vault = await db.vault(); return unlock(); } // 다른 기기에서 먼저 만든 경우. 덮어쓰지 않습니다.
    throw e;
  }
  S.vault = v; S.raw = raw; S.key = await importKey(raw); S.entries = [];
  showRecovery(rc, () => go('list'));
}
// 가입 도중 끊겼을 때 이어서 마치기
function finish() {
  frame(false); S.view = 'finish';
  const err = h('p', { class: 'error', role: 'alert' }), pw = field('pw', '비밀번호', { type: 'password', autocomplete: 'current-password' });
  const b = btn('이어서 만들기', () => busy(b, err, async () => {
    await db.logIn(S.id, await secretFor('login', S.id, pw.input.value)); await makeVault(pw.input.value);
  }));
  onEnter(pw.input, b);
  put(h('h1', {}, '가입을 마저 해 주세요'), h('p', {}, `${S.id} 계정의 비밀번호를 한 번 더 넣어 주세요.`), pw.el, err, b, h('div', { class: 'center' }, link('로그아웃', signOut)));
}
// 구글로 쓰던 일기장에 아이디 붙이기. 일기와 사진은 그대로 이어집니다.
function claim(raw, pw) {
  frame(false); S.view = 'recovery';
  const err = h('p', { class: 'error', role: 'alert' }), id = idField('', true);
  put(h('h1', {}, '새로 쓸 아이디를 정해 주세요'),
    h('p', {}, `이제 구글 대신 아이디로 로그인합니다. 지금까지 쓴 일기 ${S.entries.length}편은 그대로 이어집니다.`),
    id.el, h('p', { class: 'muted' }, '비밀번호는 방금 넣은 일기 비밀번호를 그대로 씁니다. 구글에서 받은 이메일, 이름, 사진 정보는 지웁니다.'), err,
    btn('이 아이디로 바꾸기', ev => busy(ev.currentTarget, err, async () => {
      const name = newId(id), rc = newRecovery();
      const v = { ...await wrap(raw, pw, 'pw'), ...await wrap(raw, rc, 'rc') };
      await db.claim(name, await secretFor('login', name, pw), v, await secretFor('recovery', name, rc));
      Object.assign(S.vault, v); S.id = name; S.legacy = false; localStorage.setItem('diary-id', name);
      await db.logIn(name, await secretFor('login', name, pw)).catch(e => console.error(e.message || e));
      showRecovery(rc, () => { go('list'); toast('이제 아이디로 로그인하시면 됩니다'); });
    })));
}
function showRecovery(rc, next) {
  frame(false); S.view = 'recovery';
  const err = h('p', { class: 'error', role: 'alert' });
  const box = h('input', { type: 'checkbox' });
  put(h('h1', {}, '복구 키를 꼭 보관해 주세요'),
    h('p', {}, '비밀번호를 잊었을 때 일기를 여는 유일한 방법입니다. 둘 다 잃으면 운영자도 일기를 되살릴 수 없습니다.'),
    h('div', { class: 'tight' }, h('p', { class: 'muted center' }, `아이디: ${S.id}`), h('div', { class: 'key' }, rc)),
    INAPP && h('p', {}, '지금 화면에서는 파일 저장이 안 될 수 있습니다. 복사하거나 종이에 적어 두세요.'),
    btn('파일로 저장하기', () => save('비밀 칭찬 일기 복구 키.txt', `비밀 칭찬 일기 복구 키\r\n\r\n아이디: ${S.id}\r\n복구 키: ${rc}\r\n\r\n비밀번호를 잊었을 때 필요합니다. 다른 사람에게 보여 주지 마세요.\r\n`), 'second'),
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
  await loadMe();
  const bad = out.length - S.entries.length;
  if (bad) toast(`일기 ${bad}편을 열지 못했습니다`);
}
async function loadMe() {
  try { const c = await db.card(); S.me = c ? await open({ id: 'card', ...c }) : null; S.meErr = false; }
  catch (e) { S.me = null; S.meErr = true; console.error(e.message || e); }
}
const sortEntries = () => S.entries.sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));
function unlock(msg) {
  S.view = 'unlock'; frame(false);
  const err = h('p', { class: 'error', role: 'alert' }, typeof msg === 'string' ? msg : '');
  const pw = field('pw', S.legacy ? '일기 비밀번호' : '비밀번호', { type: 'password', autocomplete: 'current-password' });
  const b = btn('일기장 열기', () => busy(b, err, async () => {
    const raw = await unwrap(S.vault, pw.input.value, 'pw');
    if (!raw) throw new Told('비밀번호가 맞지 않습니다. 다시 넣어 주세요.');
    await enter(raw);
    S.legacy ? claim(raw, pw.input.value) : home();
  }));
  onEnter(pw.input, b);
  put(h('div', {}, h('p', { class: 'brand' }, S.id ? `${S.id}님의 일기장` : '비밀 칭찬 일기'), h('h1', {}, '일기장이 잠겨 있습니다')),
    pw.el, err, b,
    h('div', { class: 'center' }, link('비밀번호를 잊었어요', () => recover(S.id)), link('로그아웃', signOut)));
  pw.input.focus({ preventScroll: true });
}
function recover(known) {
  const legacy = S.legacy, signedIn = !!S.uid;
  const err = h('p', { class: 'error', role: 'alert' }), f = pwFields('새 비밀번호'), id = idField(known);
  const rc = field('rc', '복구 키 24자', { autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABCD-EFGH-…' });
  put(h('h1', {}, '복구 키로 비밀번호 바꾸기'), h('p', {}, '가입할 때 보관해 둔 복구 키를 넣고 새 비밀번호를 정해 주세요.'),
    !legacy && id.el, rc.el, f.el, err,
    btn('비밀번호 바꾸고 열기', ev => busy(ev.currentTarget, err, async () => {
      const wrong = new Told('아이디나 복구 키가 맞지 않습니다. 빠진 글자가 없는지 확인해 주세요.'), key = cleanRecovery(rc.input.value);
      if (legacy) {
        const pw = f.get(), raw = await unwrap(S.vault, key, 'rc');
        if (!raw) throw wrong;
        await enter(raw); return claim(raw, pw);
      }
      const name = newId(id), pw = f.get(name), proof = await secretFor('recovery', name, key), box = await db.openRc(name, proof);
      if (!box) throw wrong;
      const before = { uid: S.uid, vault: S.vault };
      S.uid = box.uid; S.vault = box;
      let v, secret;
      try {
        const raw = await unwrap(box, key, 'rc');
        if (!raw) throw wrong;
        v = await wrap(raw, pw, 'pw'); secret = await secretFor('login', name, pw);
        if (!await db.resetPw(name, proof, secret, v)) throw wrong;
        setWho(await db.logIn(name, secret)); localStorage.setItem('diary-id', name);
        S.vault = await db.vault(); await enter(raw);
      } catch (e) { if (S.uid !== before.uid || !S.key) { S.uid = before.uid; S.vault = before.vault; } throw e; }
      toast('새 비밀번호로 바꿨습니다'); home();
    })),
    h('div', { class: 'center' }, link('돌아가기', () => signedIn ? unlock() : login())),
    h('p', { class: 'muted' }, '비밀번호와 복구 키를 모두 잃으면 지난 일기는 아무도 열 수 없습니다. 새 아이디로 다시 시작해 주세요.'),
    signedIn && link('일기를 모두 지우고 탈퇴하기', leave, 'danger'));
}

/* ---------- 화면 이동 ---------- */
function menu(view) {
  const items = h('nav', { id: 'menu', 'aria-label': '메뉴', hidden: true }, [['list', '내 일기'], ['profile', '내 프로필'], ['settings', '설정']].map(([v, t]) =>
    h('button', { type: 'button', 'aria-current': (view === 'write' ? 'list' : view) === v ? 'page' : null, onclick: () => { S.day = null; go(v); document.getElementById('menubtn').focus({ preventScroll: true }); } }, t)));
  const b = h('button', { type: 'button', id: 'menubtn', 'aria-label': '메뉴', 'aria-expanded': 'false', 'aria-controls': 'menu', onclick: () => openMenu(items.hidden) },
    h('i'), h('i'), h('i'));
  const days = h('button', { type: 'button', id: 'sidebtn', 'aria-label': '날짜별 목록', 'aria-expanded': 'false', 'aria-controls': 'side', onclick: () => openSide(true) }, svg(ICON.days));
  const me = h('button', { type: 'button', id: 'me', 'aria-label': '내 프로필', 'aria-current': view === 'profile' ? 'page' : null, onclick: () => go('profile') }, avatar(S.me));
  return h('div', { class: 'bar' }, days, h('span', { class: 'name' }, '비밀 칭찬 일기'), me, b, items);
}
function avatar(me) {
  const el = h('span', { class: 'avatar' });
  if (me?.photo) el.append(h('img', { src: 'data:image/jpeg;base64,' + me.photo, alt: '' }));
  else el.append(me?.name ? [...me.name][0] : svg(ICON.person));
  return el;
}

/* ---------- 날짜별 목록 ---------- */
function openSide(on) {
  side.classList.toggle('open', on); scrim.hidden = !on;
  document.getElementById('sidebtn')?.setAttribute('aria-expanded', String(on));
  if (on) side.querySelector('button')?.focus({ preventScroll: true });
}
scrim.addEventListener('click', () => openSide(false));
function drawSide() {
  const top = side.scrollTop, months = new Map();
  for (const e of isAsc() ? [...S.entries].reverse() : S.entries) {
    const m = e.date.slice(0, 7);
    if (!months.has(m)) months.set(m, new Map());
    months.get(m).set(e.date, [...(months.get(m).get(e.date) || []), e]);
  }
  const pick = day => () => { S.day = day; go('list'); };
  const here = day => S.view === 'list' && S.day === day ? 'true' : null;
  side.replaceChildren(h('div', { class: 'side-head' }, h('h2', {}, '날짜별 목록'), h('button', { type: 'button', class: 'link', id: 'sideclose', onclick: () => { openSide(false); document.getElementById('sidebtn')?.focus(); } }, '닫기')),
    h('button', { type: 'button', class: 'dayrow', 'aria-current': here(null), onclick: pick(null) }, h('b', {}, '전체 일기'), h('span', {}, S.entries.length + '편')),
    ...[...months].map(([m, days]) => h('section', {}, h('h3', {}, `${+m.slice(0, 4)}년 ${+m.slice(5)}월`),
      [...days].map(([day, es]) => h('button', { type: 'button', class: 'dayrow', 'aria-current': here(day), onclick: pick(day) },
        h('b', {}, niceDate(day).replace(/^.*월 /, '').replace('요일', '')), h('span', {}, [...new Set(es.map(e => e.who))].join(', ')))))));
  side.scrollTop = top;
}
function openMenu(on) {
  const m = document.getElementById('menu'), b = document.getElementById('menubtn');
  if (!m) return;
  m.hidden = !on; b.setAttribute('aria-expanded', String(on));
}
document.addEventListener('click', e => { if (!e.target.closest('.bar')) openMenu(false); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && side.classList.contains('open')) { openSide(false); document.getElementById('sidebtn')?.focus(); }
  if (e.key === 'Escape' && document.getElementById('menu')?.hidden === false) { openMenu(false); document.getElementById('menubtn').focus(); }
});
function go(view) {
  S.view = view; frame(true);
  if (view !== 'list') S.day = null;
  tabs.replaceChildren(menu(view));
  ({ write, list, settings, profile })[view]();
  drawSide();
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
const blank = () => ({ id: null, date: today(), picked: false, photos: [], who: '', situation: '', words: '', reaction: '', feeling: '' });
const isEmpty = d => !d.who && !d.photos.length && !QS.some(([k]) => d[k]);
const drafting = () => !!S.draft && !isEmpty(S.draft);
// 저장하지 않고 버리는 글에서 이미 올라간 새 사진을 지웁니다.
function dropDraft() {
  const ids = (S.draft?.photos || []).filter(p => p.up && !p.old).map(p => p.id);
  S.draft = null;
  if (ids.length) db.dropPhotos(ids).catch(e => console.error(e.message || e));
}
function photoPicker(d, err) {
  const grid = h('div', { class: 'photos edit' });
  const file = h('input', { type: 'file', id: 'photos', accept: 'image/*', multiple: true, class: 'vh', onchange: async () => {
    const files = [...file.files]; file.value = '';
    if (!files.length) return;
    err.textContent = ''; note.textContent = '사진 용량을 줄이는 중입니다…'; file.disabled = true;
    try {
      for (const f of files) {
        if (d.photos.length >= MAX_PHOTOS) throw new Told(`사진은 일기 한 편에 ${MAX_PHOTOS}장까지 넣을 수 있습니다.`);
        d.photos.push({ id: crypto.randomUUID(), ...await shrink(f, { side: 1280, limit: 250000 }) });
        draw();
      }
    } catch (e) { err.textContent = say(e); }
    file.disabled = false; draw();
  } });
  const add = h('label', { class: 'add-photo', for: 'photos' }, '사진 고르기'), note = h('p', { class: 'muted' });
  function draw() {
    grid.replaceChildren(...d.photos.map((p, i) => h('div', { class: 'pick' }, photoBox(p, `사진 ${i + 1} 크게 보기`, () => viewPhoto(p, `사진 ${i + 1}`)),
      h('button', { type: 'button', class: 'remove', 'aria-label': `사진 ${i + 1} 빼기`, onclick: () => {
        d.photos = d.photos.filter(x => x !== p);
        if (p.up && !p.old) db.dropPhotos([p.id]).catch(() => {});
        draw();
      } }, '빼기'))));
    grid.hidden = !d.photos.length;
    add.hidden = d.photos.length >= MAX_PHOTOS;
    if (!file.disabled) note.textContent = `${d.photos.length} / ${MAX_PHOTOS}장. 용량은 자동으로 줄여서 저장합니다.`;
  }
  draw();
  return h('div', { class: 'q' }, h('b', {}, '사진'), grid, file, add, note);
}
function write() {
  if (!S.draft || (!S.draft.id && isEmpty(S.draft) && !S.draft.picked)) S.draft = blank();
  const d = S.draft, err = h('p', { class: 'error', role: 'alert' });
  if (!d.id && !d.picked) d.date = today();
  const title = h('h1', {}, niceDate(d.date));
  const date = h('input', { type: 'date', id: 'date', value: d.date, min: '1900-01-01', max: today(), onchange: () => {
    if (!goodDate(date.value)) return;
    d.date = date.value; d.picked = true; title.textContent = niceDate(d.date);
  } });
  const who = h('input', { type: 'text', id: 'who', maxlength: 30, value: d.who, autocomplete: 'off', placeholder: '예: 엄마, 아빠, 할머니', oninput: () => { d.who = who.value; } });
  const names = people().slice(0, 6);
  const rows = QS.map(([k, q]) => {
    const t = h('textarea', { id: k, rows: 2, maxlength: 1000, value: d[k], oninput: () => { d[k] = t.value; fit(); } });
    const fit = () => { t.style.height = 'auto'; t.style.height = Math.max(80, t.scrollHeight) + 'px'; };
    requestAnimationFrame(fit);
    return h('div', { class: 'q' }, h('label', { for: k }, q), t);
  });
  put(h('div', {}, d.id && h('p', { class: 'brand' }, '칭찬 고치기'), title),
    h('div', { class: 'card' },
      h('div', { class: 'q' }, h('label', { for: 'date' }, '날짜'), date),
      h('div', { class: 'q' }, h('label', { for: 'who' }, '칭찬할 분'), who,
        names.length > 0 && h('div', { class: 'chips' }, names.map(n => h('button', { type: 'button', class: 'chip', onclick: () => { who.value = d.who = n; } }, n)))),
      rows, photoPicker(d, err)), err,
    btn(d.id ? '고친 내용 저장하기' : '저장하기', ev => busy(ev.currentTarget, err, async () => {
      if (!goodDate(date.value)) throw new Told('날짜를 확인해 주세요. 오늘이나 지난 날짜로 정할 수 있습니다.');
      if (document.getElementById('photos').disabled) throw new Told('사진을 준비하는 중입니다. 잠시 뒤 다시 눌러 주세요.');
      const body = { who: d.who.trim(), date: date.value };
      for (const [k] of QS) body[k] = d[k].trim();
      if (!body.who) throw new Told('칭찬할 분을 적어 주세요.');
      if (!QS.some(([k]) => body[k]) && !d.photos.length) throw new Told('네 칸 가운데 한 칸을 적거나 사진을 넣어 주세요.');
      const photos = [...d.photos];
      for (const p of photos) if (!p.up) { await db.putPhoto(p.id, await sealPhoto(p.id, p.bytes)); p.up = true; }
      if (photos.length) body.photos = photos.map(({ id, w, h }) => ({ id, w, h }));
      const id = d.id || crypto.randomUUID(), box = await seal(id, body);
      const row = d.id ? await db.edit(id, box) : await db.add(id, box);
      const gone = (S.entries.find(e => e.id === id)?.photos || []).filter(p => !photos.some(x => x.id === p.id)).map(p => p.id);
      S.entries = S.entries.filter(e => e.id !== id);
      S.entries.push({ id, at: row.created_at, ...body }); sortEntries();
      if (gone.length) db.dropPhotos(gone).catch(e => console.error(e.message || e));
      S.draft = null; go('list'); toast('저장했습니다');
      document.getElementById('e-' + id)?.scrollIntoView({ block: 'center' });
    })),
    d.id ? link('고치지 않고 돌아가기', () => { dropDraft(); go('list'); }) : link('돌아가기', () => go('list')),
    h('p', { class: 'muted center' }, '나만 볼 수 있습니다. 운영자도 읽을 수 없습니다.'));
}
const isAsc = () => localStorage.getItem('diary-order') !== 'desc';
function list() {
  if (S.day && !S.entries.some(e => e.date === S.day)) S.day = null;
  const asc = isAsc(), all = S.day ? S.entries.filter(e => e.date === S.day) : S.entries, shown = asc ? [...all].reverse() : all;
  const order = (on, text) => h('button', { type: 'button', 'aria-pressed': String(asc === on), onclick: () => {
    const y = window.scrollY; localStorage.setItem('diary-order', on ? 'asc' : 'desc'); list(); drawSide(); window.scrollTo(0, y);
  } }, text);
  const day = S.day;
  put(h('h1', {}, day ? niceDate(day) : '내 일기'), !day && rules(false),
    btn(drafting() ? '쓰던 일기 이어 쓰기' : day ? '이 날짜로 새 일기 쓰기' : '새 일기 쓰기', () => {
      if (day && !drafting()) S.draft = { ...blank(), date: day, picked: true };
      go('write');
    }),
    day ? h('div', { class: 'orderbar' }, h('p', { class: 'muted' }, `이날 쓴 일기 ${shown.length}편`), link('전체 일기 보기', () => { S.day = null; go('list'); }))
    : S.entries.length ? h('div', { class: 'orderbar' }, h('p', { class: 'muted' }, `지금까지 ${S.entries.length}편`),
      h('div', { class: 'order', role: 'group', 'aria-label': '날짜 순서' }, order(true, '오름차순'), order(false, '내림차순')))
      : h('p', { class: 'muted center' }, '아직 쓴 일기가 없습니다. 일기를 쓰면 여기에 날짜순으로 모입니다.'),
    shown.map(e => h('article', { class: 'card entry', id: 'e-' + e.id },
      h('h2', {}, h('span', {}, niceDate(e.date)), e.who),
      QS.filter(([k]) => e[k]).map(([k, q]) => h('div', { class: 'q' }, h('b', {}, q), h('p', {}, e[k]))),
      e.photos?.length > 0 && h('div', { class: 'photos n' + e.photos.length }, e.photos.map((p, i) => {
        const box = photoBox(p, `${e.who} 일기 사진 ${i + 1} 크게 보기`, () => viewPhoto(p, `${e.date} ${e.who} ${i + 1}`));
        if (e.photos.length === 1) box.style.aspectRatio = p.w + ' / ' + p.h;
        return box;
      })),
      h('div', { class: 'acts' },
        link('고치기', async () => {
          if (S.draft && !S.draft.id && !isEmpty(S.draft) && !await dialog([h('p', {}, '쓰던 새 일기가 있습니다. 지우고 이 일기를 고칠까요?')], [['지우고 고치기', true], ['그만두기', false, 'second']])) return;
          dropDraft();
          S.draft = { ...blank(), id: e.id, date: e.date, picked: true, who: e.who, photos: (e.photos || []).map(p => ({ ...p, up: true, old: true })) };
          for (const [k] of QS) S.draft[k] = e[k] || '';
          go('write');
        }),
        link('지우기', async () => {
          if (!await dialog([h('h2', {}, '이 일기를 지울까요?'), h('p', {}, '지우면 되돌릴 수 없습니다.')], [['지우기', true], ['그만두기', false, 'second']])) return;
          try {
            await db.remove(e.id); S.entries = S.entries.filter(x => x.id !== e.id);
            if (S.draft?.id === e.id) S.draft = null;
            if (e.photos?.length) db.dropPhotos(e.photos.map(p => p.id)).catch(x => console.error(x.message || x));
            list(); drawSide(); toast('지웠습니다');
          } catch (x) { toast(say(x)); }
        }, 'danger')))));
}

/* ---------- 프로필 ---------- */
async function profile() {
  if (S.meErr) {
    put(h('h1', {}, '내 프로필'), h('p', { class: 'muted' }, '불러오는 중입니다…'));
    await loadMe();
    if (S.view !== 'profile') return;
    if (S.meErr) return put(h('h1', {}, '내 프로필'), h('p', {}, '프로필을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.'), btn('다시 불러오기', () => go('profile')));
    tabs.replaceChildren(menu('profile'));
  }
  const me = { name: S.me?.name || '', bio: S.me?.bio || '', photo: S.me?.photo || '' };
  const err = h('p', { class: 'error', role: 'alert' }), face = h('div', { class: 'face' });
  const off = btn('사진 지우기', () => { me.photo = ''; draw(); }, 'second');
  const draw = () => { face.replaceChildren(avatar(me)); off.hidden = !me.photo; };
  const file = h('input', { type: 'file', id: 'facefile', accept: 'image/*', class: 'vh', onchange: async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    err.textContent = '';
    try { me.photo = b64((await shrink(f, { side: 320, limit: 32000, square: true })).bytes); draw(); }
    catch (e) { err.textContent = say(e); }
  } });
  const name = h('input', { type: 'text', id: 'nick', maxlength: 20, value: me.name, autocomplete: 'off', oninput: () => { me.name = name.value; if (!me.photo) draw(); } });
  const bio = h('input', { type: 'text', id: 'bio', maxlength: 60, value: me.bio, autocomplete: 'off', oninput: () => { me.bio = bio.value; } });
  draw();
  put(h('h1', {}, '내 프로필'),
    h('div', { class: 'card' }, face,
      h('p', { class: 'center' }, `일기 ${S.entries.length}편 · 칭찬한 분 ${people().length}명`),
      h('div', { class: 'two' }, file, h('label', { class: 'add-photo', for: 'facefile' }, '사진 고르기'), off),
      h('div', { class: 'q' }, h('label', { for: 'nick' }, '별명'), name),
      h('div', { class: 'q' }, h('label', { for: 'bio' }, '한 줄 소개'), bio)), err,
    btn('프로필 저장하기', ev => busy(ev.currentTarget, err, async () => {
      const next = { name: me.name.trim(), bio: me.bio.trim(), photo: me.photo };
      await db.setCard(await seal('card', next));
      S.me = next; tabs.replaceChildren(menu('profile')); toast('프로필을 저장했습니다');
    })),
    h('p', { class: 'muted center' }, '프로필도 나만 볼 수 있습니다. 운영자도 볼 수 없습니다.'));
}

/* ---------- 설정 ---------- */
function settings() {
  const T = window.DIARY_THEME;
  const colors = h('div', { class: 'colors', role: 'group', 'aria-labelledby': 'clabel' }, T.COLORS.map(([id, name]) =>
    h('button', { type: 'button', class: 'color', 'data-color': id, 'aria-pressed': String(T.get() === id), onclick: ev => {
      T.set(id);
      for (const b of colors.children) b.setAttribute('aria-pressed', String(b === ev.currentTarget));
    } }, h('i', { 'aria-hidden': 'true' }), name)));
  put(h('div', { class: 'tight' }, h('h1', {}, '설정'), h('p', { class: 'muted' }, `아이디: ${S.id}`)),
    h('div', { class: 'card' }, h('div', { class: 'q' }, h('b', { id: 'clabel' }, '색상'), colors)),
    btn('일기장 잠그기', () => { lock(); }, 'second'),
    btn('비밀번호 바꾸기', changePw, 'second'),
    btn('복구 키 새로 받기', async () => {
      if (!await dialog([h('h2', {}, '새 복구 키를 받을까요?'), h('p', {}, '예전 복구 키는 더 이상 쓸 수 없게 됩니다.')], [['새로 받기', true], ['그만두기', false, 'second']])) return;
      try {
        const rc = newRecovery(), v = await wrap(S.raw, rc, 'rc');
        await db.changeRc(v, await secretFor('recovery', S.id, rc)); Object.assign(S.vault, v); showRecovery(rc, () => go('settings'));
      } catch (e) { toast(say(e)); }
    }, 'second'),
    btn('내 일기 내려받기', async () => {
      if (!S.entries.length) return toast('아직 쓴 일기가 없습니다');
      if (!await dialog([h('h2', {}, '일기를 파일로 내려받을까요?'), h('p', {}, '내려받은 파일은 잠겨 있지 않아 누구나 열어 볼 수 있습니다. 안전한 곳에 보관해 주세요. 글만 담기며, 사진은 일기에서 사진을 눌러 한 장씩 저장할 수 있습니다.')], [['내려받기', true], ['그만두기', false, 'second']])) return;
      save('비밀 칭찬 일기.txt', [...S.entries].reverse().map(e => [`${e.date}  ${e.who}`, ...QS.filter(([k]) => e[k]).map(([k, q]) => `${q}\n${e[k]}`), ...(e.photos?.length ? [`(사진 ${e.photos.length}장)`] : [])].join('\n')).join('\n\n----------\n\n').replace(/\r?\n/g, '\r\n'));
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
  const err = h('p', { class: 'error', role: 'alert' }), f = pwFields('새 비밀번호'), cur = field('cur', '지금 비밀번호', { type: 'password', autocomplete: 'current-password' });
  put(h('h1', {}, '비밀번호 바꾸기'), cur.el, f.el, err,
    btn('바꾸기', ev => busy(ev.currentTarget, err, async () => {
      const pw = f.get(S.id);
      if (!await unwrap(S.vault, cur.input.value, 'pw')) throw new Told('지금 비밀번호가 맞지 않습니다.');
      const v = await wrap(S.raw, pw, 'pw');
      await db.changePw(await secretFor('login', S.id, cur.input.value), await secretFor('login', S.id, pw), v);
      Object.assign(S.vault, v); go('settings'); toast('비밀번호를 바꿨습니다');
    })), btn('그만두기', () => go('settings'), 'second'));
}
function lock() { const d = S.draft; forget(); S.draft = d; document.querySelectorAll('dialog').forEach(x => x.close()); unlock(); }
async function signOut() {
  if (S.draft) dropDraft();
  try { await db.signOut(); } finally { login(); }
}
async function leave() {
  if (!await dialog([h('h2', {}, '정말 탈퇴할까요?'), h('p', {}, '계정과 모든 일기, 사진, 프로필이 바로 지워지고 되살릴 수 없습니다. 남기고 싶은 일기는 먼저 내려받아 주세요.')], [['모두 지우고 탈퇴하기', true], ['그만두기', false, 'second']])) return;
  try { await db.wipe(); S.draft = null; localStorage.removeItem('diary-agreed'); localStorage.removeItem('diary-id'); login('탈퇴했습니다. 일기를 모두 지웠습니다.'); }
  catch (e) { toast(say(e)); }
}

/* ---------- 5분 넘게 자리를 비우면 잠금 ---------- */
let away = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) away = Date.now();
  else if (S.key && S.view !== 'recovery' && away && Date.now() - away > LOCK_MS) lock();
});
window.addEventListener('beforeunload', e => { if (drafting()) e.preventDefault(); });

document.getElementById('demo').hidden = !DEMO;
if (!window.crypto?.subtle) { put(h('h1', {}, '이 브라우저에서는 열 수 없어요'), h('p', {}, '주소가 https로 시작하는지 확인하고, 최신 크롬이나 사파리로 열어 주세요.')); return; }
db = DEMO ? local() : remote();
db.onOut(() => { if (S.uid) login('로그아웃되었습니다.'); });
const q = new URLSearchParams(location.search);
if (q.has('error') || /[#&]error=/.test(location.hash)) {
  history.replaceState(null, '', location.pathname);
  login('로그인을 마치지 못했습니다. 다시 눌러 주세요.');
} else start();
})();
