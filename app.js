"use strict";
/*
 * My家計簿 ― 次の収入まで使えるお金がわかる家計簿
 * データはすべて localStorage（この端末のブラウザ）に保存する。サーバーには何も送らない。
 *
 * データの形（state, version 2）
 *   settings : accounts 口座・お財布 / cats カテゴリ / cards カード名 / cardInfo {カード名: {close 締め日(0=月末), lag 1=翌月 2=翌々月, pay 引き落とし日, account 引き落とし口座}}
 *              savings 貯金用の口座（使えるお金に含めない）/ save 先取り貯金 / lastPay 最後に使った支払方法 / lastExport 最後に書き出した時刻
 *   incomes  : 毎月の収入 {id, name, amt, day, rule:"keep"|"next"|"prev", account, from:"YYYY-MM", to}
 *   plans    : 1回だけの収入の予定 {id, name, date, amt, account}
 *   temps    : 予定の支出・収入（仮）{id, kind:"out"|"in", name, amt, date, pay:口座名 or カード名（支出だけ）}（version 7）
 *              まだ起きていない見込み。記録ではないので振り返り・残高には入らず、「使えるお金」の計算にだけ入る（docs/specs/temps.md）
 *   tx       : 記録 {id, date:"YYYY-MM-DD", memo, cat, amt, pay, at:記録した時刻(ms)}
 *              cat が「収入」なら入金、「カード払い」ならカードの請求額（確定。card にカード名）、「移動」なら pay→to の口座間の移動、それ以外は支出
 *   cardUses : カードの利用 {id, date, card, amt, cat, memo, at, splits?}  → 締め日で区切って引き落とし日に請求
 *              splits：内訳 [{cat, amt, memo}]。内訳の合計より amt が大きければ、残りは cat のカテゴリに入る
 *   fixed    : 毎月の固定費 {id, cat, name, amt, method:口座名 or "カード", card:カード名, day, rule:"keep"|"next"|"prev", from:"YYYY-MM", to, over:{"YYYY-MM": その月だけの金額}}
 *   balances : 残高の記録 {id, date, at, vals:{口座名: 金額}}
 */

// ?sample で開くとサンプル専用のページになる（自分のデータ kakeibo-v1 には読み書きしない）
const SAMPLE_MODE = new URLSearchParams(location.search).has("sample");
function openSamplePage(){ location.href = "./?sample"; }
const KEY = "kakeibo-v1";
const VERSION = 7;
const INCOME = "収入", MOVE = "移動", CARD_PAY = "カード払い", CARD_METHOD = "カード", CARD_OTHER = "カード（カテゴリ未設定）";
const DEFAULT_CATS = ["食費","日用品","交通費","趣味","衣服","交際費","住居","光熱費","通信費","保険","医療費","美容","税金","その他"];
const $ = id => document.getElementById(id);

/* ---------- 日付・金額の小道具 ---------- */
function pad(n){ return String(n).padStart(2, "0"); }
function isoOf(y, m, d){ return `${y}-${pad(m)}-${pad(d)}`; }
function todayIso(){ const t = new Date(); return isoOf(t.getFullYear(), t.getMonth() + 1, t.getDate()); }
function parts(iso){ return iso.split("-").map(Number); }
function isoMs(iso){ const [y, m, d] = parts(iso); return new Date(y, m - 1, d).getTime(); }
function addDays(iso, n){ const [y, m, d] = parts(iso); const t = new Date(Date.UTC(y, m - 1, d + n)); return t.toISOString().slice(0, 10); }
function daysBetween(a, b){ const [y1, m1, d1] = parts(a), [y2, m2, d2] = parts(b); return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000); }
function dow(iso){ const [y, m, d] = parts(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
function daysIn(y, m){ return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function monthKey(iso){ return iso.slice(0, 7); }
function addMonthKey(key, n){ const [y, m] = key.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); return t.toISOString().slice(0, 7); }
function addMonth(iso){ const [y, m, d] = parts(iso); const k = addMonthKey(monthKey(iso), 1), [y2, m2] = k.split("-").map(Number); return isoOf(y2, m2, Math.min(d, daysIn(y2, m2))); }
function md(iso){ const [, m, d] = parts(iso); return `${m}/${d}`; }
// 金額の数字だけを取り出す（小数点から後ろは切り捨て。100.5 → 100）
function digits(v){ return String(v || "").split(/[.．]/)[0].replace(/[^0-9]/g, ""); }
function fmtYen(n){ return (n < 0 ? "-¥" : "¥") + Math.abs(Math.round(n)).toLocaleString("ja-JP"); }
// カレンダーのマスの金額：10万円未満はそのまま（12/10 レビュー「丸めない」）、10万円からは「27万」のように短くして12pxで収める（12/18 長い金額が8pxになっていた）。正確な金額は日付を押すと出る
function calYen(n){ return n < 100000 ? n.toLocaleString("ja-JP") : n < 1e8 ? Math.round(n / 10000) + "万" : (Math.round(n / 1e7) / 10) + "億"; }
function manYen(n){ return n >= 10000 ? (Math.round(n / 1000) / 10) + "万" : n.toLocaleString("ja-JP"); }
function sum(list, f){ return list.reduce((s, x) => s + (f ? f(x) : x), 0); }
function newId(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function monthsFrom(a, b){ const out = []; for (let k = a; k <= b; k = addMonthKey(k, 1)) out.push(k); return out; }

/* ---------- 日本の祝日（「国民の祝日に関する法律」のきまりから計算する。2000〜2099年） ---------- */
const holidayCache = {};
function holidaysOf(y){
  if (holidayCache[y]) return holidayCache[y];
  const h = {};
  const put = (m, d, name) => { h[isoOf(y, m, d)] = name; };
  const nthMonday = (m, n) => { const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return 1 + ((8 - first) % 7) + (n - 1) * 7; };
  const t = y - 1980, leap = Math.floor(t / 4);
  put(1, 1, "元日");
  put(1, nthMonday(1, 2), "成人の日");
  put(2, 11, "建国記念の日");
  if (y >= 2020) put(2, 23, "天皇誕生日");
  put(3, Math.floor(20.8431 + 0.242194 * t - leap), "春分の日");
  put(4, 29, "昭和の日");
  put(5, 3, "憲法記念日"); put(5, 4, "みどりの日"); put(5, 5, "こどもの日");
  if (y === 2020) put(7, 23, "海の日"); else if (y === 2021) put(7, 22, "海の日"); else put(7, nthMonday(7, 3), "海の日");
  if (y === 2020) put(8, 10, "山の日"); else if (y === 2021) put(8, 8, "山の日"); else if (y >= 2016) put(8, 11, "山の日");
  put(9, nthMonday(9, 3), "敬老の日");
  put(9, Math.floor(23.2488 + 0.242194 * t - leap), "秋分の日");
  if (y === 2020) put(7, 24, "スポーツの日"); else if (y === 2021) put(7, 23, "スポーツの日"); else put(10, nthMonday(10, 2), "スポーツの日");
  put(11, 3, "文化の日"); put(11, 23, "勤労感謝の日");
  // 国民の休日：祝日にはさまれた平日（9月の敬老の日と秋分の日の間など）
  Object.keys(h).forEach(d => { const n = addDays(d, 1), n2 = addDays(d, 2); if (!h[n] && h[n2] && dow(n) !== 0) h[n] = "国民の休日"; });
  // 振替休日：祝日が日曜なら、そのあと最初の祝日でない日
  Object.keys(h).sort().forEach(d => { if (dow(d) !== 0) return; let n = addDays(d, 1); while (h[n]) n = addDays(n, 1); h[n] = "振替休日"; });
  return holidayCache[y] = h;
}
function holidayName(iso){ return holidaysOf(parts(iso)[0])[iso] || ""; }
// 銀行が休みの日：土日・祝日と、年末年始（12/31〜1/3）
function isBankHoliday(iso){
  const w = dow(iso), [, m, d] = parts(iso);
  return w === 0 || w === 6 || !!holidayName(iso) || (m === 12 && d === 31) || (m === 1 && d <= 3);
}
// rule "next"：銀行の休みなら次の営業日／"prev"：前の営業日。月をまたぐこともある（例：12/31 → 1/4）
function adjustWeekday(iso, rule){
  if (rule !== "next" && rule !== "prev") return iso;
  const step = rule === "next" ? 1 : -1;
  let d = iso;
  while (isBankHoliday(d)) d = addDays(d, step);
  return d;
}
// 休日でずれて月をまたぐ予定も拾えるよう、前後1か月ずつ広げた月の一覧
const keysAround = (from, to) => monthsFrom(addMonthKey(monthKey(from), -1), addMonthKey(monthKey(to), 1));


/* ---------- 保存 ---------- */
function emptyState(){
  return {version: VERSION, sample: false,
    settings: {accounts: ["メイン銀行", "PayPay", "現金"], savings: [], cats: DEFAULT_CATS.slice(), cards: [], cardInfo: {},
      save: 0, lastPay: "", lastExport: 0, backupSnooze: 0, createdAt: Date.now(), budgets: {}},
    tx: [], cardUses: [], fixed: [], balances: [], incomes: [], plans: [], temps: []};
}
let state = null;
/* データを守るしくみ：アプリを更新してデータの形が変わるとき・読めなかったときは、
   元のデータをそのまま別の場所（BACKUP_KEY）に残してから進める。設定の「更新前のデータに戻す」で戻せる */
const BACKUP_KEY = "kakeibo-backup";
function keepBackup(raw, why){
  try { if (!bkGet()) bkSet({at: Date.now(), why, raw}); } catch (_) {}
}
// 保管データの読み書き（ロック中は暗号化して保存するので、メモリの写しを使う）
function bkGet(){
  if (LK.on) return LK.bk;
  try { return JSON.parse(localStorage.getItem(BACKUP_KEY) || "null"); } catch (_) { return null; }
}
function bkSet(obj){
  if (LK.on) { LK.bk = obj; LK.bkDirty = true; lkFlush(); return; }
  localStorage.setItem(BACKUP_KEY, JSON.stringify(obj));
}
function load(){
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch (_) { return null; }
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    // ロックがオンのとき：中身は暗号文。パスコードで開くまで読まない
    if (data && data.locked === 1 && data.enc) { LK.on = true; LK.info = Object.assign({}, data); delete LK.info.enc; return "locked"; }
    if (data && data.version !== VERSION) keepBackup(raw, "update");
    return normalize(data);
  } catch (_) {
    keepBackup(raw, "broken");
    return emptyState();
  }
}
// 古い形のデータ（version 1）も読めるように直す
function normalize(s){
  const e = emptyState();
  s = s && typeof s === "object" ? s : {};
  const st = Object.assign(e.settings, s.settings || {});
  const arr = v => Array.isArray(v) ? v : [];
  const out = {version: VERSION, sample: !!s.sample, settings: st,
    tx: arr(s.tx), cardUses: arr(s.cardUses), fixed: arr(s.fixed), balances: arr(s.balances), incomes: arr(s.incomes), plans: arr(s.plans),
    // version 7：予定の支出・収入（仮）。名前・金額・日付がそろっているものだけ残す
    temps: arr(s.temps).filter(t => t && typeof t === "object" && t.date && Number(t.amt) > 0).map(t => Object.assign({}, t, {kind: t.kind === "in" ? "in" : "out", amt: Math.floor(Number(t.amt)), name: String(t.name || "")}))};
  if (!Array.isArray(st.savings)) st.savings = [];
  if (!Array.isArray(st.accounts) || !st.accounts.length) st.accounts = e.settings.accounts.slice();
  if (!Array.isArray(st.cats) || !st.cats.length) st.cats = DEFAULT_CATS.slice();
  if (!Array.isArray(st.cards)) st.cards = [];
  st.cardInfo = st.cardInfo && typeof st.cardInfo === "object" ? st.cardInfo : {};
  // version 1：カードは1枚分の引き落とし日・口座だけを持っていた
  st.cards.forEach(c => { if (!st.cardInfo[c]) st.cardInfo[c] = {close: 0, lag: 1, pay: Number(st.cardPayDay) || 27, account: st.cardAccount || st.accounts[0]}; });
  delete st.cardPayDay; delete st.cardAccount;
  const first = st.cards[0] || "";
  out.tx.forEach(t => { if (t.cat === CARD_PAY && !t.card) t.card = first; });
  out.fixed.forEach(f => { if (f.method === CARD_METHOD && !f.card) f.card = first; });
  // version 1 で使っていない既定カード「クレジットカード」は、利用がなければ外す
  if (s.version !== 2 && st.cards.length === 1 && st.cards[0] === "クレジットカード" && !out.cardUses.length && !out.fixed.some(f => f.method === CARD_METHOD) && !out.tx.some(t => t.cat === CARD_PAY)) {
    st.cards = []; st.cardInfo = {};
  }
  // version 2 まで：「次の収入日・予定額」を1つだけ持っていた → 毎月の収入（その日・その金額）に読み替える
  if (st.nextDate && Number(st.nextAmt) && !out.incomes.length) {
    out.incomes.push({id: newId(), name: "給料", amt: Number(st.nextAmt), day: parts(st.nextDate)[2], rule: "keep", account: st.accounts[0], from: monthKey(st.nextDate), to: ""});
  } else if (st.nextDate && !out.incomes.length && st.nextDate > todayIso()) {
    out.plans.push({id: newId(), name: "収入", date: st.nextDate, amt: 0, account: st.accounts[0]});
  }
  delete st.nextDate; delete st.nextAmt;
  // version 3 まで：カード払いの固定費は「同じ月・同じ金額の利用」があれば記録済みとみなしていた → その組み合わせをひも付けとして残す
  if ((Number(s.version) || 1) < 4) {
    out.fixed.filter(f => f.method === CARD_METHOD).forEach(f => {
      const byMonth = {};
      out.cardUses.forEach(c => { if (c.card === f.card && !c.fx && Number(c.amt) === Number(f.over && f.over[monthKey(c.date)] != null ? f.over[monthKey(c.date)] : f.amt) && !byMonth[monthKey(c.date)]) { byMonth[monthKey(c.date)] = 1; c.fx = f.id; } });
    });
  }
  // カードの確定額は、どの月の請求かを持つ（休日で引き落とし日が月をまたいでも迷わない）
  out.tx.forEach(t => { if (t.cat === CARD_PAY && !t.billKey) t.billKey = monthKey(t.date); });
  st.savings = st.savings.filter(a => st.accounts.includes(a));
  // version 6：カテゴリごとの月の予算 {カテゴリ: 金額}。0 や数字でないもの、ないカテゴリの分は持たない
  const bud = st.budgets && typeof st.budgets === "object" && !Array.isArray(st.budgets) ? st.budgets : {};
  st.budgets = {};
  Object.keys(bud).forEach(c => { const n = Math.floor(Number(bud[c])); if (n > 0 && st.cats.includes(c)) st.budgets[c] = n; });
  return out;
}
function replaceState(target, src){ Object.keys(target).forEach(k => delete target[k]); Object.assign(target, normalize(src)); }
// 変更はすべて change(fn) を通して、終わったら localStorage に保存する
// 端末に保存できなかったときは、画面の中のデータも変更前に戻して false を返す（保存できたように見せない）
let saveFailed = false;
let SIMULATING = false, SIM_SKIP_INCOME = null;
function change(fn){
  // 「これ買って大丈夫？」の試算中は、何があっても保存しない
  if (SIMULATING) throw new Error("試算中は保存しません");
  // ロックがオンで、まだ開いていないときは何もしない（空のデータで上書きしない）
  if (LK.on && !LK.key) return false;
  const before = SAMPLE_MODE ? null : JSON.stringify(state);
  fn(state);
  if (SAMPLE_MODE) return true;   // サンプルのページでは保存しない（自分のデータに触れない）
  try { persist(); saveFailed = false; return true; }
  catch (_) {
    const old = JSON.parse(before); Object.keys(state).forEach(k => delete state[k]); Object.assign(state, old);
    saveFailed = true;
    alertBar("端末に保存できませんでした。今の操作は保存されていません。空き容量が少ないときや、プライベートモードでは保存できないことがあります。");
    return false;
  }
}
function persist(){
  if (LK.on) { LK.dirty = true; lkFlush(); return; }
  localStorage.setItem(KEY, JSON.stringify(state));
}

/* ---------- ロックと暗号化（docs/specs/lock.md） ----------
   データ鍵（AES-GCM 256bit）で家計簿を暗号化し、データ鍵はパスコード・復旧コード・Face ID から作った鍵で包んで保存する。
   暗号の処理はすべてブラウザに入っている Web Crypto で行い、何も送らない */
const LK = {on: false, key: null, info: null, saved: null, bk: null, dirty: false, bkDirty: false, busy: null};
const LK_ITER = 310000, LK_FAIL = "kakeibo-lockfail";
const te = new TextEncoder(), td = new TextDecoder();
const rnd = n => crypto.getRandomValues(new Uint8Array(n));
function b64(buf){ const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let t = ""; for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(t); }
const unb64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
async function aesEnc(key, text){ const iv = rnd(12); return {alg: "AES-GCM", iv: b64(iv), data: b64(await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, te.encode(text)))}; }
async function aesDec(key, o){ return td.decode(await crypto.subtle.decrypt({name: "AES-GCM", iv: unb64(o.iv)}, key, unb64(o.data))); }
async function pbkdf(secret, salt, iter, uses){
  const base = await crypto.subtle.importKey("raw", te.encode(secret), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({name: "PBKDF2", hash: "SHA-256", salt, iterations: iter}, base, {name: "AES-GCM", length: 256}, false, uses || ["wrapKey", "unwrapKey"]);
}
async function hkdf(secret){
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: te.encode("kakeibo-bio")}, base, {name: "AES-GCM", length: 256}, false, ["wrapKey", "unwrapKey"]);
}
async function wrapBy(dataKey, kek, extra){ const iv = rnd(12); return Object.assign(extra, {iv: b64(iv), key: b64(await crypto.subtle.wrapKey("raw", dataKey, kek, {name: "AES-GCM", iv}))}); }
const unwrapBy = (w, kek) => crypto.subtle.unwrapKey("raw", unb64(w.key), kek, {name: "AES-GCM", iv: unb64(w.iv)}, {name: "AES-GCM"}, true, ["encrypt", "decrypt"]);
async function wrapSecret(dataKey, secret){ const salt = rnd(16); return wrapBy(dataKey, await pbkdf(secret, salt, LK_ITER), {kdf: "PBKDF2-SHA256", iter: LK_ITER, salt: b64(salt)}); }
async function unwrapSecret(w, secret){ return unwrapBy(w, await pbkdf(secret, unb64(w.salt), w.iter)); }
// 復旧コード：まぎらわしい文字（0/O、1/I/L）を使わない 20 文字
const REC_ABC = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function newRecovery(){ const r = rnd(20); return [...r].map(x => REC_ABC[x % REC_ABC.length]).join("").match(/.{4}/g).join("-"); }
const normRec = t => String(t || "").toUpperCase().replace(/[^0-9A-Z]/g, "");
// 暗号化して保存する：1つずつ順番に。保存中に次の変更が来たら、終わってから最新の状態だけを保存する
function lkFlush(){
  if (LK.busy) return LK.busy;
  LK.busy = (async () => {
    while (LK.on && LK.key && (LK.dirty || LK.bkDirty)) {
      if (LK.dirty) {
        LK.dirty = false;
        const text = JSON.stringify(state);
        try {
          const enc = await aesEnc(LK.key, text);
          localStorage.setItem(KEY, JSON.stringify(Object.assign({}, LK.info, {enc})));
          LK.saved = text; saveFailed = false;
        } catch (_) {
          // 保存できなかった：画面のデータも最後に保存できた状態に戻す
          if (LK.saved) { const old = JSON.parse(LK.saved); Object.keys(state).forEach(k => delete state[k]); Object.assign(state, old); }
          saveFailed = true;
          alertBar("端末に保存できませんでした。最後の操作は保存されていません。空き容量が少ないときや、プライベートモードでは保存できないことがあります。");
          try { renderAll(); } catch (_) {}
        }
      } else {
        LK.bkDirty = false;
        try {
          if (LK.bk) localStorage.setItem(BACKUP_KEY, JSON.stringify({locked: 1, enc: await aesEnc(LK.key, JSON.stringify(LK.bk))}));
          else localStorage.removeItem(BACKUP_KEY);
        } catch (_) {}
      }
    }
  })().finally(() => { LK.busy = null; });
  return LK.busy;
}
function alertBar(text){ const b = $("backupBar"); b.hidden = false; $("backupText").textContent = text; }

/* ---------- 計算 ---------- */
const S = () => state.settings;
const hasData = () => state.tx.length + state.cardUses.length + state.balances.length + state.fixed.length > 0;
function startKey(){
  const ds = [...state.tx.map(t => t.date), ...state.cardUses.map(c => c.date), ...state.balances.map(b => b.date)].filter(Boolean).sort();
  return ds.length ? monthKey(ds[0]) : monthKey(todayIso());
}
// month があるのは年1回の固定費（その月だけ引き落とす）
const fixedActive = (f, key) => (!f.from || key >= f.from) && (!f.to || key <= f.to) && (!f.month || Number(key.slice(5)) === Number(f.month));
// 年1回の固定費の月割り（1か月分）。毎月の「使えるお金」から先に取り分けておく
const yearShare = f => Math.ceil(Number(f.amt) / 12);
// 年1回の固定費のうち、from〜to（to は含まない）の間に引き落とし（カードはその月の利用）が来ないもの＝月割りで取り分けるもの
function yearlyToSave(from, to){
  return state.fixed.filter(f => f.month).filter(f => {
    // これから1年のうちに、まだ引き落としがあるものだけ
    const ks = keysAround(from, addDays(from, 370)).filter(k => fixedActive(f, k) && k >= monthKey(from));
    if (!ks.length) return false;
    if (f.method === CARD_METHOD) return !ks.some(k => k >= monthKey(from) && k <= monthKey(addDays(to, -1)));
    return !ks.some(k => { const d = fixedDate(f, k); return d && d > from && d < to; });
  });
}
const fixedAmt = (f, key) => f.over && f.over[key] != null ? Number(f.over[key]) : Number(f.amt);
const activeFixed = key => state.fixed.filter(f => f.method !== CARD_METHOD && fixedActive(f, key)).map(f => Object.assign({}, f, {amt: fixedAmt(f, key)}));
function fixedDate(f, key){
  if (f.method === CARD_METHOD || !f.day || !fixedActive(f, key)) return null;
  const [y, m] = key.split("-").map(Number);
  return adjustWeekday(isoOf(y, m, Math.min(Number(f.day), daysIn(y, m))), f.rule);
}
/* カード：締め日（0 は月末）までの利用を、締めた月の lag か月後の pay 日に請求する */
function cardInfo(name){
  const i = S().cardInfo[name] || {};
  return {close: Number(i.close) || 0, lag: Number(i.lag) === 2 ? 2 : 1, pay: Number(i.pay) || 27, rule: i.rule === "prev" ? "prev" : "next", account: i.account && S().accounts.includes(i.account) ? i.account : S().accounts[0]};
}
const allCards = () => { const c = S().cards.slice(); state.cardUses.forEach(u => { if (u.card && !c.includes(u.card)) c.push(u.card); }); return c; };
const isCard = name => S().cards.includes(name);
function billKeyOfUse(card, iso){
  const i = cardInfo(card), d = parts(iso)[2];
  const closeKey = i.close === 0 || d <= i.close ? monthKey(iso) : addMonthKey(monthKey(iso), 1);
  return addMonthKey(closeKey, i.lag);
}
function cardPayDate(card, billKey){
  const [y, m] = billKey.split("-").map(Number);
  const i = cardInfo(card);
  return adjustWeekday(isoOf(y, m, Math.min(i.pay, daysIn(y, m))), i.rule);
}
// 締め日の選択肢：1〜30日と月末。29日・30日締めは、その日がない月（2月など）は月末に締める
const CLOSE_OPTS = [[0, "月末"], ...[...Array(30)].map((_, d) => [d + 1, d >= 28 ? `${d + 1}日（ない月は月末）` : `${d + 1}日`])];
function closeLabel(card){ const i = cardInfo(card); return `${i.close ? i.close + "日" : "月末"}締め・${i.lag === 2 ? "翌々月" : "翌月"}${dayText(i.pay)}払い（休日は${i.rule === "prev" ? "前" : "次"}の平日）`; }
const cardFixed = card => state.fixed.filter(f => f.method === CARD_METHOD && (card == null || f.card === card));
// カード払いの固定費のうち、その月の利用にまだ記録されていないもの。
// 「この固定費の引き落とし」とひも付けた利用（c.fx）があるときだけ記録済みとみなす（同じ金額の別の買い物では消さない）
function cardFixedPending(card, key){
  const linked = new Set(state.cardUses.filter(c => c.card === card && c.fx && monthKey(c.date) === key).map(c => c.fx));
  return cardFixed(card).filter(f => fixedActive(f, key) && !linked.has(f.id)).map(f => Object.assign({}, f, {amt: fixedAmt(f, key)}));
}
// まだひも付いていないカード払いの固定費で、金額が同じもの（利用の入力画面で「固定費の引き落としですか？」と聞く）
function fxCandidates(card, iso, amt, selfId){
  if (!card || !iso || !amt) return [];
  const key = monthKey(iso);
  const linked = new Set(state.cardUses.filter(c => c.id !== selfId && c.card === card && c.fx && monthKey(c.date) === key).map(c => c.fx));
  return cardFixed(card).filter(f => fixedActive(f, key) && !linked.has(f.id) && fixedAmt(f, key) === Number(amt));
}
const billKeyOfTx = t => t.billKey || monthKey(t.date);
// カードの利用1件を、カテゴリごとの部分に分ける（内訳がなければ1件のまま）
function cuParts(c){
  const base = c.cat || CARD_OTHER, total = Number(c.amt) || 0;
  const sp = Array.isArray(c.splits) ? c.splits.filter(x => Number(x.amt)) : [];
  if (!sp.length) return [{cat: base, amt: total, memo: c.memo || ""}];
  const out = sp.map(x => ({cat: x.cat || CARD_OTHER, amt: Number(x.amt), memo: x.memo || c.memo || ""}));
  const rest = total - sum(out, x => x.amt);
  if (rest > 0) out.push({cat: base, amt: rest, memo: c.memo || ""});
  return out;
}
// billKey の月に引き落とされる card の請求。「カード払い」の記録（確定額）があればそれ、なければ利用＋カード払いの固定費で見込む
function cardBill(card, billKey){
  const i = cardInfo(card), usage = addMonthKey(billKey, -i.lag);
  const uses = state.cardUses.filter(c => c.card === card && billKeyOfUse(card, c.date) === billKey);
  const fx = usage >= startKey() ? sum(cardFixedPending(card, usage), f => f.amt) : 0;
  const est = sum(uses, c => c.amt) + fx;
  const conf = state.tx.filter(t => t.cat === CARD_PAY && t.card === card && billKeyOfTx(t) === billKey);
  const base = {card, key: billKey, date: cardPayDate(card, billKey), account: i.account, estimate: est, known: est, uses, fixedItems: usage >= startKey() ? cardFixedPending(card, usage) : []};
  // 試算の仮の利用（id "sim"）は、確定額を入れた月でも上乗せする（確定後に使った分として扱う）
  const simAdd = sum(uses.filter(c => c.id === "sim"), c => c.amt);
  return conf.length ? Object.assign(base, {amt: sum(conf, t => t.amt) + simAdd, confirmed: true, conf, simAdd}) : Object.assign(base, {amt: est, confirmed: false, conf: [], simAdd: 0});
}
const isSaving = a => S().savings.includes(a);
function lastBalance(asOfMs){
  const list = state.balances.filter(b => b.at <= asOfMs).sort((a, b) => a.at - b.at);
  return list[list.length - 1] || null;
}
// 最新の残高記録に、その後の記録・固定費・カード請求を足し引きして「今の残高」を推定する
function estimate(asOf, asOfMs){
  const accts = S().accounts;
  const rec = lastBalance(asOfMs);
  const vals = {}; accts.forEach(a => vals[a] = rec ? Number(rec.vals[a] || 0) : 0);
  const recAt = rec ? rec.at : -Infinity, recDate = rec ? rec.date : null;
  const move = (acct, n) => { if (!acct || isCard(acct)) return; vals[acct] = (vals[acct] || 0) + n; };
  let since = 0;
  state.tx.forEach(t => {
    if (t.date > asOf) return;                        // 未来の日付は、その日が来るまで引かない
    // 過去の日付で後から入れた分も、残高記録より後に入れていれば反映。
    // ただし「記録した残高に反映済み」と答えた分（inBal）は、その日付の時点の出来事として扱う（二重に引かない）
    const eff = t.inBal ? isoMs(t.date) : Math.max(isoMs(t.date), t.at || 0);
    if (eff <= recAt || eff > asOfMs) return;
    if (t.cat === MOVE) { move(t.pay, -t.amt); move(t.to, t.amt); }
    else move(t.pay, t.cat === INCOME ? t.amt : -t.amt);
    since++;
  });
  if (recDate) {
    keysAround(recDate, asOf).forEach(k => {
      state.fixed.forEach(f => { const d = fixedDate(f, k); if (d && d > recDate && d <= asOf) { move(f.method, -fixedAmt(f, k)); since++; } });
      allCards().forEach(card => {
        const b = cardBill(card, k);
        if (b.date > recDate && b.date <= asOf && !b.confirmed && b.amt) { move(b.account, -b.amt); since++; }
      });
    });
  }
  const usable = accts.filter(a => !isSaving(a));
  return {vals, total: sum(accts, a => vals[a] || 0), usable: sum(usable, a => vals[a] || 0), saving: sum(accts.filter(isSaving), a => vals[a] || 0), rec, since};
}
/* ---------- 予定の支出・収入（仮）（docs/specs/temps.md） ----------
   まだ起きていない見込み（例：来月の飲み会、友だちから返してもらうお金）。今日以降の日付の分だけ「使えるお金」に入れる。
   日付を過ぎた分は計算に入れず、記録するか消すように知らせる（実際に使った額は記録で数える。二重にしない） */
let NO_TEMPS = false;   // 「予定（仮）を入れなかったら」を出すときだけ true
const tempLive = () => NO_TEMPS ? [] : state.temps.filter(t => t.date >= todayIso());
const tempPast = () => state.temps.filter(t => t.date < todayIso()).sort((a, b) => a.date.localeCompare(b.date));
// お金が動く日と口座：カードで払う予定の支出は、そのカードの引き落とし日に引き落とし口座から出ていく
function tempWhen(t){
  if (t.kind === "out" && isCard(t.pay)) return {date: cardPayDate(t.pay, billKeyOfUse(t.pay, t.date)), acct: cardInfo(t.pay).account, card: t.pay};
  return {date: t.date, acct: t.pay};
}
const tempLabel = t => `${t.name || (t.kind === "in" ? "収入" : "支出")}（仮）`;
// 予定（仮）を入れなかった場合の「使えるお金」（比べて見せる用）
function freeWithoutTemps(){ const keep = NO_TEMPS; NO_TEMPS = true; try { return freeMoney(); } finally { NO_TEMPS = keep; } }

// 明日〜end までの引き落とし予定（予定の支出（仮）は今日の分から）
function schedule(today, end){
  const items = [];
  keysAround(today, end).forEach(k => {
    state.fixed.forEach(f => { const d = fixedDate(f, k); if (d && d > today && d <= end) items.push({date: d, name: f.name, amt: fixedAmt(f, k), acct: f.method, fixed: f, key: k}); });
    allCards().forEach(card => {
      const b = cardBill(card, k);
      if (b.date <= today || b.date > end) return;
      // 確定額のうち今日までの日付で記録した分は、もう残高から引いてある
      const amt = b.confirmed ? sum(b.conf.filter(t => t.date > today), t => t.amt) + b.simAdd : b.amt;
      if (amt) items.push({date: b.date, name: `${card}（${b.confirmed ? "確定" : "予想"}）`, amt, acct: b.account, card, key: k});
    });
  });
  state.tx.forEach(t => {
    if (t.date <= today || t.date > end || t.cat === INCOME || t.cat === CARD_PAY) return;
    if (t.cat === MOVE) { if (!isSaving(t.pay) && isSaving(t.to)) items.push({date: t.date, name: t.memo || `${t.to}へ移動`, amt: t.amt, acct: t.pay}); return; }
    items.push({date: t.date, name: t.memo || t.cat, amt: t.amt, acct: t.pay, txId: t.id});
  });
  tempLive().forEach(t => {
    if (t.kind !== "out") return;
    const w = tempWhen(t);
    if (w.date >= today && w.date <= end) items.push({date: w.date, name: tempLabel(t), amt: Number(t.amt) || 0, acct: w.acct, temp: t, card: w.card});
  });
  return items.sort((a, b) => a.date.localeCompare(b.date));
}
// 収入の予定：毎月の収入（その月の日付。休日なら前後にずらす）と、1回だけの予定
function incomeDate(inc, key){
  if (!fixedActive(inc, key) || !inc.day) return null;
  const [y, m] = key.split("-").map(Number);
  return adjustWeekday(isoOf(y, m, Math.min(Number(inc.day), daysIn(y, m))), inc.rule);
}
function incomeEvents(from, to){
  const out = [];
  keysAround(from, to).forEach(k => state.incomes.forEach(inc => { const d = incomeDate(inc, k); if (d && d >= from && d <= to) out.push({date: d, name: inc.name, amt: Number(inc.amt) || 0, acct: inc.account, inc}); }));
  state.plans.forEach(p => { if (p.date >= from && p.date <= to) out.push({date: p.date, name: p.name, amt: Number(p.amt) || 0, acct: p.account, plan: p}); });
  // 試算で「この日の収入がまだ入っていなかったら」を確かめるときだけ、その日の収入を外す
  return out.filter(e => !isSaving(e.acct) && e.date !== SIM_SKIP_INCOME).sort((a, b) => a.date.localeCompare(b.date));
}
// 予定日を過ぎたのに、まだ記録されていない収入（7日前まで）
function missedIncomes(){
  const today = todayIso();
  // 名前が同じ収入、または同じ口座でだいたい同じ金額（±30%）の収入が記録されていれば「入った」とみなす。
  // 同じ口座への別の入金（例：給料の日に副業）だけでは消さない。1件の記録は1つの予定にしか使わない
  const used = new Set();
  return incomeEvents(addDays(today, -7), today).filter(e => {
    const hit = state.tx.find(t => !used.has(t.id) && t.cat === INCOME && t.date >= addDays(e.date, -5) && t.date <= today &&
      (t.memo === e.name || (t.pay === e.acct && e.amt && Math.abs(t.amt - e.amt) <= e.amt * 0.3)));
    if (hit) used.add(hit.id);
    return !hit;
  });
}
// until：「これ買って大丈夫？」で、カードの引き落としなどが先の日になるとき、見込みの期間をそこまで延ばす（ホームの表示では使わない）
function freeMoney(until){
  const today = todayIso(), est = estimate(today, Date.now());
  const st = S(), save = Number(st.save) || 0;
  const coming = incomeEvents(addDays(today, 1), addDays(today, 400));
  const valid = coming.length > 0;
  const nextEv = coming[0] || null;
  const next = valid ? nextEv.date : addDays(today, 30);
  const afterEnd = until && until > addMonth(next) ? until : addMonth(next);
  // 貯金用の口座から払うものは、使えるお金から引かない
  const all = schedule(today, addDays(afterEnd, -1));
  const items = all.filter(i => !i.acct || !isSaving(i.acct));
  // 口座ごとに、収入と引き落としを日付順に足し引きして、足りなくなる引き落としに印を付ける
  // （合計では足りていても、引き落とし口座にお金がないと落ちない）
  const bal = Object.assign({}, est.vals), shorts = [];
  // 予定の収入（仮）：次の収入日は変えずに、その日に口座へ入るものとして足す
  const tIns = tempLive().filter(t => t.kind === "in" && t.date < afterEnd);
  const evs = [...incomeEvents(addDays(today, 1), addDays(afterEnd, -1)).map(e => ({date: e.date, acct: e.acct, n: e.amt, inc: 1})),
    ...tIns.map(t => ({date: t.date, acct: t.pay, n: Number(t.amt) || 0, inc: 1})),
    ...all.map(i => ({date: i.date, acct: i.acct, n: -i.amt, item: i})),
    // 未来の日付で記録した口座の間の移動も、その日に動かす（貯金用への移動の「出る側」は上の予定に入っている）
    ...state.tx.filter(t => t.cat === MOVE && t.date > today && t.date < afterEnd).flatMap(t => {
      const inSched = !isSaving(t.pay) && isSaving(t.to);
      return [...(inSched ? [] : [{date: t.date, acct: t.pay, n: -t.amt, mv: 1}]), {date: t.date, acct: t.to, n: t.amt, inc: 1}];
    })]
    .sort((a, b) => a.date.localeCompare(b.date) || (b.inc || 0) - (a.inc || 0));
  // lows：口座ごとに、期間中でいちばん少なくなる額と、はじめてマイナスになる日（移動プランに使う）
  const lows = {};
  Object.keys(bal).forEach(a => { lows[a] = {min: bal[a], neg: bal[a] < 0 ? today : ""}; });
  evs.forEach(e => {
    if (!e.acct || isCard(e.acct) || !(e.acct in bal)) return;
    bal[e.acct] += e.n;
    if (e.item && bal[e.acct] < 0) { e.item.short = Math.min(e.item.amt, -bal[e.acct]); shorts.push(e.item); }
    const l = lows[e.acct]; if (bal[e.acct] < l.min) l.min = bal[e.acct];
    if (bal[e.acct] < 0 && !l.neg) l.neg = e.date;
  });
  const before = items.filter(i => i.date < next), after = items.filter(i => i.date >= next);
  // 先取り貯金：この収入から次の収入までの間に、もう貯金用の口座へ移した分は引かない
  const lastInc = incomeEvents(addDays(today, -45), today).pop();
  const since = lastInc ? lastInc.date : addDays(today, -30);
  // 次の収入日の前日までの日付で記録した貯金用への移動（未来の日付も）は「移す予定」として数え、二重に引かない
  const moved = sum(state.tx.filter(t => t.cat === MOVE && t.date >= since && t.date < next && !isSaving(t.pay) && isSaving(t.to)), t => t.amt);
  const saveLeft = Math.max(0, save - moved);
  // 年1回の出費：この期間に引き落としがないものは、1か月分（1/12）を先に取り分ける
  const yearly = yearlyToSave(today, next), yearSave = sum(yearly, yearShare);
  const tempIn = tIns.filter(t => t.date < next && !isSaving(t.pay)), tempInAfter = tIns.filter(t => t.date >= next && !isSaving(t.pay));
  const free = est.usable - sum(before, i => i.amt) + sum(tempIn, t => t.amt) - saveLeft - yearSave;
  const days = Math.max(1, daysBetween(today, next));
  const afterInc = coming.filter(e => e.date >= next && e.date < afterEnd);
  // 先取り貯金は1か月に1回（見込みの期間を延ばしたときは、その月数分）
  const months = Math.max(1, Math.round(daysBetween(next, afterEnd) / 30.4));
  const afterFree = free + sum(afterInc, e => e.amt) + sum(tempInAfter, t => t.amt) - sum(after, i => i.amt) - save * months - sum(yearlyToSave(addDays(next, -1), afterEnd), yearShare) * months;
  return {valid, today, next, nextEv, afterEnd, shorts, lows, days, yearly, yearSave, free, tempIn, tempInAfter, saveLeft, moved, perDay: Math.floor(free / days), before, after, afterInc, afterFree,
    afterPerDay: Math.floor(afterFree / Math.max(1, daysBetween(next, afterEnd))), est};
}
// 月の集計：記録（収入・カード払い以外）＋カードの利用（利用した月）＋固定費＋カード請求のうち利用を記録していない分
// toToday：今月は、今日より後の日付の記録・カード利用と、まだ引き落とし日が来ていない固定費を入れない（振り返りの「今日まで」）
function monthStats(key, toToday){
  const tday = todayIso(), inDay = d => monthKey(d) === key && !(toToday && d > tday);
  const inc = sum(state.tx.filter(t => t.cat === INCOME && inDay(t.date)), t => t.amt);
  const cats = {};
  const add = (c, n) => { if (n) cats[c] = (cats[c] || 0) + n; };
  state.tx.forEach(t => { if (inDay(t.date) && t.cat !== INCOME && t.cat !== CARD_PAY && t.cat !== MOVE) add(t.cat, t.amt); });
  state.cardUses.forEach(c => { if (inDay(c.date) && c.date) cuParts(c).forEach(p => add(p.cat, p.amt)); });
  const counted = k => k >= startKey() && k <= monthKey(todayIso());
  if (counted(key)) {
    const t0 = todayIso();
    activeFixed(key).forEach(f => { if (!(toToday && key === monthKey(t0) && (fixedDate(f, key) || "") > t0)) add(f.cat, f.amt); });
    allCards().forEach(card => cardFixedPending(card, key).forEach(f => add(f.cat, f.amt)));
  }
  allCards().forEach(card => {
    const b = cardBill(card, key);
    if (b.confirmed) add(CARD_OTHER, Math.max(0, b.amt - b.known));
  });
  const list = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  // 今月のうち、まだ引き落とし日が来ていない固定費（「今月の支出」に予定として含まれている分）
  const today = todayIso();
  const planned = !toToday && key === monthKey(today) && counted(key) ? sum(activeFixed(key).filter(f => (fixedDate(f, key) || "") > today), f => f.amt) : 0;
  return {inc, exp: sum(list, x => x[1]), cats: list, planned};
}

/* ---------- 予算（カテゴリごとの月の上限） ----------
   使った額は monthStats と同じ数え方（記録・カードの利用・今月の固定費。「今月の使い道」と同じ）。80%以上で注意、超えたら赤 */
const BUDGET_WARN = 0.8;
const budgetOf = c => Number((S().budgets || {})[c]) || 0;
const hasBudgets = () => S().cats.some(c => budgetOf(c));
function budgetRows(key, extra, toToday){
  const used = Object.fromEntries(monthStats(key, toToday).cats);
  return S().cats.filter(c => budgetOf(c)).map(c => {
    const b = budgetOf(c), u = (used[c] || 0) + (extra && extra[c] || 0);
    return {cat: c, budget: b, used: u, left: b - u, ratio: u / b, level: u > b ? "over" : u >= b * BUDGET_WARN ? "warn" : "ok"};
  });
}
const budgetText = r => r.left >= 0 ? `残り ${fmtYen(r.left)}／予算 ${fmtYen(r.budget)}` : `${fmtYen(-r.left)} 超え／予算 ${fmtYen(r.budget)}`;
function budgetGauge(r){
  const g = el("div", "bGauge " + r.level), i = el("i");
  i.style.width = Math.min(100, r.ratio * 100).toFixed(1) + "%"; g.appendChild(i);
  g.setAttribute("role", "img"); g.setAttribute("aria-label", `予算の${Math.round(r.ratio * 100)}%`);
  return g;
}
// 記録したあとに出す一言（80%を超えた・予算を超えた）
function budgetNote(cat, iso){
  if (!budgetOf(cat)) return "";
  const r = budgetRows(monthKey(iso)).find(x => x.cat === cat);
  const m = Number(monthKey(iso).slice(5, 7)) + "月";
  if (!r || r.level === "ok") return "";
  return r.level === "over" ? ` ${m}の${cat}は予算を${fmtYen(-r.left)}超えました。` : ` ${m}の${cat}が予算の${Math.floor(r.ratio * 100)}%になりました（残り${fmtYen(r.left)}）。`;
}

/* ---------- 共通の表示部品 ---------- */
function chips(box, list, get, set, cls){
  box.innerHTML = "";
  list.forEach(name => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = name; b.dataset.v = name;
    if (cls && cls(name)) b.className = cls(name);
    b.setAttribute("aria-pressed", String(get() === name));
    // 押したら、その場で選択の色だけ付け直す（set の中で画面を作り直しても、古い状態で上書きしない）
    b.addEventListener("click", () => {
      set(name);
      if (!b.isConnected) return;
      box.querySelectorAll(":scope > button[data-v]").forEach(x => x.setAttribute("aria-pressed", String(get() === x.dataset.v)));
    });
    box.appendChild(b);
  });
}
function show(box, ok, text){ box.hidden = false; box.className = "msg " + (ok ? "ok" : "err"); box.textContent = text; }
// 金額の欄：数字だけにする。マイナスを入れたら黙って消さずに知らせる
// 金額の入力欄：全角の数字も受け付ける。小数点は切り捨てて知らせる。signed なら先頭のマイナスを残す（残高用）
function moneyInput(inp, signed){
  inp.addEventListener("input", () => {
    let raw = String(inp.value).replace(/[０-９．－]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/[−ー]/g, "-");
    const neg = signed && /^\s*-/.test(raw);
    if (!signed && /-/.test(raw)) minusWarn(inp, "マイナスは入れられません（「-」は消しました）。返品・返金は「収入」で記録するか、元の記録の金額を直してください。");
    else if (/[.]/.test(raw)) minusWarn(inp, "1円未満は記録できません。小数点から後ろは切り捨てて記録します。");
    else clearWarn(inp, !digits(raw));
    // 小数点のあとも見えるまま残す（消して続けて打つと 100.5 → 1005 になってしまうため）
    const v = digits(raw), frac = /[.]/.test(raw) ? "." + raw.split(".").slice(1).join("").replace(/[^0-9]/g, "") : "";
    inp.value = v || frac ? (neg ? "-" : "") + (v ? Number(v).toLocaleString("ja-JP") : "0") + frac : neg ? "-" : "";
  });
}
const signedVal = v => { const d = digits(v); return d ? (/^\s*-/.test(String(v)) ? -Number(d) : Number(d)) : null; };
// 知らせを出した直後（続けて数字を打っている間）は残し、少したってから直した・空にしたときに消す
function clearWarn(inp, now){ const host = inp.closest(".amountBox, label") || inp, w = host.nextElementSibling; if (w && w.classList.contains("minusWarn") && (now || Date.now() - w._at > 1500)) w.remove(); }
function minusWarn(inp, text){
  const host = inp.closest(".amountBox, label") || inp;
  let w = host.nextElementSibling;
  if (!w || !w.classList.contains("minusWarn")) { w = el("div", "msg err minusWarn"); w.setAttribute("role", "alert"); host.after(w); }
  w._at = Date.now();
  w.textContent = text || "マイナスは入れられません（「-」は消しました）。返品・返金は「収入」で記録するか、元の記録の金額を直してください。";
  clearTimeout(w._t); w._t = setTimeout(() => w.remove(), 6000);
}
function el(tag, cls, text){ const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function tappable(row, fn){
  row.tabIndex = 0; row.setAttribute("role", "button");
  row.addEventListener("click", fn);
  row.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } });
}
// guard：閉じてよいかを返す（保存していない変更があるときなどに止める）。close(true) は確かめずに閉じる
function sheet(bg, closeBtn, onClose, guard){
  const close = force => { if (force !== true && guard && !guard()) return; bg.hidden = true; document.body.classList.remove("locked"); if (onClose) onClose(); };
  closeBtn.addEventListener("click", () => close());
  bg.addEventListener("click", e => { if (e.target === bg) close(); });
  // 全画面のページは、いちばん上に出ているものだけ閉じる（設定の上に使い方を開いているとき、両方閉じないように）
  // Escape 1回で閉じるのは1枚だけ（閉じたあとに下のページが一番上になっても、続けて閉じない）
  // ページの上に開いている小さな画面（シート）があれば、先にそちらを閉じる
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.kbClosed || bg.hidden) return;
    if (bg.classList.contains("page") && (!bg.classList.contains("pageOn") || document.querySelector(".sheetBg:not(.page):not([hidden])"))) return;
    e.kbClosed = true; close();
  });
  return close;
}
// 全画面のページ（設定・使い方）は、ページ全体のスクロールで表示する。
// iPhone で画面のいちばん上（時計のあたり）を押すと上に戻る動きは、ページ全体のスクロールにしか効かないため
const pageStack = [];
function openPage(bg){
  // もう開いているページをもう一度開くときは、積み直さない（閉じる1回で元に戻れるように）
  const had = pageStack.findIndex(x => x.bg === bg);
  pageStack.push(had >= 0 ? pageStack.splice(had, 1)[0] : {bg, y: window.scrollY});
  document.querySelectorAll(".page.pageOn").forEach(x => x.classList.remove("pageOn"));
  bg.hidden = false; bg.classList.add("pageOn"); document.body.classList.add("pageOpen"); document.body.classList.remove("locked");
  window.scrollTo(0, 0);
}
function closePage(bg){
  const i = pageStack.findIndex(x => x.bg === bg); if (i < 0) return;
  const {y} = pageStack.splice(i, 1)[0];
  bg.classList.remove("pageOn");
  const top = pageStack[pageStack.length - 1];
  if (top) top.bg.classList.add("pageOn"); else document.body.classList.remove("pageOpen");
  window.scrollTo(0, y);
}
// シートを開いたら、下のお知らせは消す（シートに重なって押せなかった。12/18 2回目レビュー）
function openSheet(bg){ if (typeof hideToast === "function") hideToast(); bg.hidden = false; document.body.classList.add("locked"); const s = bg.querySelector(".sheet"); if (s) s.scrollTop = 0; }
// カテゴリの色：設定のカテゴリの順に、見分けやすい12色を割り当てる（「カード（カテゴリ未設定）」は灰色）
const CAT_COLORS = ["#3B82F6","#F97316","#10B981","#EAB308","#EC4899","#8B5CF6","#EF4444","#06B6D4","#84CC16","#F59E0B","#6366F1","#14B8A6"];
function catColor(name){
  if (name === CARD_OTHER) return "var(--s0)";
  let i = S().cats.indexOf(name);
  if (i < 0) { i = 0; for (const ch of String(name)) i = (i * 31 + ch.charCodeAt(0)) >>> 0; }
  return CAT_COLORS[i % CAT_COLORS.length];
}
const outCats = extra => { const c = S().cats; return extra && !c.includes(extra) ? [...c, extra] : c; };
const pays = extra => { const a = S().accounts; return extra && !a.includes(extra) ? [...a, extra] : a; };
const yenStr = n => n ? Number(n).toLocaleString("ja-JP") : "";
// ありえない日付（1年より先・2000年より前）は保存しない。PC の日付欄では年に6桁も入れられるため（12/18 2999年の予定が入った）
const FAR_MSG = "日付を確かめてください（入れられるのは2000年から1年先までです）。";
const farDate = iso => !!iso && (iso > addDays(todayIso(), 366) || iso < "2000-01-01");
function line(dateText, title, sub, amt, opts = {}){
  const row = el("div", "line" + (opts.tap ? " tap" : ""));
  const t = el("span", "t", title);
  if (sub) { const c = el("span", "c", sub); if (opts.subWarn) c.classList.add("warn"); if (opts.subBad) c.classList.add("bad"); t.appendChild(c); }
  const v = el("span", "num amt", opts.plus ? "+" + fmtYen(amt) : fmtYen(amt)); if (opts.plus) v.classList.add("plus"); if (opts.move) v.classList.add("move");
  row.append(el("span", "d num", dateText), t, v);
  if (opts.tap) tappable(row, opts.tap);
  return row;
}

/* ---------- タブ ---------- */
const TABS = [["tAdd","vAdd"],["tFixed","vFixed"],["tHome","vHome"]];
const SUBS = ["vTxAll","vBillAll"];
function showTab(tid){
  TABS.forEach(([t, v]) => { const on = t === tid; $(t).setAttribute("aria-selected", String(on)); $(v).hidden = !on; });
  SUBS.forEach(v => $(v).hidden = true);
  window.scrollTo(0, 0);
  if (tid === "tFixed") setTimeout(fxNavMark, 0);
}
function openSub(vid){
  TABS.forEach(([t, v]) => { $(t).setAttribute("aria-selected", String(t === "tFixed")); $(v).hidden = true; });
  SUBS.forEach(v => $(v).hidden = v !== vid);
  window.scrollTo(0, 0);
}
// 「お金の状況」はいつも「使えるお金」から開く（前に振り返りを見ていても）
const goTab = t => { showTab(t); if (t === "tHome") showChk("now"); };
TABS.forEach(([t]) => $(t).addEventListener("click", () => goTab(t)));
$("freeLine").addEventListener("click", () => goTab("tHome"));
// 記録する画面から「これ買って大丈夫？」へ1回で（12/18 2回目レビュー E）
$("freeBuy").addEventListener("click", () => openBuy());
// タブの位置（12/18）：初期値は「画面の下」（利用者が iPhone の Safari・ホーム画面で確かめて決定）。スマホの幅のときだけ下に固定する。
// 左右のスワイプでタブを移るのは、上でも下でも（スマホの幅のとき）
const narrow = () => matchMedia("(max-width: 899px)").matches;
const tabsBottom = () => S().tabPos !== "top" && narrow();
function renderTabPos(){
  const b = S().tabPos !== "top";
  $("tpTop").setAttribute("aria-pressed", String(!b)); $("tpBottom").setAttribute("aria-pressed", String(b));
  document.documentElement.classList.toggle("tabsBottom", b);
}
$("tpTop").addEventListener("click", () => { change(st => st.settings.tabPos = "top"); renderTabPos(); });
$("tpBottom").addEventListener("click", () => { change(st => st.settings.tabPos = "bottom"); renderTabPos(); });
// 文字を入れている間は下のタブを隠す（キーボードの上にタブが乗って入力欄を隠さないように）
const typing = el => el && el.matches && el.matches("input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=button]),textarea,select");
// キーボードが出ているか：入力欄にいて、画面の高さが縮んだとき（PC や、キーボードの出ない操作ではタブを隠さない）
let kbW = 0, kbMax = 0;
function kbCheck(){
  const w = window.innerWidth, h = Math.min(window.innerHeight, window.visualViewport ? window.visualViewport.height : 1e9);
  if (w !== kbW) { kbW = w; kbMax = 0; }
  if (!typing(document.activeElement)) kbMax = Math.max(kbMax, window.innerHeight);
  const open = typing(document.activeElement) && kbMax > 0 && h < kbMax - 120;
  document.documentElement.classList.toggle("kbOpen", open);
}
kbCheck();
document.addEventListener("focusin", () => setTimeout(kbCheck, 0));
document.addEventListener("focusout", () => setTimeout(kbCheck, 0));
window.addEventListener("resize", kbCheck);
if (window.visualViewport) window.visualViewport.addEventListener("resize", kbCheck);
// 左右のスワイプでタブを移る。シート・入力欄・横に動かせる部品の上と、画面の端（iPhone の「戻る」の操作）は除く
let swipe = null;
document.addEventListener("touchstart", e => {
  swipe = null;
  if (!narrow() || e.touches.length !== 1) return;
  const t = e.touches[0], el = e.target;
  if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
  if (document.querySelector(".sheetBg:not([hidden])") || SUBS.some(v => !$(v).hidden)) return;
  if (!el.closest || el.closest("input,textarea,select,.tabs,[data-noswipe]")) return;
  for (let n = el; n && n !== document.body; n = n.parentElement) if (n.scrollWidth > n.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return;
  swipe = {x: t.clientX, y: t.clientY, at: Date.now()};
}, {passive: true});
document.addEventListener("touchend", e => {
  if (!swipe) return;
  const t = e.changedTouches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y, dt = Date.now() - swipe.at; swipe = null;
  if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.5 || dt > 800) return;
  const ids = TABS.map(x => x[0]), cur = ids.findIndex(id => $(id).getAttribute("aria-selected") === "true"), next = cur + (dx < 0 ? 1 : -1);
  if (cur < 0 || next < 0 || next >= ids.length) return;
  goTab(ids[next]);
}, {passive: true});
document.querySelectorAll(".back").forEach(b => b.addEventListener("click", () => showTab("tFixed")));
$("openFx").addEventListener("click", () => openSetPage("pgFx"));
$("moreBill").addEventListener("click", () => { renderBillsAll(); openSub("vBillAll"); });
$("moreTx").addEventListener("click", () => { txShow = 50; renderTxAll(); openSub("vTxAll"); });

function showChk(which){
  const look = which === "look";
  $("cNow").setAttribute("aria-pressed", String(!look)); $("cLook").setAttribute("aria-pressed", String(look));
  $("pNow").hidden = look; $("pLook").hidden = !look;
}
$("cNow").addEventListener("click", () => showChk("now"));
$("cLook").addEventListener("click", () => showChk("look"));
function goBank(){ showTab("tAdd"); bankForm(true); setTimeout(() => $("bankSec").scrollIntoView({behavior: "smooth", block: "start"}), 50); }
$("goBank").addEventListener("click", goBank);

/* ---------- 確認：使えるお金 ---------- */
// 「使えるお金」の金額は隠せる（人に画面を見られるときなど）。隠したかどうかは設定に保存する
const freeHidden = () => !!S().hideFree;
const freeYen = n => freeHidden() ? "¥ ••••••" : fmtYen(n);
// 金額を隠すボタンは右上の1つだけ（12/18 2回目レビュー。3か所にあって迷った）
function renderHide(){
  const h = freeHidden();
  $("hideTop").setAttribute("aria-pressed", String(h)); $("hideTop").classList.toggle("shut", h);
  $("hideTop").setAttribute("aria-label", h ? "すべての画面の金額を表示する" : "すべての画面の金額を隠す");
}
$("hideTop").addEventListener("click", () => { change(st => st.settings.hideFree = !freeHidden()); renderAll(); });
// 隠しているときは「履歴・予定」「振り返り」の金額も伏せる（12/18 隠しても履歴では全部見えていた）。描き直したら、そのたびに伏せ直す
const MASK_VIEWS = ["vFixed", "vTxAll", "vBillAll", "pLook"];
function maskViews(){ if (freeHidden()) MASK_VIEWS.forEach(id => maskAmounts($(id), true)); }
const maskObs = new MutationObserver(maskViews);
MASK_VIEWS.forEach(id => maskObs.observe($(id), {childList: true, subtree: true, characterData: true}));
// 「記録する」の画面の金額（今の残高・残高の入力欄の薄い数字・よく使う記録・前回の金額）も隠す。入力中の金額は隠さない
function maskAdd(){
  renderHide();
  if (!freeHidden()) return;
  maskAmounts($("vAdd"));
  $("bankInputs").querySelectorAll("input").forEach(i => { if (/[0-9]/.test(i.placeholder) && i.placeholder.startsWith("いま")) i.placeholder = "いま ••••••"; });
}
// 隠しているときは「使えるお金」の画面にある金額（残高・収入・支出・引き落とし・使い道・内訳）をすべて伏せる
const MASK = "¥\u00A0••••••";
function maskAmounts(root, deep){
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const re = /[-−+＋]?\s?¥\s?[0-9][0-9,]*/g, man = /[0-9][0-9.,]*万/g;
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (re.test(n.nodeValue)) { re.lastIndex = 0; n.nodeValue = n.nodeValue.replace(re, MASK); }
    if (deep && man.test(n.nodeValue) && !(n.parentElement && n.parentElement.closest(".hint"))) { man.lastIndex = 0; n.nodeValue = n.nodeValue.replace(man, "••万"); }
    // 予算の「何%使ったか」も伏せる（金額を隠しても割合から金額がわかるため。12/18 2回目レビュー）
    // 変わるときだけ書く（同じ値でも書くと MutationObserver が呼び続けて固まる）
    if (/[0-9]%/.test(n.nodeValue) && n.parentElement && n.parentElement.closest(".lBud, .bNote, .bLeft, .buyBud")) n.nodeValue = n.nodeValue.replace(/[0-9]+%/g, "••%");
  }
  // カレンダーのマスの金額（¥が付かない数字）
  if (deep) root.querySelectorAll(".pcal span.a, .lcal span.a, span.a").forEach(x => { if (/[0-9]/.test(x.textContent)) x.textContent = "•••"; });
}
let SCHED_ALL = false;
function renderHome(){
  renderHide();
  const f = freeMoney(), today = f.today, st = S(), noBal = !f.est.rec;
  $("freeDays").textContent = f.valid ? `${md(f.next)}まで あと${f.days}日` : "収入の予定が未設定";
  $("freeMain").hidden = noBal; $("noBal").hidden = !noBal;
  $("freeWarn").hidden = noBal || f.valid;
  $("freeWarn").textContent = "収入の予定を入れると、次の収入日まで使えるお金を計算します（いまは30日分で計算しています）。";
  $("freeAmt").textContent = freeYen(f.free); $("freeAmt").classList.toggle("bad", f.free < 0 && !freeHidden());
  $("freePerDay").textContent = `1日あたり ${freeYen(f.perDay)}`;
  // 記録する画面の一番上にも1行（押すと「お金の状況」の使えるお金へ）
  $("freeLine").hidden = noBal; $("freeBuy").hidden = noBal;
  $("freeLineT").textContent = f.valid ? `次の収入まで使える ${freeYen(f.free)}（あと${f.days}日）` : `30日分で使える ${freeYen(f.free)}`;
  $("freeLine").classList.toggle("bad", f.free < 0 && !freeHidden());
  // 計算の内訳：何から何を引いた金額か
  $("freeBd").hidden = noBal;
  if (!noBal) {
    const bd = $("freeBdBody"); bd.innerHTML = "";
    const row = (k, v, sub, cls) => { const r = el("div", "bdRow" + (cls ? " " + cls : "")); const a = el("span", "", k); if (sub) a.appendChild(el("small", "", sub)); r.append(a, el("span", "num", v)); bd.appendChild(r); };
    const last = addDays(f.next, -1);
    bd.appendChild(el("p", "bdNote", `期間：今日（${md(today)}）〜 ${md(last)}${f.valid ? "（次の収入の前日）" : "（収入の予定がないので30日分）"}・${f.days}日`));
    row("今の残高（使う口座の合計）", fmtYen(f.est.usable), f.est.rec ? `${md(f.est.rec.date)}の残高の記録${f.est.since ? "＋その後の入出金・引き落とし" : ""}` : "");
    if (st.savings.length) row("貯金用の口座", fmtYen(f.est.saving), "使えるお金には含めていません", "muted");
    const reg = f.before.filter(i => !i.temp), tOut = f.before.filter(i => i.temp);
    row(`− ${md(last)}までの引き落とし`, fmtYen(sum(reg, i => i.amt)), reg.length ? reg.map(i => `${md(i.date)} ${i.name}`).join("、") : "なし");
    if (tOut.length) row("− 予定（仮）の支出", fmtYen(sum(tOut, i => i.amt)), tOut.map(i => `${md(i.temp.date)} ${i.temp.name}${i.card ? `（${i.card}・${md(i.date)}に引き落とし）` : ""}`).join("、"));
    if (f.tempIn.length) row("＋ 予定（仮）の収入", fmtYen(sum(f.tempIn, t => t.amt)), f.tempIn.map(t => `${md(t.date)} ${t.name}`).join("、"));
    if (f.yearSave) row("− 年1回の出費の月割り", fmtYen(f.yearSave), f.yearly.map(x => `${x.name}（毎年${x.month}月 ${fmtYen(Number(x.amt))}）÷12`).join("、"));
    if (st.save) row("− 先に分けておく貯金", fmtYen(f.saveLeft), f.saveLeft ? (f.moved ? `毎月${fmtYen(st.save)}のうち${fmtYen(f.moved)}は移動済み` : `毎月${fmtYen(st.save)}`) : "今回の分は貯金用の口座へ移動済み");
    row("＝ 使えるお金", freeYen(f.free), `÷ ${f.days}日 ＝ 1日あたり ${freeYen(f.perDay)}`, "total");
  }
  $("fxWarn").hidden = noBal || state.fixed.length > 0;
  renderTempHome(f, noBal);
  // 引き落とし口座の不足
  const sh = noBal ? [] : f.shorts;
  $("shortWarn").hidden = !sh.length;
  if (sh.length) {
    const s0 = sh[0];
    $("shortText").textContent = `${md(s0.date)} ${s0.name}の引き落としで、${s0.acct}が${fmtYen(s0.short)}足りなくなります。前日までに${s0.acct}へ移しておきましょう。` + (sh.length > 1 ? `（ほかに${sh.length - 1}件、下の一覧に赤字で出ています）` : "");
    $("shortMove").dataset.to = s0.acct;
  }
  renderAccBars(f, noBal);
  const incSum = sum(f.afterInc, e => e.amt);
  if (!noBal && f.valid && incSum) {
    $("afterBox").hidden = false;
    const names = [...new Set(f.afterInc.map(e => e.name))].join("・");
    // 短く：見出し（いつからいつまで）・金額・ただし書き（何が入って、何を前提にした額か）
    $("afterK").textContent = `${md(f.next)}の収入のあと（${md(addDays(f.afterEnd, -1))}まで）`;
    // 12/18 2回目レビュー：小さく。1日あたりは出さず、ただし書きも短く
    $("afterH").textContent = `${names} ${freeYen(incSum)}が入り、それまでほかに使わなかった場合`;
    $("afterAmt").textContent = freeYen(f.afterFree);
  } else $("afterBox").hidden = true;
  $("goIncome").textContent = f.valid ? "収入の予定・先に分けておく貯金" : "収入の予定を入れる";

  const key = monthKey(today);
  // 今の残高（合計）は「口座ごとのお金」の上に出す。今月の収入・支出・使い道は「振り返り」へ（12/18 使えるお金の画面を短く）
  $("bank").textContent = noBal ? "未入力" : fmtYen(f.est.total);
  $("bankNote").textContent = f.est.rec ? (S().savings.length ? `うち貯金用 ${fmtYen(f.est.saving)}` : `${md(f.est.rec.date)}の記録${f.est.since ? "＋その後の入出金" : ""}`) : "";
  renderBudgets(key);

  const sb = $("sched"); sb.innerHTML = "";
  if (!f.before.length && !f.after.length) sb.innerHTML = '<span class="empty">予定されている引き落としはありません。固定費やカードの利用を入れると、ここに出ます。</span>';
  const sline = i => line(md(i.date), i.name, i.short ? `${i.acct}で${fmtYen(i.short)}不足` : i.temp ? `予定（仮）・${i.card ? `${i.card}で${md(i.temp.date)}に払う予定・` : ""}${i.acct}` : i.acct || "", i.amt, {subWarn: !!i.short, subBad: !!i.short, tap: i.temp ? () => openTemp(i.temp) : null});
  f.before.forEach(i => sb.appendChild(sline(i)));
  // 収入が入ったあとの分は先に3件だけ。残りは「すべて見る」で開く（一覧が長くなりすぎるため）。不足のある行は必ず出す
  if (f.after.length && f.valid) {
    sb.appendChild(el("div", "divider", "収入が入ったあと"));
    const SHOW = 3, many = f.after.length > SHOW + 1;
    f.after.forEach((i, n) => { const r = sline(i); r.classList.add("later"); if (many && !SCHED_ALL && n >= SHOW && !i.short) r.hidden = true; sb.appendChild(r); });
    if (many) {
      const hid = f.after.filter((i, n) => n >= SHOW && !i.short).length;
      const b = el("button", "link left schedMore", SCHED_ALL ? "閉じる" : `収入が入ったあとの予定をすべて見る（あと${hid}件）`); b.type = "button"; b.setAttribute("aria-expanded", String(SCHED_ALL));
      b.addEventListener("click", () => { SCHED_ALL = !SCHED_ALL; renderHome(); if (!SCHED_ALL) $("schH").scrollIntoView({block: "start"}); });
      sb.appendChild(b);
    }
  }
  if (freeHidden()) maskAmounts($("pNow"));
}
moneyInput($("sSave")); $("sSave").addEventListener("input", e => e.target.dataset.touched = "1");
$("saveSet").addEventListener("click", () => {
  const v = Number(digits($("sSave").value)) || 0;
  change(st => st.settings.save = v);
  delete $("sSave").dataset.touched;
  show($("setMsg"), true, v ? `毎月先に分けておく貯金を ${fmtYen(v)} にしました。` : "先に分けておく貯金なしにしました。");
  renderAll();
});
$("fxWarnAdd").addEventListener("click", () => { showTab("tFixed"); openFx(null); });
// 「使えるお金」の画面：予定（仮）を入れたときは、入れなかった場合の金額も小さく出す。日付を過ぎた予定は、記録するか消すように知らせる
function renderTempHome(f, noBal){
  const live = state.temps.filter(t => t.date >= f.today), past = tempPast();
  const n = $("tempNote");
  n.hidden = noBal || !live.length;
  if (!n.hidden) {
    // 「仮の支出と収入も入れた金額」だと分かるように、計算に入れた仮の支出・収入の合計を出す。件数は今回の計算に入るものだけ数える（12/18）
    const f0 = freeWithoutTemps(), tOut = f.before.filter(i => i.temp && !isSaving(i.acct)), tIn = f.tempIn;
    const nIn = tOut.length + tIn.length, nLater = f.valid ? live.filter(t => !isSaving(tempWhen(t).acct) && tempWhen(t).date >= f.next && tempWhen(t).date < f.afterEnd).length : 0;
    // 収入のあとの期間より先（例：3/1 に引き落とすカード払い）は、どちらの金額にも入らない。件数も数えない（12/18 2回目レビュー）
    const nFar = f.valid ? live.filter(t => !isSaving(tempWhen(t).acct) && tempWhen(t).date >= f.afterEnd).length : 0;
    const parts = [tOut.length ? `支出 −${freeYen(sum(tOut, i => i.amt))}` : "", tIn.length ? `収入 ＋${freeYen(sum(tIn, t => t.amt))}` : ""].filter(Boolean);
    const later = (nLater ? `${md(f.next)}より後の予定（仮）${nLater}件は「収入のあと」に入れています。` : "") + (nFar ? `${md(addDays(f.afterEnd, -1))}より先の${nFar}件は、まだ計算に入れていません。` : "");
    // 上の箱の注記は1行だけ（12/18 2回目レビュー）。入れなかった場合の金額と、収入のあと・それより先の件数は「計算の内訳」に
    $("tempNoteText").textContent = nIn ? `予定（仮）${nIn}件（${parts.join("・")}）を入れた金額です ›` : (later ? "予定（仮）は収入のあとの分だけです ›" : "貯金用の口座の予定（仮）は、使えるお金には入れていません。");
    const bd = $("freeBdBody"); if (bd && !bd.hidden) { const pn = el("p", "hint tempBdNote", (nIn ? `予定（仮）を入れないと ${freeYen(f0.free)} です。` : "") + later); if (pn.textContent) bd.appendChild(pn); }
  }
  const pn = $("tempPast");
  pn.hidden = !past.length;
  if (past.length) $("tempPastText").textContent = `日付を過ぎた予定（仮）があります：${past.slice(0, 2).map(t => `${md(t.date)} ${t.name}`).join("、")}${past.length > 2 ? ` ほか${past.length - 2}件` : ""}。過ぎた予定は計算に入れていません。実際に使った・入ったら記録し、なくなったら消してください。`;
  $("tempAdd").textContent = live.length ? `予定（仮）${live.length}件` : "予定（仮）を入れる";
}
function goTemps(){ showTab("tFixed"); fxShow("tmpSec"); }
$("tempAdd").addEventListener("click", () => state.temps.length ? goTemps() : openTemp(null, "out"));
$("tempPastGo").addEventListener("click", goTemps);
// 注記を押すと「計算の内訳」を開く
tappable($("tempNote"), () => { const d = $("freeBd"); if (d.hidden) return; d.open = true; setTimeout(() => d.scrollIntoView({behavior: "smooth", block: "start"}), 30); });
$("shortMove").addEventListener("click", () => $("movePlan").scrollIntoView({behavior: "smooth", block: "start"}));
// 自分で移動を記録する（移動プランが作れないとき・別の口座から移したいとき）
function moveByHand(to){
  showTab("tAdd"); setKind("move");
  if (to && S().accounts.includes(to)) { toAcct = to; if (pay === to) pay = S().accounts.find(a => a !== to && !isSaving(a)) || S().accounts.find(a => a !== to); renderAddChips(); }
  $("amt").focus();
}
/* ---------- 口座ごとのお金（3色のバー）と移動プラン ----------
   バー：今の残高のうち「次の収入日の前日までに、この口座から引き落とされる予定の分（濃い色）」と「残り（黄色）」。
   予定の分が残高より多いときは、足りない分を赤で足す */
function renderAccBars(f, noBal){
  const box = $("accBars"), sec = $("accSec"); box.textContent = "";
  const accts = S().accounts.filter(a => (f.est.vals[a] || 0) !== 0 || f.before.some(i => i.acct === a));
  sec.hidden = noBal || !accts.length;
  if (sec.hidden) return;
  // 予定に入れた口座の間の移動（明日〜次の収入日の前日）も、バーの計算に入れる（移動プランを予定に入れても「不足」が残っていた, 12/18）
  // 貯金用の口座への移動の「出る側」は、引き落とし予定（f.before）にもう入っているので、ここでは数えない
  const mv = {};
  state.tx.filter(t => t.cat === MOVE && t.date > f.today && t.date < f.next).forEach(t => {
    if (!(!isSaving(t.pay) && isSaving(t.to))) mv[t.pay] = (mv[t.pay] || 0) - t.amt;
    mv[t.to] = (mv[t.to] || 0) + t.amt;
  });
  accts.forEach(a => {
    const now = Math.round(f.est.vals[a] || 0), move = mv[a] || 0, have = now + move, keep = sum(f.before.filter(i => i.acct === a), i => i.amt);
    const lack = Math.max(0, keep - Math.max(0, have)), rest = Math.max(0, have - keep);
    const total = Math.max(1, Math.max(0, have) + lack);
    const row = el("div", "accRow"); row.dataset.acct = a;
    const head = el("div", "accHead");
    head.append(el("span", "accName", a + (isSaving(a) ? "（貯金用）" : "")), el("span", "num", fmtYen(now)));
    const bar = el("div", "accBar"); bar.setAttribute("role", "img");
    bar.setAttribute("aria-label", `${a}：${move ? `移動の予定 ${move > 0 ? "＋" : "−"}${fmtYen(Math.abs(move))}、` : ""}出ていく予定 ${fmtYen(Math.min(keep, Math.max(0, have)))}、残り ${fmtYen(rest)}${lack ? `、不足 ${fmtYen(lack)}` : ""}`);
    [["keep", Math.min(keep, Math.max(0, have))], ["rest", rest], ["lack", lack]].forEach(([k, v]) => { if (v > 0) { const i = el("i", "seg_" + k); i.style.width = (v / total * 100).toFixed(2) + "%"; bar.appendChild(i); } });
    const note = el("div", "accNote");
    // 引き落としの予定がない口座は「引き落とし予定 ¥0」を出さない（同じ行が並んでごちゃつくため）
    if (move) note.appendChild(el("span", "k0", `移動の予定 ${move > 0 ? "＋" : "−"}${fmtYen(Math.abs(move))}`));
    if (keep) note.appendChild(el("span", "k1", `出ていく予定 ${fmtYen(keep)}`));
    note.appendChild(el("span", lack ? "k3" : "k2", lack ? `不足 ${fmtYen(lack)}` : `残り ${fmtYen(rest)}`));
    row.append(head, bar, note); box.appendChild(row);
  });
  renderMovePlan(f);
}
// 移動プラン：足りなくなる口座ごとに、期間中ずっと余裕のある口座から「いつまでに・いくら」移せばよいかを出す
function movePlan(f){
  const spare = {}, plan = [];
  Object.entries(f.lows).forEach(([a, l]) => { if (l.min > 0 && !isCard(a)) spare[a] = Math.floor(l.min); });
  Object.entries(f.lows).filter(([a, l]) => l.min < 0 && !isCard(a)).sort((x, y) => x[1].neg.localeCompare(y[1].neg)).forEach(([to, l]) => {
    let left = Math.ceil(-l.min);
    // 前の日までに移す（今日がもうその日なら今日）
    const by = l.neg > f.today ? addDays(l.neg, -1) : f.today;
    const from = Object.keys(spare).filter(a => a !== to && spare[a] > 0).sort((x, y) => isSaving(x) - isSaving(y) || spare[y] - spare[x]);
    for (const a of from) {
      if (left <= 0) break;
      // 千円単位に切り上げる（移す元に余裕があるときだけ）
      const x = Math.min(spare[a], left), amt = Math.min(spare[a], Math.ceil(x / 1000) * 1000);
      plan.push({from: a, to, amt, by, need: x, saving: isSaving(a)});
      spare[a] -= amt; left -= amt;
    }
    if (left > 0) plan.push({to, amt: left, by, none: true});
  });
  return plan;
}
function renderMovePlan(f){
  const box = $("movePlan"); box.textContent = "";
  const plan = movePlan(f);
  box.hidden = !plan.length;
  if (!plan.length) return;
  box.appendChild(el("h3", "", "移動プラン（足りなくなる前に移す）"));
  plan.forEach(m => {
    const row = el("div", "mvRow" + (m.none ? " none" : ""));
    if (m.none) {
      row.append(el("p", "", `${md(m.by)}までに${m.to}へ ${fmtYen(m.amt)} 必要ですが、ほかの口座にも余裕がありません。収入日まで支出を控えるか、収入の予定を確かめてください。`));
      const b = el("button", "btn ghost small", "自分で移動を記録する"); b.type = "button"; b.addEventListener("click", () => moveByHand(m.to)); row.appendChild(b);
    } else {
      row.append(el("p", "", `${m.by === f.today ? "今日" : md(m.by) + "までに"}、${m.from}${m.saving ? "（貯金用）" : ""} → ${m.to}へ ${fmtYen(m.amt)}`));
      // なぜこの金額か（12/18 2回目レビュー：不足額と移す額が違って見えた）
      if (m.amt !== m.need) row.appendChild(el("p", "mvWhy", `${m.to}の不足 ${fmtYen(m.need)} を千円単位に切り上げた額です`));
      const b = el("button", "btn primary small", "この移動を予定に入れる"); b.type = "button";
      b.addEventListener("click", () => addPlannedMove(m));
      row.appendChild(b);
    }
    box.appendChild(row);
  });
  box.appendChild(el("p", "hint", "予定に入れた移動は、その日から残高に反映します。実際に移す日が違ったら「履歴・予定」から直せます。"));
}
function addPlannedMove(m){
  const rec = {id: newId(), date: m.by, memo: "移動プラン", cat: MOVE, amt: m.amt, pay: m.from, to: m.to, at: Date.now(), plan: 1};
  if (!change(st => st.tx.push(rec))) return;
  renderAll();
  toast(`${m.by === todayIso() ? "今日" : md(m.by)}の移動（${m.from} → ${m.to} ${fmtYen(m.amt)}）を予定に入れました。`, () => { change(st => { st.tx = st.tx.filter(x => x.id !== rec.id); }); renderAll(); });
}
$("goIncome").addEventListener("click", () => { showTab("tFixed"); setTimeout(() => $("incH").scrollIntoView({behavior: "smooth", block: "start"}), 50); });
/* ---------- 確認：振り返り ---------- */
let lookMonth = null, lookOpen = "", calDay = "", lookMode = "today";
function lookMonths(){ return monthsFrom(startKey(), monthKey(todayIso())); }
// 月末までに入る予定の収入（まだ記録していないもの）。「月末の見込み」に足す
function pendingIncomes(key){
  const today = todayIso(), end = addDays(addMonthKey(key, 1) + "-01", -1);
  if (key !== monthKey(today)) return [];
  const used = new Set();
  return [...missedIncomes().filter(e => monthKey(e.date) === key), ...incomeEvents(addDays(today, 1), end)].filter(e => {
    const hit = state.tx.find(t => !used.has(t.id) && t.cat === INCOME && t.date > today && Math.abs(daysBetween(e.date, t.date)) <= 5 &&
      (t.memo === e.name || (t.pay === e.acct && e.amt && Math.abs(t.amt - e.amt) <= e.amt * 0.3)));
    if (hit) used.add(hit.id);
    return !hit;
  });
}
function lookDetails(name, key, toToday){
  const items = [], tday = todayIso(), inDay = d => monthKey(d) === key && !(toToday && d > tday);
  state.tx.forEach(t => { if (t.cat === name && inDay(t.date)) items.push([t.date, t.memo || name, t.pay, t.amt]); });
  state.cardUses.forEach(c => { if (inDay(c.date)) cuParts(c).forEach(p => { if (p.cat === name) items.push([c.date, p.memo || "カードの利用", c.card, p.amt]); }); });
  if (key >= startKey() && key <= monthKey(todayIso())) [...activeFixed(key).filter(f => !(toToday && key === monthKey(tday) && (fixedDate(f, key) || "") > tday)), ...allCards().flatMap(c => cardFixedPending(c, key))].forEach(f => { if (f.cat === name) items.push(["", f.name, "毎月の固定費", f.amt]); });
  // 確定した請求額が、記録したカードの利用より多い分（monthStats と同じ計算。明細の合計がカテゴリの金額と合うように）
  if (name === CARD_OTHER) allCards().forEach(card => { const b = cardBill(card, key); const n = b.confirmed ? Math.max(0, b.amt - b.known) : 0; if (n) items.push([b.date, "請求額のうち、利用を記録していない分", card, n]); });
  return items.sort((a, b) => (b[0] || "9").localeCompare(a[0] || "9"));
}
// 使えるお金の画面の予算：超えそう・超えたカテゴリだけ（全部は「振り返り」）。タップで予算を直す
function renderBudgets(key){
  const bb = $("budgets"); bb.innerHTML = "";
  const all = budgetRows(key), rows = all.filter(r => r.level !== "ok").sort((a, b) => b.ratio - a.ratio);
  $("budSec").hidden = !all.length;
  $("budgetGo").textContent = "予算をすべて見る（振り返り） ›";
  if (!all.length) return;
  if (!rows.length) bb.appendChild(el("span", "empty", "今月は、どのカテゴリも予算の80%より下です。"));
  rows.forEach(r => {
    const row = el("div", "bRow " + r.level); row.dataset.cat = r.cat;
    const top = el("div", "bTop"), a = el("span", "dotName"), dot = el("i", "dot");
    dot.style.background = catColor(r.cat); a.append(dot, el("span", "", r.cat));
    top.append(a, el("span", "bLeft num", budgetText(r)));
    row.append(top, budgetGauge(r));
    if (r.level !== "ok") row.appendChild(el("span", "bNote", r.level === "over" ? "予算を超えています" : `予算の${Math.floor(r.ratio * 100)}%を使いました`));
    tappable(row, () => openBudget(r.cat)); row.title = `${r.cat}の予算を直す`;
    bb.appendChild(row);
  });
}
function renderLook(){
  const months = lookMonths();
  if (!lookMonth || !months.includes(lookMonth)) lookMonth = months[months.length - 1];
  // 今月は［今日まで］［月末の見込み］を切り替える（初めは今日まで。12/18 大きな数字に、まだ引き落とされていない固定費が入っていて分かりにくかった）
  const isCur = lookMonth === monthKey(todayIso()), full = monthStats(lookMonth), toToday = isCur && lookMode === "today";
  const idx = months.indexOf(lookMonth), m = toToday ? monthStats(lookMonth, true) : full;
  const pend = isCur ? sum(activeFixed(lookMonth).filter(f => (fixedDate(f, lookMonth) || "") > todayIso()), f => f.amt) : 0;
  $("lMode").hidden = !isCur;
  $("lToday").setAttribute("aria-pressed", String(lookMode === "today")); $("lEnd").setAttribute("aria-pressed", String(lookMode !== "today"));
  $("mH").textContent = `${lookMonth.slice(0, 4)}年${Number(lookMonth.slice(5, 7))}月`;
  $("mPrev").disabled = $("calPrev").disabled = idx <= 0; $("mNext").disabled = $("calNext").disabled = idx >= months.length - 1;
  $("calM").textContent = `${Number(lookMonth.slice(5, 7))}月`;
  // 月末の見込み：まだの固定費に加えて、月末までに入る予定の収入も足す（12/18 2回目レビュー。給料日前に赤字に見えた）。予定（仮）は記録ではないので入れない
  const pInc = isCur && !toToday ? sum(pendingIncomes(lookMonth), e => e.amt) : 0;
  const incShow = m.inc + pInc, bal = incShow - m.exp;
  $("lInc").textContent = fmtYen(incShow); $("lExp").textContent = fmtYen(m.exp); $("lBal").textContent = fmtYen(bal);
  $("lBal").classList.toggle("good", bal >= 0); $("lBal").classList.toggle("bad", bal < 0);
  const futN = isCur ? state.tx.filter(t => monthKey(t.date) === lookMonth && t.date > todayIso() && t.cat !== MOVE && t.cat !== CARD_PAY).length + state.cardUses.filter(c => monthKey(c.date) === lookMonth && c.date > todayIso()).length : 0;
  const pIncAll = isCur ? sum(pendingIncomes(lookMonth), e => e.amt) : 0;
  const parts2 = toToday ? [pend ? `まだ引き落とされていない固定費 ${fmtYen(pend)}` : "", pIncAll ? `まだの収入 ${fmtYen(pIncAll)}` : "", futN ? `明日からの日付の記録${futN}件` : ""].filter(Boolean) : [];
  $("lNote").hidden = !(toToday ? parts2.length : (pend || pInc || futN));
  $("lNote").textContent = toToday ? `${parts2.join("・")}は入っていません（「月末の見込み」で入れた金額を見られます）。`
    : `${[pend ? `まだの固定費 −${fmtYen(pend)}` : "", pInc ? `まだの収入 ＋${fmtYen(pInc)}` : "", futN ? `明日からの日付の記録${futN}件` : ""].filter(Boolean).join("・")}を入れた、月末の見込みです（予定（仮）は入れていません）。`;

  const box = $("lCats"); box.innerHTML = "";
  if (!m.cats.length) box.innerHTML = '<span class="empty">この月の支出はありません。</span>';
  const max = Math.max(1, ...m.cats.map(c => c[1]));
  // 予算のあるカテゴリは、バーを「予算の何%か」の1本にして、残りを文字でも出す。予算を超えたカテゴリを一番上に
  const buds = Object.fromEntries(budgetRows(lookMonth, null, toToday).map(r => [r.cat, r]));
  const isOver = n => buds[n] && buds[n].level === "over" ? 1 : 0;
  [...m.cats].sort((x, y) => isOver(y[0]) - isOver(x[0])).forEach(([name, n]) => {
    const br = buds[name];
    const row = el("div", "cat tap" + (br ? " hasBud " + br.level : "")); row.setAttribute("aria-expanded", String(lookOpen === name)); row.dataset.cat = name;
    const a = el("span", "dotName"); const dot = el("i", "dot"); dot.style.background = catColor(name); a.append(dot, el("span", "", name));
    let bar;
    if (br) bar = budgetGauge(br);
    else { bar = el("div", "bar"); const i = el("i"); i.style.width = (n / max * 100).toFixed(1) + "%"; i.style.background = catColor(name); bar.appendChild(i); }
    row.append(a, bar, el("span", "num", fmtYen(n)));
    tappable(row, () => { lookOpen = lookOpen === name ? "" : name; renderLook(); });
    box.appendChild(row);
    if (br) {
      const bl = el("div", "lBud " + br.level);
      if (br.level !== "ok") { const mk = svgEl("svg", {viewBox: "0 0 24 24", class: "budMark", role: "img", "aria-label": br.level === "over" ? "予算を超えています" : "予算の80%を超えました"}); mk.append(svgEl("circle", {cx: 12, cy: 12, r: 11}), svgEl("path", {d: "M12 6.5v7M12 17v.5"})); bl.appendChild(mk); }
      // 12/18 2回目レビュー：「何%使ったか」を先に、短く
      bl.appendChild(el("span", "num", br.left >= 0 ? `${Math.round(br.ratio * 100)}%使用・残り ${fmtYen(br.left)}` : `${Math.round(br.ratio * 100)}%使用・${fmtYen(-br.left)} 超え`));
      box.appendChild(bl);
    }
    if (lookOpen === name) {
      const det = el("div", "ledger det");
      const items = lookDetails(name, lookMonth, toToday);
      if (!items.length) det.appendChild(el("span", "empty", name === CARD_OTHER ? "カードの請求額のうち、カードの利用として記録していない分です。" : "明細はありません。"));
      items.forEach(([iso, memo, sub, amt]) => {
        const l = el("div", "line"), t = el("span", "t", memo);
        if (sub) t.appendChild(el("span", "c", " " + sub));
        l.append(el("span", "d num", iso ? md(iso) : "毎月"), t, el("span", "num", fmtYen(amt)));
        det.appendChild(l);
      });
      box.appendChild(det);
    }
  });
  renderDonut(m);
  renderCal();
  renderTrend(months);
}
$("lToday").addEventListener("click", () => { lookMode = "today"; renderLook(); });
$("lEnd").addEventListener("click", () => { lookMode = "end"; renderLook(); });
function lookStep(n){ const ms = lookMonths(), i = ms.indexOf(lookMonth) + n; if (i >= 0 && i < ms.length) { lookMonth = ms[i]; lookOpen = ""; renderLook(); } }
$("calPrev").addEventListener("click", () => lookStep(-1));
$("calNext").addEventListener("click", () => lookStep(1));
$("mPrev").addEventListener("click", () => { const ms = lookMonths(), i = ms.indexOf(lookMonth); if (i > 0) { lookMonth = ms[i - 1]; lookOpen = ""; renderLook(); } });
$("mNext").addEventListener("click", () => { const ms = lookMonths(), i = ms.indexOf(lookMonth); if (i < ms.length - 1) { lookMonth = ms[i + 1]; lookOpen = ""; renderLook(); } });

const SVGNS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs, text){ const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (text != null) e.textContent = text; return e; }
function renderDonut(m){
  const box = $("lDonut"); box.innerHTML = "";
  if (!m.exp) return;
  const R = 62, C = 2 * Math.PI * R, gap = 2;
  const svg = svgEl("svg", {viewBox: "0 0 160 160", width: "160", height: "160", role: "img", "aria-label": "この月の支出の割合"});
  const g = svgEl("g", {transform: "rotate(-90 80 80)"});
  let off = 0;
  m.cats.forEach(([name, n]) => {
    const len = n / m.exp * C, vis = Math.max(len - gap, 0.6);
    const c = svgEl("circle", {r: R, cx: 80, cy: 80, fill: "none", stroke: catColor(name), "stroke-width": 24, "stroke-dasharray": `${vis} ${C - vis}`, "stroke-dashoffset": String(-off), class: "dseg"});
    c.appendChild(svgEl("title", {}, `${name}  ${fmtYen(n)}（${Math.round(n / m.exp * 100)}%）`));
    c.addEventListener("click", () => { lookOpen = name; renderLook(); });
    if (lookOpen && lookOpen !== name) c.style.opacity = ".35";
    g.appendChild(c); off += len;
  });
  svg.appendChild(g);
  svg.appendChild(svgEl("text", {x: 80, y: 74, "text-anchor": "middle", class: "dk"}, "支出"));
  svg.appendChild(svgEl("text", {x: 80, y: 96, "text-anchor": "middle", class: "dv"}, fmtYen(m.exp)));
  box.appendChild(svg);
}
function renderTrend(months){
  const box = $("lTrend"); box.innerHTML = "";
  const sel = months.indexOf(lookMonth);
  const start = Math.max(0, Math.min(sel - 5, months.length - 12));
  // 今月は、上の［今日まで］［月末の見込み］と同じ数え方にする
  const data = months.slice(start, start + 12).map(k => { const cur = k === monthKey(todayIso()), tt = cur && lookMode === "today", s = monthStats(k, tt); return {k, inc: s.inc + (cur && !tt ? sum(pendingIncomes(k), e => e.amt) : 0), exp: s.exp}; });
  const top = Math.max(1, ...data.map(d => Math.max(d.inc, d.exp)));
  const step = [10000, 20000, 50000, 100000, 200000, 500000].find(s => s * 3 >= top) || Math.ceil(top / 3 / 100000) * 100000;
  const max = step * Math.ceil(top / step);
  const W = 320, H = 180, L = 34, Rt = 316, T = 10, B = 146;
  const y = n => B - (n / max) * (B - T);
  const svg = svgEl("svg", {viewBox: `0 0 ${W} ${H}`, width: "100%", role: "img", "aria-label": "月ごとの収入と支出"});
  for (let s = 0; s <= max; s += step) {
    svg.appendChild(svgEl("line", {x1: L, x2: Rt, y1: y(s), y2: y(s), class: s ? "grid" : "base"}));
    svg.appendChild(svgEl("text", {x: L - 4, y: y(s) + 4, "text-anchor": "end", class: "ax"}, s ? manYen(s) : "0"));
  }
  const gw = (Rt - L) / Math.max(data.length, 1), bw = Math.min(12, gw * 0.3);
  data.forEach((d, i) => {
    const cx = L + gw * i + gw / 2, on = d.k === lookMonth;
    const grp = svgEl("g", {class: "tg", tabindex: "0", role: "button"});
    grp.appendChild(svgEl("title", {}, `${Number(d.k.slice(5, 7))}月  収入 ${fmtYen(d.inc)}  支出 ${fmtYen(d.exp)}`));
    grp.appendChild(svgEl("rect", {x: cx - gw / 2 + 1, y: T - 6, width: gw - 2, height: H - T + 4, rx: 6, class: on ? "hit on" : "hit"}));
    if (d.inc) grp.appendChild(svgEl("rect", {x: cx - bw - 1, y: y(d.inc), width: bw, height: Math.max(B - y(d.inc), 1), rx: 2, fill: "var(--inc)"}));
    if (d.exp) grp.appendChild(svgEl("rect", {x: cx + 1, y: y(d.exp), width: bw, height: Math.max(B - y(d.exp), 1), rx: 2, fill: "var(--exp)"}));
    const mm = Number(d.k.slice(5, 7));
    grp.appendChild(svgEl("text", {x: cx, y: B + 15, "text-anchor": "middle", class: on ? "ax sel" : "ax"}, mm + "月"));
    if (mm === 1 || i === 0) grp.appendChild(svgEl("text", {x: cx, y: B + 28, "text-anchor": "middle", class: "ax"}, d.k.slice(0, 4)));
    const go = () => { lookMonth = d.k; lookOpen = ""; renderLook(); };
    grp.addEventListener("click", go);
    grp.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    svg.appendChild(grp);
  });
  box.appendChild(svg);
}
function dayItems(iso){
  const items = [];
  state.tx.forEach(t => { if (t.date === iso && t.cat !== CARD_PAY && t.cat !== MOVE) items.push([t.cat, t.memo || t.cat, t.pay, t.amt, t.cat === INCOME]); });
  state.cardUses.forEach(c => { if (c.date === iso) cuParts(c).forEach(p => items.push([p.cat, p.memo || "カードの利用", c.card, p.amt, false])); });
  return items;
}
// カレンダーの表（振り返り・履歴・予定で共通）。info(iso) → {amt 使った金額, inc 収入あり, out 引き落としあり}
const weekStart = () => Number(S().weekStart) === 1 ? 1 : 0;
function calGrid(box, key, sel, info, onPick){
  box.innerHTML = "";
  const ws = weekStart(), [y, m] = key.split("-").map(Number), names = "日月火水木金土";
  for (let i = 0; i < 7; i++) box.appendChild(el("span", "wd", names[(i + ws) % 7]));
  const first = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() - ws + 7) % 7, days = daysIn(y, m);
  for (let i = 0; i < first; i++) box.appendChild(document.createElement("span"));
  const infos = [null]; for (let d = 1; d <= days; d++) infos.push(info(isoOf(y, m, d)));
  const max = Math.max(1, ...infos.slice(1).map(x => x.amt || 0)), today = todayIso();
  for (let d = 1; d <= days; d++) {
    const iso = isoOf(y, m, d), x = infos[d], n = x.amt || 0;
    const b = el("button"); b.type = "button";
    if (iso === today) b.classList.add("today");
    if (iso > today) b.classList.add("future");
    const hol = holidayName(iso); if (hol || dow(iso) === 0) b.classList.add("hol");
    b.setAttribute("aria-pressed", String(sel === iso));
    b.setAttribute("aria-label", `${m}月${d}日${hol ? "（" + hol + "）" : ""} 支出 ${fmtYen(n)}` + (x.inc ? "・収入あり" : "") + (x.out ? "・引き落としあり" : ""));
    if (hol) b.title = hol;
    if (n) b.style.background = `color-mix(in srgb, var(--exp) ${Math.round(12 + n / max * 48)}%, var(--bg))`;
    const dots = el("span", "dots"); if (x.inc) dots.appendChild(el("i", "in")); if (x.out) dots.appendChild(el("i", "out"));
    b.append(el("span", x.inc ? "inc" : "", String(d)), el("span", "a", n ? calYen(n) : ""), dots);
    b.addEventListener("click", () => onPick(iso));
    box.appendChild(b);
  }
}
function renderCal(){
  if (!calDay.startsWith(lookMonth)) calDay = "";
  calGrid($("lCal"), lookMonth, calDay, iso => { const it = dayItems(iso); return {amt: sum(it.filter(x => !x[4]), x => x[3]), inc: it.some(x => x[4])}; },
    iso => { calDay = calDay === iso ? "" : iso; renderCal(); });
  const det = $("lCalDay"); det.innerHTML = "";
  if (!calDay) { det.hidden = true; return; }
  det.hidden = false;
  const items = dayItems(calDay);
  det.appendChild(el("div", "fxH", `${md(calDay)}${holidayName(calDay) ? "（" + holidayName(calDay) + "）" : ""}　支出 ${fmtYen(sum(items.filter(x => !x[4]), x => x[3]))}`));
  if (!items.length) { det.appendChild(el("span", "empty", "この日の記録はありません。")); return; }
  items.forEach(([cat, memo, sub, amt, isInc]) => {
    const l = el("div", "line day"), t = el("span", "t", memo);
    t.appendChild(el("span", "c", " " + [cat, sub].filter(Boolean).join("・")));
    const v = el("span", "num", fmtYen(amt)); if (isInc) v.style.color = "var(--good)";
    l.append(t, v); det.appendChild(l);
  });
}

/* ---------- 履歴・予定：カレンダー（その日の記録と予定をタップして直す） ---------- */
const WD = "日月火水木金土";
// その日の予定：固定費（口座から）・収入の予定・カードの請求
function plannedOn(iso){
  const out = [];
  keysAround(iso, iso).forEach(key => {
    state.fixed.forEach(f => { if (fixedDate(f, key) === iso) out.push({type: "fixed", name: f.name, amt: fixedAmt(f, key), sub: `固定費・${f.method}`, f}); });
    state.incomes.forEach(inc => { if (incomeDate(inc, key) === iso) out.push({type: "inc", name: inc.name, amt: Number(inc.amt) || 0, sub: `毎月の収入の予定（目安）・${inc.account}`, inc}); });
    allCards().forEach(card => { const b = cardBill(card, key); if (b.date === iso && b.amt) out.push({type: "bill", name: `${card}の引き落とし`, amt: b.amt, sub: b.confirmed ? "確定" : "予想", confirmed: b.confirmed, card, key}); });
  });
  state.plans.forEach(p => { if (p.date === iso) out.push({type: "plan", name: p.name, amt: Number(p.amt) || 0, sub: `1回だけの収入・${p.account}`, p}); });
  // 予定の支出・収入（仮）は、使う日・入る日に出す（カードで払う予定も、使う日に出す）
  state.temps.forEach(t => { if (t.date === iso) out.push({type: t.kind === "in" ? "tempIn" : "tempOut", name: tempLabel(t), amt: Number(t.amt) || 0, sub: `予定（仮）・${t.pay}${iso < todayIso() ? "・日付を過ぎています（計算に入れていません）" : ""}`, t}); });
  return out;
}
// 同じカレンダーを2か所に出す：「履歴・予定」と「設定 → カレンダーの表示」（見ている月・日はそれぞれ別）
const PCALS = [
  {grid: "pCal", label: "pcalM", det: "pCalDay", prev: "pcalPrev", next: "pcalNext", m: "", d: ""},
  {grid: "vCal", label: "vcalM", det: "vCalDay", prev: "vcalPrev", next: "vcalNext", m: "", d: "", page: "pgView"}];
function renderPlanCal(){ PCALS.forEach(o => { if (!o.page || !$(o.page).hidden) drawPlanCal(o); }); }
function drawPlanCal(o){
  const today = todayIso();
  if (!o.m) o.m = monthKey(today);
  if (!o.d) o.d = today;
  $(o.label).textContent = `${o.m.slice(0, 4)}年${Number(o.m.slice(5))}月`;
  calGrid($(o.grid), o.m, o.d, iso => {
    const it = dayItems(iso), pl = plannedOn(iso);
    return {amt: sum(it.filter(x => !x[4]), x => x[3]), inc: it.some(x => x[4]) || pl.some(x => x.type === "inc" || x.type === "plan" || x.type === "tempIn"), out: pl.some(x => x.type === "fixed" || x.type === "bill" || x.type === "tempOut")};
  }, iso => { o.d = iso; drawPlanCal(o); });
  const det = $(o.det); det.innerHTML = "";
  if (!o.d.startsWith(o.m)) return;
  const iso = o.d, hol = holidayName(iso);
  const head = el("div", "secHead");
  head.append(el("h3", "dayH", `${Number(iso.slice(5, 7))}月${Number(iso.slice(8))}日（${WD[dow(iso)]}）${hol ? " " + hol : ""}`));
  const add = el("button", "btn secondary small", "＋ この日の記録を追加"); add.type = "button";
  add.addEventListener("click", () => {
    // 設定のページから押したときは、設定を閉じて「記録する」へ
    if (o.page) { closeSetPages(); if (!$("setBg").hidden) closeSettings(true); }
    showTab("tAdd"); $("date").value = iso; payHint(); $("amt").focus(); show($("saveMsg"), true, `${md(iso)}の記録として入れます。`);
  });
  det.append(head);
  const recs = allRecords().filter(x => x.date === iso);
  const box = el("div", "ledger");
  if (!recs.length) box.appendChild(el("span", "empty", "この日の記録はありません。"));
  recs.forEach(x => box.appendChild(recordLine(x)));
  det.append(box, add);
  // 確定したカードの請求は上の記録に出ているので、予定には重ねて出さない
  const pl = plannedOn(iso).filter(x => !(x.type === "bill" && x.confirmed));
  if (pl.length) {
    det.appendChild(el("div", "groupH", iso > today ? "この日の予定" : "この日の引き落とし・収入の予定"));
    const pb = el("div", "ledger");
    pl.forEach(x => {
      const tap = x.type === "fixed" ? () => openFx(x.f) : x.type === "inc" ? () => openInc(x.inc, "monthly") : x.type === "plan" ? () => openInc(x.p, "once") : x.t ? () => openTemp(x.t) : () => openBill(x.card, x.key);
      pb.appendChild(line("", x.name, x.sub, x.amt, {tap, plus: x.type === "inc" || x.type === "plan" || x.type === "tempIn"}));
    });
    det.appendChild(pb);
    if (pl.some(x => x.type === "inc" || x.type === "plan"))
      det.appendChild(el("p", "hint", "収入の予定の金額は目安です。実際に入った金額を記録すれば、残高と使えるお金はその金額で計算します。毎月の金額が変わったときは、予定をタップして直せます。"));
  }
}
PCALS.forEach(o => {
  $(o.prev).addEventListener("click", () => { o.m = addMonthKey(o.m, -1); drawPlanCal(o); });
  $(o.next).addEventListener("click", () => { o.m = addMonthKey(o.m, 1); drawPlanCal(o); });
});

// 上の項目ボタン：押すとその項目まで動き、いま見ている項目に色が付く
function navSpy(nav, scroller, offset){
  const btns = [...nav.querySelectorAll("button[data-go]")];
  const win = scroller === window;
  const top = t => win ? t.getBoundingClientRect().top : t.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  const viewH = () => win ? window.innerHeight : scroller.clientHeight;
  const atBottom = () => win ? window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 4 : scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
  // 色を付ける：押したボタンと、その項目の見出し（項目名）
  const paint = cur => {
    btns.forEach(b => {
      const on = b === cur, t = $(b.dataset.go);
      b.classList.toggle("on", on); b.setAttribute("aria-current", on ? "true" : "false");
      if (!t) return;
      const h = t.matches("h2,h3") ? t : t.querySelector("h2,h3");
      t.classList.toggle("navOn", on); if (h) h.classList.toggle("navOn", on);
    });
    if (cur) nav.scrollTo({left: cur.offsetLeft - nav.clientWidth / 2 + cur.offsetWidth / 2, behavior: "smooth"});
  };
  let pinned = null, pinTimer = 0;
  btns.forEach(b => b.addEventListener("click", () => {
    const t = $(b.dataset.go), y = top(t) - offset() - 8;
    pinned = b; paint(b);
    clearTimeout(pinTimer); pinTimer = setTimeout(() => { pinned = null; }, 1200);
    if (win) window.scrollTo({top: window.scrollY + y, behavior: "smooth"}); else scroller.scrollTo({top: scroller.scrollTop + y, behavior: "smooth"});
  }));
  const mark = () => {
    if (nav.offsetParent === null && getComputedStyle(nav).position !== "sticky") return;
    if (pinned) { clearTimeout(pinTimer); pinTimer = setTimeout(() => { pinned = null; }, 250); return; }   // 押して動いている間は、押した項目のまま
    const vis = btns.filter(b => { const t = $(b.dataset.go); return t && t.getClientRects().length; });
    let cur = vis[0];
    vis.forEach(b => { if (top($(b.dataset.go)) - offset() - 24 <= 0) cur = b; });
    // いちばん下まで来たら、画面に見えている最後の項目
    if (atBottom()) vis.forEach(b => { if (top($(b.dataset.go)) < viewH() - 80) cur = b; });
    paint(cur);
  };
  (win ? window : scroller).addEventListener("scroll", mark, {passive: true});
  return mark;
}
// 左上のアプリ名を押すと「記録する」の「支出」へ（ほかのアプリのように、タイトルでいちばん最初の画面に戻る）
tappable($("brand"), () => { showTab("tAdd"); setKind("out"); });
// 全画面のページ（設定・使い方）は、左上のページ名を押すといちばん上へ戻る
["setH", "guideH", "secAcc", "secCard", "secCat", "secBudget", "secInc", "secFx", "secLock", "secData", "secView"].forEach(id => tappable($(id), () => window.scrollTo({top: 0, behavior: "smooth"})));
// 履歴・予定の項目ボタンは切り替え（押した項目だけを出す。12/18 縦に長すぎたため。「使えるお金／振り返り」と同じ動き）
let fxCur = "calSec";
function fxShow(id){
  fxCur = id;
  $("fxNav").querySelectorAll("button[data-go]").forEach(b => {
    const on = b.dataset.go === id, t = $(b.dataset.go), h = t.querySelector("h2,h3");
    b.classList.toggle("on", on); b.setAttribute("aria-current", on ? "true" : "false");
    t.hidden = !on; t.classList.toggle("navOn", on); if (h) h.classList.toggle("navOn", on);
  });
}
$("fxNav").querySelectorAll("button[data-go]").forEach(b => b.addEventListener("click", () => { fxShow(b.dataset.go); window.scrollTo(0, 0); }));
const fxNavMark = () => fxShow(fxCur);
fxShow(fxCur);
// 説明文は、まだ何もないときだけ出す。あるときは見出しの横の「？」で開く
const FX_HELP = {calSec: () => true, recSec: () => state.tx.length + state.cardUses.length > 0, tmpSec: () => state.temps.length > 0,
  incSec: () => state.incomes.length + state.plans.length > 0, billSec: () => true, fxSec: () => state.fixed.length > 0};
Object.keys(FX_HELP).forEach(id => {
  const sec = $(id), hint = sec.querySelector(":scope > p.hint"), head = sec.querySelector(".secHead");
  if (!hint || !head) return;
  hint.classList.add("secHelp"); hint.id = hint.id || id + "Help";
  const b = el("button", "helpBtn", "？"); b.type = "button"; b.setAttribute("aria-label", "説明"); b.setAttribute("aria-expanded", "false"); b.setAttribute("aria-controls", hint.id);
  b.addEventListener("click", () => { const open = hint.hidden; hint.hidden = !open; b.setAttribute("aria-expanded", String(open)); });
  head.querySelector("h2").after(b);
});
function renderFxHelp(){
  Object.entries(FX_HELP).forEach(([id, has]) => {
    const sec = $(id), hint = sec.querySelector(":scope > p.secHelp"), b = sec.querySelector(".helpBtn");
    if (!hint || !b) return;
    const h = has(); b.hidden = !h;
    if (!h) hint.hidden = false; else if (b.getAttribute("aria-expanded") !== "true") hint.hidden = true;
  });
}

/* ---------- 記録する ---------- */
let kind = "out", cat = null, pay = null, toAcct = null;
// 支払方法は「支出・収入・移動」ごとに、最後に使ったものを覚えておく
const PAY_KEY = {out: "lastPay", in: "lastPayIn", move: "lastPayMove"};
// 支出・収入・移動を切り替えても、それぞれで最後に選んだ支払方法・口座に戻す（12/18 支出→移動→支出で支払方法が変わっていた）
const payByKind = {};
function setKind(k){
  if (kind && pay) payByKind[kind] = pay;
  kind = k;
  [["kindOut","out"],["kindIn","in"],["kindMove","move"]].forEach(([id, v]) => $(id).setAttribute("aria-pressed", String(k === v)));
  $("pcCat").hidden = k !== "out"; $("pcTo").hidden = k !== "move"; $("memoWrap").hidden = k === "move"; $("addToTemp").hidden = k === "move";
  favAll = false; renderFav(); maskAdd();
  $("lastAmt").hidden = true; $("balAsk").hidden = true;
  $("payLabel").textContent = k === "in" ? "入金先" : k === "move" ? "どこから" : "支払方法";
  const remembered = payList().includes(payByKind[k]) ? payByKind[k] : S()[PAY_KEY[k]];
  pay = payList().includes(remembered) ? remembered : k === "move" ? S().accounts[0] : pay;
  renderAddChips();
  $("memo").placeholder = k === "in" ? "内容（任意）例：給料" : "内容（任意）例：スーパー";
}
// 支払方法：口座・お財布のあとにカードを並べる。カードを選ぶと「カードの利用」として記録する
function payList(){ return kind === "out" ? [...S().accounts, ...S().cards] : S().accounts; }
function renderAddChips(){
  if (!S().cats.includes(cat)) cat = S().cats[0];
  const list = payList();
  if (!list.includes(pay)) pay = list.includes(S().lastPay) ? S().lastPay : S().accounts[S().accounts.length - 1];
  // 候補は「選ぶ」シートの中。選んだらシートを閉じて、金額の下の表示を変える
  chips($("catChips"), S().cats, () => cat, v => { cat = v; picked(); });
  addNewChip($("catChips"), "カテゴリ名", v => { const e = createCat(v); if (e) return e; cat = v; renderAll(); closeChoice(); });
  chips($("payChips"), list, () => pay, v => { pay = v; if (kind === "move") renderAddChips(); picked(); }, n => isCard(n) ? "card" : isSaving(n) ? "saving" : "");
  addPayChip($("payChips"), kind === "out", v => { pay = v; renderAll(); closeChoice(); });
  if (kind === "move") {
    const tos = S().accounts.filter(a => a !== pay);
    if (!tos.includes(toAcct)) toAcct = tos[0] || null;
    chips($("toChips"), tos, () => toAcct, v => { toAcct = v; picked(); }, n => isSaving(n) ? "saving" : "");
    addPayChip($("toChips"), false, v => { toAcct = v; renderAll(); closeChoice(); });
  }
  payHint();
}
function picked(){ payHint(); if (!$("choiceBg").hidden) closeChoice(); }
function dateText(iso){ const t = todayIso(); return iso === t ? "今日" : iso === addDays(t, -1) ? "昨日" : iso === addDays(t, 1) ? "明日" : `${md(iso)}（${"日月火水木金土"[dow(iso)]}）`; }
// 金額の下の［カテゴリ］［支払方法］［日付］の表示
function renderPicks(){
  $("pcCatText").textContent = cat || "—";
  $("pcPayText").textContent = pay || "—";
  $("pcToText").textContent = toAcct || "—";
  $("pcDateText").textContent = dateText($("date").value || todayIso());
  $("pcPay").classList.toggle("isCard", isCard(pay));
}
const CHOICE = {cat: ["カテゴリを選ぶ", "catWrap"], pay: ["", "payField"], to: ["どこへ移しますか", "toWrap"]};
function openChoice(which){
  $("choiceH").textContent = which === "pay" ? (kind === "in" ? "入金先を選ぶ" : kind === "move" ? "どこから移しますか" : "支払方法を選ぶ") : CHOICE[which][0];
  Object.entries(CHOICE).forEach(([k, [, id]]) => $(id).hidden = k !== which);
  openSheet($("choiceBg"));
}
const closeChoice = sheet($("choiceBg"), $("choiceClose"));
$("pcCat").addEventListener("click", () => openChoice("cat"));
$("pcPay").addEventListener("click", () => openChoice("pay"));
$("pcTo").addEventListener("click", () => openChoice("to"));
function payHint(){
  renderPicks();
  const h = $("payHint");
  if (kind === "out" && isCard(pay)) {
    const iso = $("date").value || todayIso(), b = billKeyOfUse(pay, iso);
    h.hidden = false; h.textContent = `カードの利用として記録し、${md(cardPayDate(pay, b))}の引き落とし（${pay}）に入ります。`;
  } else if (kind === "out" && !S().cards.length) {
    h.hidden = false; h.textContent = "クレジットカードを使うなら「設定」でカードを追加すると、ここで選べるようになります。";
  } else h.hidden = true;
  // カードで払った金額が、カード払いの固定費と同じなら「固定費の引き落としですか？」（選んだときだけひも付ける）
  const cand = kind === "out" && isCard(pay) ? fxCandidates(pay, $("date").value || todayIso(), Number(digits($("amt").value))) : [];
  const fl = $("fxLink"), was = fl.dataset.fx;
  fl.hidden = !cand.length;
  if (cand.length) {
    fl.dataset.fx = cand[0].id;
    $("fxLinkText").textContent = `固定費「${cand[0].name}」の引き落としとして記録する（予想に二重に足しません）`;
    if (was !== cand[0].id) $("fxLinkCk").checked = false;
  } else { delete fl.dataset.fx; $("fxLinkCk").checked = false; }
}
$("amt").addEventListener("input", () => { payHint(); $("lastAmt").hidden = true; $("bigAsk").hidden = true; });
// よく使う記録で金額がまちまちのとき、前回の金額を使うボタン（押したときだけ入る）
$("lastAmt").addEventListener("click", () => { $("amt").value = $("lastAmt").dataset.v; $("lastAmt").hidden = true; payHint(); $("amt").focus(); });
function clearAdd(){
  fromTemp = null;
  $("amt").value = ""; $("memo").value = ""; $("amt").placeholder = "0";
  $("date").value = todayIso(); $("lastAmt").hidden = true; $("balAsk").hidden = true; $("bigAsk").hidden = true;
  $("saveMsg").hidden = true; $("fxLinkCk").checked = false; payHint();
}
$("clearAdd").addEventListener("click", () => { clearAdd(); $("amt").focus(); });
$("kindOut").addEventListener("click", () => setKind("out"));
$("kindIn").addEventListener("click", () => setKind("in"));
$("kindMove").addEventListener("click", () => setKind("move"));
moneyInput($("amt"));
$("date").addEventListener("input", () => { $("balAsk").hidden = true; payHint(); });

// 記録した直後の数秒だけ「取り消す」を出す
let toastTimer = 0;
// undoLabel：記録したあとは「取り消す」、消したあとは「元に戻す」（12/18 2回目レビュー）
function toast(text, undo, extra, undoLabel){
  if (typeof freeHidden === "function" && state && freeHidden()) text = text.replace(/[-−+＋]?\s?¥\s?[0-9][0-9,]*/g, "¥\u00A0••••••");
  let t = $("toast");
  if (!t) { t = el("div", "toast"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.innerHTML = ""; t.append(el("span", "", text));
  const bs = el("span", "tBtns");
  if (extra) { const b = el("button", "", extra[0]); b.type = "button"; b.addEventListener("click", () => { hideToast(); extra[1](); }); bs.appendChild(b); }
  if (undo) { const b = el("button", "", undoLabel || "取り消す"); b.type = "button"; b.className = "undo"; b.addEventListener("click", () => { undo(); hideToast(); }); bs.appendChild(b); }
  if (bs.children.length) t.appendChild(bs);
  t.classList.add("on"); clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 6000);
}
function hideToast(){ const t = $("toast"); if (t) t.classList.remove("on"); clearTimeout(toastTimer); }

$("save").addEventListener("click", () => saveAdd(null));
// 残高を記録した日（当日を含む）より前の日付で、口座のお金が動く記録を入れるときは、
// その分がもう記録した残高に入っているかを聞く（入っていれば残高からは引かない）
$("balAskYes").addEventListener("click", () => { $("balAsk").hidden = true; saveAdd(true); });
$("balAskNo").addEventListener("click", () => { $("balAsk").hidden = true; saveAdd(false); });
$("bigYes").addEventListener("click", () => { $("bigAsk").hidden = true; bigOk = Number(digits($("amt").value)); saveAdd(bigInBal); });
$("bigNo").addEventListener("click", () => { $("bigAsk").hidden = true; $("amt").focus(); });
// 保存できなかったときは、入力をそのまま残して知らせる（記録できたように見せない）
function saveFail(){ show($("saveMsg"), false, "端末に保存できませんでした。入力はそのまま残してあります。空き容量を確かめてから、もう一度「記録する」を押してください。"); }

// 100万円以上は桁の打ち間違いが多いので、記録する前に一度だけ確かめる
const BIG = 1000000;
let bigOk = 0, bigInBal = null;
function saveAdd(inBal){
  const amount = Number(digits($("amt").value));
  if (!amount) { show($("saveMsg"), false, "金額を入れてください。"); $("amt").focus(); return; }
  if (farDate($("date").value)) { show($("saveMsg"), false, FAR_MSG); return; }
  if (amount >= BIG && bigOk !== amount) {
    bigInBal = inBal;
    $("bigAskText").textContent = `${fmtYen(amount)}（${Math.floor(amount / 10000).toLocaleString("ja-JP")}万円）で記録します。桁は合っていますか？`;
    $("bigAsk").hidden = false; $("balAsk").hidden = true; $("saveMsg").hidden = true;
    $("bigAsk").scrollIntoView({block: "nearest", behavior: "smooth"});
    return;
  }
  const iso = $("date").value || todayIso();
  const lastRec = lastBalance(Date.now());
  // 今日残高を記録して今日の分を入れるときは、記録したあとに使ったものとして聞かない
  if (inBal === null && lastRec && (iso < lastRec.date || (iso === lastRec.date && iso !== todayIso())) && !(kind === "out" && isCard(pay))) {
    const what = kind === "in" ? "この収入" : kind === "move" ? "この移動" : "この支出";
    $("balAskText").textContent = `${md(lastRec.date)}に残高を記録しています。${what}（${md(iso)}・${fmtYen(amount)}）は、そのとき入れた残高にもう反映されていますか？`;
    if (freeHidden()) $("balAskText").textContent = $("balAskText").textContent.replace(/¥[0-9,]+/g, "¥\u00A0••••••");
    $("balAskNo").textContent = kind === "in" ? "まだ（残高に足す）" : kind === "move" ? "まだ（残高を動かす）" : "まだ（残高から引く）";
    $("balAsk").hidden = false; $("saveMsg").hidden = true;
    $("balAsk").scrollIntoView({block: "nearest", behavior: "smooth"});
    return;
  }
  const memoIn = $("memo").value.trim();
  const prevLast = S().lastPay;
  let msg, undo;
  // 予定（仮）から記録するときは、同じ保存で予定から外す
  const ft = fromTemp && state.temps.some(x => x.id === fromTemp.id) ? fromTemp : null;
  const dropT = st => { if (ft) st.temps = st.temps.filter(x => x.id !== ft.id); };
  if (kind === "out" && isCard(pay)) {
    const rec = {id: newId(), date: iso, card: pay, amt: amount, cat, memo: memoIn, at: Date.now()};
    if ($("fxLinkCk").checked && $("fxLink").dataset.fx && !$("fxLink").hidden) rec.fx = $("fxLink").dataset.fx;
    if (!change(st => { st.cardUses.push(rec); st.settings.lastPay = pay; dropT(st); })) return saveFail();
    msg = `${cat} ${fmtYen(amount)} を${pay}の利用として記録しました（${md(cardPayDate(pay, billKeyOfUse(pay, iso)))}に引き落とし）。`;
    undo = () => change(st => { st.cardUses = st.cardUses.filter(x => x.id !== rec.id); st.settings.lastPay = prevLast; });
  } else {
    if (kind === "move" && !toAcct) { show($("saveMsg"), false, "移動先の口座がありません。設定で口座を2つ以上にしてください。"); return; }
    const category = kind === "in" ? INCOME : kind === "move" ? MOVE : cat;
    const rec = {id: newId(), date: iso, memo: kind === "move" ? `${pay}→${toAcct}` : memoIn || category, cat: category, amt: amount, pay, at: Date.now()};
    if (kind === "move") rec.to = toAcct;
    if (inBal) rec.inBal = true;
    if (!change(st => { st.tx.push(rec); st.settings[PAY_KEY[kind]] = pay; dropT(st); })) return saveFail();
    msg = kind === "move" ? `${pay} から ${toAcct} へ ${fmtYen(amount)} の移動を記録しました。` + (isSaving(toAcct) && !isSaving(pay) ? "貯金用の口座に移した分は「使えるお金」から外れます。" : isSaving(pay) && !isSaving(toAcct) ? "貯金用の口座から出した分は「使えるお金」に入ります。" : "") : `${category} ${fmtYen(amount)}（${pay}）を記録しました。`;
    const prevKind = S()[PAY_KEY[kind]];
    undo = () => change(st => { st.tx = st.tx.filter(x => x.id !== rec.id); st.settings[PAY_KEY[kind]] = kind === "out" ? prevLast : prevKind; });
  }
  if (inBal) msg += "（記録済みの残高には反映済みとして、残高は変えていません）";
  if (ft) {
    const u0 = undo;
    undo = () => { u0(); change(st => { if (!st.temps.some(x => x.id === ft.id)) st.temps.push(ft); }); };
    msg += ` 予定（仮）「${ft.name}」は予定から外しました。`;
  }
  fromTemp = null;
  if (kind === "out") msg += budgetNote(cat, iso);
  const keep = {amt: $("amt").value, memo: $("memo").value, date: iso};
  $("amt").value = ""; $("memo").value = ""; $("amt").placeholder = "0"; $("saveMsg").hidden = true; $("lastAmt").hidden = true;
  $("date").value = todayIso(); bigOk = 0;
  renderAll();
  // 記録したあとの「使えるお金」を一緒に出して、見に行けるようにする
  const fm = freeMoney();
  if (fm.est.rec && !freeHidden()) msg += ` 使えるお金は残り${fmtYen(fm.free)}です。`;
  // 毎月の収入の予定と金額が違うときは、予定をこの金額に合わせるか聞く（見込みのずれを減らす）
  let extra = fm.est.rec ? ["使えるお金を見る", () => { showTab("tHome"); showChk("now"); }] : null;
  if (kind === "in") {
    const ev = incomeEvents(addDays(iso, -7), addDays(iso, 7)).find(e => e.inc && Number(e.amt) !== amount && (e.name === memoIn || (e.acct === pay && e.amt && Math.abs(amount - e.amt) <= e.amt * 0.3)));
    if (ev) {
      const target = ev.inc;
      msg += ` 毎月の「${target.name}」の予定は${fmtYen(target.amt)}です。`;
      extra = [`予定を${fmtYen(amount)}にする`, () => { change(st => { const x = st.incomes.find(v => v.id === target.id); if (x) x.amt = amount; }); renderAll(); toast(`毎月の「${target.name}」の予定を${fmtYen(amount)}にしました。`); }];
    }
  }
  toast(msg, () => {
      undo();
      // 次の分をもう入れ始めていたら、そちらを消さない
      if (!$("amt").value && !$("memo").value) { $("amt").value = keep.amt; $("memo").value = keep.memo; $("date").value = keep.date; renderAll(); show($("saveMsg"), true, "取り消しました。入力内容を戻したので、直して記録し直せます。"); }
      else { renderAll(); show($("saveMsg"), true, "取り消しました（入力中の内容はそのままです）。"); }
    },
    extra);
}

let bankAuto = false;
function renderBankInputs(){
  const box = $("bankInputs"), est = estimate(todayIso(), Date.now());
  const keep = {}; box.querySelectorAll("input").forEach(i => keep[i.dataset.acct] = i.value);
  box.innerHTML = "";
  S().accounts.forEach((a, i) => {
    const lab = el("label"); lab.htmlFor = "bank" + i; lab.textContent = a + (isSaving(a) ? "（貯金用）" : "");
    const inp = el("input"); inp.id = "bank" + i; inp.inputMode = "numeric"; inp.dataset.acct = a; inp.autocomplete = "off";
    inp.placeholder = est.rec ? "いま " + Math.round(est.vals[a] || 0).toLocaleString("ja-JP") : "金額を入力";
    inp.value = keep[a] || "";
    moneyInput(inp, true); lab.appendChild(inp); box.appendChild(lab);
  });
  $("bankTotal").textContent = est.rec ? fmtYen(est.total) : "未入力";
  $("bankWhen").textContent = est.rec ? `${md(est.rec.date)}の記録${est.since ? "＋その後の入出金から計算" : ""}` : "口座ごとの今の残高を入れてください";
  // 残高がまだないときは開いておき、ほかの所（はじめの設定など）で残高が入ったら閉じる（12/18 開いたままだった）
  if (!est.rec) { bankForm(true); bankAuto = true; } else if (bankAuto) { bankForm(false); bankAuto = false; }
  $("bankHint").textContent = est.rec
    ? `薄い数字は、${md(est.rec.date)}の記録${est.since ? "とその後の入出金" : ""}から計算した今の残高です。実際と違う口座だけ入れてください（空欄はその金額のまま）。`
    : "はじめに、口座・お財布ごとの今の残高を入れてください。ここからの入出金で残高を計算します。入れない口座は0円になります。";
}
// 残高の入力欄は、ふだんは閉じておき「残高を更新する」で開く（まだ残高がないときは開いておく）
function bankForm(open){ $("bankForm").hidden = !open; $("bankOpen").setAttribute("aria-expanded", String(open)); $("bankOpen").textContent = open ? "閉じる" : "残高を更新する"; }
// 開いたら入力欄が見える所まで動かす。キーボードで隠れないよう、自動では入力欄に入らない（入れたい口座をタップしてもらう）
$("bankOpen").addEventListener("click", () => { const open = $("bankForm").hidden; bankForm(open); if (open) setTimeout(() => $("bankSec").scrollIntoView({behavior: "smooth", block: "start"}), 50); });
$("saveBank").addEventListener("click", () => {
  const inputs = [...$("bankInputs").querySelectorAll("input")];
  const est = estimate(todayIso(), Date.now());
  if (est.rec && !inputs.some(i => digits(i.value))) { show($("bankMsg"), false, "残高が変わった口座に金額を入れてください。"); return; }
  // マイナスの残高（借り越しなど）もそのまま記録する
  if (!est.rec && !inputs.some(i => digits(i.value))) { show($("bankMsg"), false, "少なくとも1つの口座に今の残高を入れてください。"); return; }
  const vals = {};
  inputs.forEach(i => { const v = signedVal(i.value); vals[i.dataset.acct] = v != null ? v : Math.round(est.vals[i.dataset.acct] || 0); });
  const rec = {id: newId(), date: todayIso(), at: Date.now(), vals};
  if (!change(st => st.balances.push(rec))) { show($("bankMsg"), false, "端末に保存できませんでした。入力はそのまま残してあります。"); return; }
  inputs.forEach(i => i.value = "");
  // ざっくり残高合わせ：推定との差を見せる。差は支出・収入には数えない（使った人が選んだときだけ「使途不明」として振り返りに入れる）
  const gaps = est.rec ? S().accounts.map(a => [a, vals[a] - Math.round(est.vals[a] || 0)]).filter(([, d]) => d) : [];
  const less = gaps.filter(([, d]) => d < 0);
  show($("bankMsg"), true, "残高を記録しました。合計 " + fmtYen(sum(Object.values(vals))) + (gaps.length
    ? `\n計算との差：${gaps.map(([a, d]) => `${a} ${d > 0 ? "+" : "−"}${fmtYen(Math.abs(d))}`).join("、")}。残高はこの金額に合わせました（差は支出・収入には数えていません）。` : ""));
  bankGap = less.length ? {at: rec.at, list: less.map(([a, d]) => [a, -d])} : null;
  $("bankGap").hidden = !bankGap;
  if (bankGap) $("bankGap").textContent = `差の ${fmtYen(sum(bankGap.list, x => x[1]))} を「使途不明」の支出として振り返りに入れる`;
  bankForm(false); renderAll();
});
let bankGap = null;
$("bankGap").addEventListener("click", () => {
  if (!bankGap) return;
  const cat = S().cats.includes("その他") ? "その他" : S().cats[S().cats.length - 1];
  // 残高の記録より前の時刻にして、合わせた残高からもう一度引かないようにする
  const recs = bankGap.list.map(([a, n]) => ({id: newId(), date: todayIso(), memo: "使途不明（残高合わせ）", cat, amt: n, pay: a, at: bankGap.at - 1}));
  if (!change(st => st.tx.push(...recs))) return;
  bankGap = null; $("bankGap").hidden = true; renderAll();
  toast(`「${cat}」の支出として振り返りに入れました（残高は変わりません）。`, () => { change(st => { st.tx = st.tx.filter(t => !recs.some(r => r.id === t.id)); }); renderAll(); });
});
// 今日から再開：しばらく記録していないとき、抜けた分を思い出さなくても今の残高から再開できると知らせる
const RESUME_DAYS = 7;
function lastActivity(){ return Math.max(0, ...state.tx.map(t => t.at || 0), ...state.cardUses.map(c => c.at || 0), ...state.balances.map(b => b.at || 0)); }
function renderResume(){
  const last = lastActivity(), days = last ? Math.floor((Date.now() - last) / DAY) : 0;
  const show1 = !SAMPLE_MODE && !state.sample && state.balances.length > 0 && days >= RESUME_DAYS && (S().resumeSnooze || 0) <= Date.now();
  $("resumeBar").hidden = !show1;
  if (show1) $("resumeText").textContent = `最後の記録から${days}日たっています。抜けた分を思い出して入れなくても大丈夫です。今の残高を入れれば、今日から再開できます（抜けた期間の振り返りは、記録した分だけになります）。`;
}
$("resumeLater").addEventListener("click", () => { change(st => st.settings.resumeSnooze = Date.now() + 3 * DAY); renderResume(); });
$("resumeGo").addEventListener("click", () => { showTab("tAdd"); bankForm(true); setTimeout(() => { $("bankSec").scrollIntoView({behavior: "smooth", block: "start"}); }, 50); });

/* ---------- 記録の一覧（記録とカードの利用をまとめて並べる） ---------- */
let txShow = 50;
function allRecords(){
  const list = state.tx.map(t => ({type: "tx", date: t.date, at: t.at || 0, r: t}));
  state.cardUses.forEach(c => list.push({type: "cu", date: c.date, at: c.at || 0, r: c}));
  return list.sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at);
}
function recordLine(x){
  if (x.type === "cu") {
    const c = x.r, ps = cuParts(c), split = ps.length > 1;
    const fxf = c.fx ? state.fixed.find(f => f.id === c.fx) : null;
    const label = (fxf ? `固定費「${fxf.name}」・` : "") + (split ? `内訳${ps.length}件（${[...new Set(ps.map(p => p.cat))].join("・")}）` : (c.cat || "カテゴリ未設定"));
    return line(md(c.date), c.memo || "（内容なし）", `${label}・${c.card}`, c.amt, {tap: () => openCu(c), subWarn: !c.cat && !split});
  }
  const t = x.r;
  if (t.cat === CARD_PAY) {
    // カードの請求は支出ではなく「口座からの引き落とし」。使った分はカードの利用として数えてあるので、支出の合計には入らない
    const r = line(md(t.date), t.memo || `${t.card}の請求`, `${t.pay}から引き落とし・支出の合計には入りません`, t.amt, {tap: () => openBill(t.card, billKeyOfTx(t))});
    r.classList.add("billLine"); r.querySelector(".t").prepend(el("span", "badge", "請求"));
    return r;
  }
  if (t.cat === MOVE) return line(md(t.date), t.memo, `移動・${t.pay}→${t.to}`, t.amt, {tap: () => openEdit(t), move: true});
  return line(md(t.date), t.memo, `${t.cat}・${t.pay || ""}`, t.amt, {tap: () => openEdit(t), plus: t.cat === INCOME});
}
// 検索用の文字：全角半角・カタカナひらがな・大文字小文字の違いを気にせず探せるようにする
const searchNorm = t => String(t).normalize("NFKC").toLowerCase().replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
function recText(x){
  const r = x.r, amt = Number(r.amt) || 0;
  return searchNorm([r.memo, r.cat || (r.card ? NO_CAT : ""), r.pay, r.to, r.card, amt, amt.toLocaleString("ja-JP"), ...(r.splits || []).map(s => s.cat + " " + (s.memo || ""))].filter(v => v !== "" && v != null).join(" "));
}
function renderTx(){
  const rows = allRecords(), box = $("ledger");
  box.innerHTML = "";
  if (!rows.length) box.innerHTML = '<span class="empty">まだ記録がありません。「記録する」から最初の1件を入れられます。</span>';
  // 最近の記録は今日までの分だけ（これからのカードの請求などは「カードの請求」に任せる）
  const t = todayIso(), past = rows.filter(x => x.date <= t);
  if (rows.length && !past.length) box.innerHTML = '<span class="empty">今日までの記録はまだありません。</span>';
  past.slice(0, 6).forEach(x => { const l = recordLine(x); l.dataset.date = x.date; box.appendChild(l); });
  renderFxHelp();
  $("moreTx").hidden = !rows.length;
  if (!$("vTxAll").hidden) renderTxAll();
  if (!$("vBillAll").hidden) renderBillsAll();
}
function renderTxAll(){
  const rows = allRecords();
  const months = [...new Set(rows.map(x => monthKey(x.date)))].sort().reverse();
  const sel = $("txMonth"), cur = sel.value;
  sel.innerHTML = "";
  [["", "すべての月"], ...months.map(k => [k, `${k.slice(0, 4)}年${Number(k.slice(5))}月`])].forEach(([v, t]) => { const o = el("option", "", t); o.value = v; sel.appendChild(o); });
  sel.value = months.includes(cur) ? cur : "";
  const q = searchNorm($("txQ").value.trim()), mk = sel.value;
  const hit = rows.filter(x => (!mk || monthKey(x.date) === mk) && (!q || recText(x).includes(q)));
  const box = $("ledgerAll"); box.innerHTML = "";
  if (!hit.length) box.innerHTML = `<span class="empty">${rows.length ? "見つかりませんでした。" : "まだ記録がありません。"}</span>`;
  hit.slice(0, txShow).forEach(x => box.appendChild(recordLine(x)));
  // 内訳のあるカードの利用は、探した言葉がカテゴリに当たった部分だけを数える（振り返りのカテゴリの金額と合うように）
  const hitAmt = x => {
    if (x.type !== "cu" || !q) return x.r.amt;
    const ps = cuParts(x.r), on = ps.filter(p => searchNorm(p.cat).includes(q));
    return on.length && on.length < ps.length ? sum(on, p => p.amt) : x.r.amt;
  };
  const out = sum(hit.filter(x => x.r.cat !== INCOME && x.r.cat !== CARD_PAY && x.r.cat !== MOVE), hitAmt);
  $("txCount").textContent = (q || mk) ? `${hit.length}件・支出の合計 ${fmtYen(out)}` : `${hit.length}件`;
  $("moreTxAll").hidden = hit.length <= txShow;
}
$("txQ").addEventListener("input", () => { txShow = 50; renderTxAll(); });
$("txMonth").addEventListener("change", () => { txShow = 50; renderTxAll(); });
$("moreTxAll").addEventListener("click", () => { txShow += 50; renderTxAll(); });

let edit = null;
function editChips(){
  $("eCatWrap").hidden = edit.kind !== "out"; $("eToWrap").hidden = edit.kind !== "move"; $("eMemoWrap").hidden = edit.kind === "move";
  $("ePayLabel").textContent = edit.kind === "in" ? "入金先" : edit.kind === "move" ? "どこから" : "支払方法";
  if (edit.kind === "out") {
    chips($("eCats"), outCats(edit.cat), () => edit.cat, v => edit.cat = v);
    addNewChip($("eCats"), "カテゴリ名", v => { const e = createCat(v); if (e) return e; edit.cat = v; editChips(); renderAll(); });
  }
  chips($("ePays"), pays(edit.pay), () => edit.pay, v => { edit.pay = v; editChips(); }, n => isSaving(n) ? "saving" : "");
  addPayChip($("ePays"), false, v => { edit.pay = v; editChips(); renderAll(); });
  if (edit.kind === "move") {
    const tos = pays(edit.to).filter(a => a !== edit.pay);
    if (!tos.includes(edit.to)) edit.to = tos[0] || null;
    chips($("eTos"), tos, () => edit.to, v => edit.to = v, n => isSaving(n) ? "saving" : "");
    addPayChip($("eTos"), false, v => { edit.to = v; editChips(); renderAll(); });
  }
  [["eOut","out"],["eIn","in"],["eMove","move"]].forEach(([id, v]) => $(id).setAttribute("aria-pressed", String(edit.kind === v)));
}
function openEdit(t){
  edit = {id: t.id, kind: t.cat === INCOME ? "in" : t.cat === MOVE ? "move" : "out", cat: t.cat === INCOME || t.cat === MOVE ? S().cats[0] : t.cat, pay: t.pay, to: t.to || null};
  $("eAmt").value = yenStr(t.amt); $("eMemo").value = t.memo || ""; $("eDate").value = t.date;
  $("eMsg").hidden = true; $("eDelConfirm").hidden = true; $("eDel").hidden = false; $("eBalAsk").hidden = true;
  editChips(); openSheet($("editBg"));
}
const closeEdit = sheet($("editBg"), $("editClose"), () => { edit = null; });
$("eOut").addEventListener("click", () => { edit.kind = "out"; editChips(); });
$("eIn").addEventListener("click", () => { edit.kind = "in"; editChips(); });
$("eMove").addEventListener("click", () => { edit.kind = "move"; editChips(); });
moneyInput($("eAmt"));
$("eSave").addEventListener("click", () => saveEdit(null));
// 日付を直して、残高を記録した日より前になったときも「記録した残高に反映済み？」を聞く（新しく記録するときと同じ）
$("eBalYes").addEventListener("click", () => { $("eBalAsk").hidden = true; saveEdit(true); });
$("eBalNo").addEventListener("click", () => { $("eBalAsk").hidden = true; saveEdit(false); });
$("eDate").addEventListener("input", () => { $("eBalAsk").hidden = true; });
function saveEdit(inBal){
  const id = edit.id; if (!state.tx.some(x => x.id === id)) return closeEdit();
  const amount = Number(digits($("eAmt").value)), iso = $("eDate").value;
  if (!amount) { show($("eMsg"), false, "金額を入れてください。"); return; }
  if (!iso) { show($("eMsg"), false, "日付を入れてください。"); return; }
  if (farDate(iso)) { show($("eMsg"), false, FAR_MSG); return; }
  if (edit.kind === "move" && !edit.to) { show($("eMsg"), false, "移動先を選んでください。"); return; }
  const category = edit.kind === "in" ? INCOME : edit.kind === "move" ? MOVE : edit.cat;
  const upd = {amt: amount, date: iso, cat: category, pay: edit.pay, memo: edit.kind === "move" ? `${edit.pay}→${edit.to}` : $("eMemo").value.trim() || category};
  const mv = edit.kind === "move", to = edit.to;
  const orig = state.tx.find(x => x.id === id), rec = lastBalance(Date.now());
  const needAsk = rec && iso !== orig.date && (iso < rec.date || (iso === rec.date && iso !== todayIso()));
  if (inBal === null && needAsk) {
    const what = edit.kind === "in" ? "この収入" : edit.kind === "move" ? "この移動" : "この支出";
    $("eBalAskText").textContent = `${md(rec.date)}に残高を記録しています。${what}（${md(iso)}・${freeYen(amount)}）は、そのとき入れた残高にもう反映されていますか？`;
    $("eBalNo").textContent = edit.kind === "in" ? "まだ（残高に足す）" : edit.kind === "move" ? "まだ（残高を動かす）" : "まだ（残高から引く）";
    $("eBalAsk").hidden = false; $("eBalAsk").scrollIntoView({block: "nearest", behavior: "smooth"});
    return;
  }
  change(st => { const t = st.tx.find(x => x.id === id); if (t) {
    Object.assign(t, upd); if (mv) t.to = to; else delete t.to;
    if (inBal === true) t.inBal = true;
    else if (inBal === false || (rec && iso > rec.date)) delete t.inBal;
  } });
  renderAll(); closeEdit();
}
$("eDel").addEventListener("click", () => { $("eDel").hidden = true; $("eDelConfirm").hidden = false; });
$("eDelNo").addEventListener("click", () => { $("eDel").hidden = false; $("eDelConfirm").hidden = true; });
// 消したあと数秒「元に戻す」を出す（12/18。記録したときの「取り消す」とそろえる）。記録・カードの利用・固定費・収入・予定（仮）で同じ動き
function delUndo(key, id, what){
  const list = state[key], i = list.findIndex(x => x.id === id);
  if (i < 0) return false;
  const item = JSON.parse(JSON.stringify(list[i]));
  if (!change(st => { st[key] = st[key].filter(x => x.id !== id); })) return false;
  renderAll();
  toast(`${what}を消しました。`, () => { if (state[key].some(x => x.id === id)) return; change(st => { st[key].splice(Math.min(i, st[key].length), 0, item); }); renderAll(); }, null, "元に戻す");
  return true;
}
const delName = (r, d) => (r && (r.memo || r.name)) ? `「${r.memo || r.name}」` : d;
$("eDelYes").addEventListener("click", () => { const id = edit.id, r = state.tx.find(x => x.id === id); closeEdit(); delUndo("tx", id, `記録${delName(r, "")}`); });

/* ---------- カードの利用 ---------- */
let cu = null;
const NO_CAT = "カテゴリ未設定";
function cuChips(){
  chips($("cuCats"), [NO_CAT, ...outCats(cu.cat)], () => cu.cat || NO_CAT, v => { cu.cat = v === NO_CAT ? "" : v; cuRest(); });
  addNewChip($("cuCats"), "カテゴリ名", v => { const e = createCat(v); if (e) return e; cu.cat = v; cuChips(); renderSplits(); renderAll(); });
  const cards = !cu.card || S().cards.includes(cu.card) ? S().cards : [...S().cards, cu.card];
  chips($("cuCards"), cards, () => cu.card, v => { cu.card = v; cuWhen(); }, () => "card");
  addPayChip($("cuCards"), "only", v => { cu.card = v; cuChips(); renderAll(); });
  cuWhen();
}
function cuWhen(){
  const iso = $("cuDate").value;
  $("cuWhen").textContent = iso && cu.card ? `${md(cardPayDate(cu.card, billKeyOfUse(cu.card, iso)))}の引き落としに入ります（${closeLabel(cu.card)}）。` : "";
  cuFx();
}
// 同じ金額のカード払いの固定費があれば「固定費の引き落としですか？」を選べるようにする（自動ではひも付けない）
function cuFx(){
  const cand = fxCandidates(cu.card, $("cuDate").value, Number(digits($("cuAmt").value)), cu.id);
  const cur = cu.fx ? state.fixed.find(f => f.id === cu.fx) : null;
  const list = cur && !cand.includes(cur) ? [cur, ...cand] : cand;
  $("cuFxWrap").hidden = !list.length;
  if (!list.length) { cu.fx = ""; return; }
  if (cu.fx && !list.some(f => f.id === cu.fx)) cu.fx = "";
  const NO = "ちがう（ふつうの買い物）";
  chips($("cuFx"), [NO, ...list.map(f => `固定費「${f.name}」`)], () => cu.fx ? `固定費「${(list.find(f => f.id === cu.fx) || {}).name}」` : NO,
    v => { const f = list.find(x => `固定費「${x.name}」` === v); cu.fx = f ? f.id : ""; });
}
$("cuDate").addEventListener("input", () => { if (cu) cuWhen(); });
/* 内訳：1回のカード払いを複数のカテゴリに分ける */
function cuSplitTotal(){ return sum(cu.splits, x => Number(digits(x.amt)) || 0); }
function cuRest(){
  const has = cu.splits.length > 0;
  $("cuCatLabel").textContent = has ? "残りのカテゴリ（内訳に入れなかった分）" : "カテゴリ";
  $("cuSplitAdd").textContent = has ? "＋ 内訳をもう1つ追加する" : "＋ 内訳に分ける（例：食費と日用品）";
  const r = $("cuRest"), total = Number(digits($("cuAmt").value)) || 0, rest = total - cuSplitTotal();
  // 直したら、前に出したエラーは消す（直したのに赤字が残らないように）
  const m = $("cuMsg");
  if (!m.hidden && m.classList.contains("err") && total && rest >= 0 && cu.splits.every(x => Number(digits(x.amt)))) m.hidden = true;
  if (!has) { r.hidden = true; return; }
  r.hidden = false; r.className = "hint" + (rest < 0 ? " over" : "");
  r.textContent = rest < 0 ? `内訳の合計が金額より ${fmtYen(-rest)} 多くなっています。`
    : rest === 0 ? "内訳の合計が金額とぴったり合っています。"
    : `残り ${fmtYen(rest)} は「${cu.cat || CARD_OTHER}」に入ります。`;
}
function renderSplits(){
  const box = $("cuSplits"); box.innerHTML = "";
  cu.splits.forEach((x, i) => {
    const row = el("div", "split");
    const sel = el("select"); sel.setAttribute("aria-label", `内訳${i + 1}のカテゴリ`);
    outCats(x.cat).forEach(c => { const o = el("option", "", c); o.value = c; if (c === x.cat) o.selected = true; sel.appendChild(o); });
    const on = el("option", "", "＋ 新しく作る…"); on.value = "__new"; sel.appendChild(on);
    sel.addEventListener("change", () => {
      if (sel.value !== "__new") { x.cat = sel.value; cuRest(); return; }
      sel.value = x.cat;
      if (row.nextElementSibling && row.nextElementSibling.classList.contains("newPay")) return;
      const f = newForm("カテゴリ名", v => { const e = createCat(v); if (e) return e; x.cat = v; renderSplits(); cuChips(); renderAll(); }, () => f.remove());
      row.after(f);
    });
    const amt = el("input", "num"); amt.inputMode = "numeric"; amt.placeholder = "金額"; amt.autocomplete = "off";
    amt.setAttribute("aria-label", `内訳${i + 1}の金額`); amt.value = x.amt;
    moneyInput(amt); amt.addEventListener("input", () => { x.amt = amt.value; cuRest(); });
    const del = el("button", "iconbtn", "×"); del.type = "button"; del.setAttribute("aria-label", `内訳${i + 1}を消す`);
    del.addEventListener("click", () => { cu.splits.splice(i, 1); renderSplits(); });
    const memo = el("input", "memo"); memo.placeholder = "内容（任意）"; memo.autocomplete = "off"; memo.value = x.memo || "";
    memo.setAttribute("aria-label", `内訳${i + 1}の内容`);
    memo.addEventListener("input", () => { x.memo = memo.value; });
    row.append(sel, amt, del, memo); box.appendChild(row);
  });
  cuRest();
}
$("cuSplitAdd").addEventListener("click", () => {
  const used = new Set(cu.splits.map(x => x.cat));
  const next = S().cats.find(c => !used.has(c) && c !== cu.cat) || S().cats[0];
  const rest = (Number(digits($("cuAmt").value)) || 0) - cuSplitTotal();
  cu.splits.push({cat: next, amt: rest > 0 && cu.splits.length ? rest.toLocaleString("ja-JP") : "", memo: ""});
  renderSplits();
  const inputs = $("cuSplits").querySelectorAll("input.num"); if (inputs.length) inputs[inputs.length - 1].focus();
});
$("cuAmt").addEventListener("input", () => { if (cu) { cuRest(); cuFx(); } });
function openCu(c){
  if (!c && !S().cards.length) { openSetPage("pgCard"); show($("stMsgCard"), false, "先にクレジットカードを追加してください。"); return; }
  cu = {id: c ? c.id : null, card: c ? c.card : S().cards[0], cat: c ? (c.cat || "") : S().cats[0], fx: c ? (c.fx || "") : "",
    splits: c && Array.isArray(c.splits) ? c.splits.map(x => ({cat: x.cat, amt: yenStr(x.amt), memo: x.memo || ""})) : []};
  $("cuH").textContent = c ? "カードの利用" : "カードの利用を追加";
  $("cuAmt").value = c ? yenStr(c.amt) : "";
  $("cuDate").value = c ? c.date : todayIso();
  $("cuMemo").value = c ? (c.memo || "") : "";
  $("cuSave").textContent = c ? "保存する" : "追加する";
  $("cuDel").hidden = !c; $("cuDelConfirm").hidden = true; $("cuMsg").hidden = true;
  cuChips(); renderSplits(); openSheet($("cuBg"));
}
const closeCu = sheet($("cuBg"), $("cuClose"), () => { cu = null; });
$("addCard").addEventListener("click", () => openCu(null));
moneyInput($("cuAmt"));
$("cuSave").addEventListener("click", () => {
  const amount = Number(digits($("cuAmt").value)), iso = $("cuDate").value;
  if (!amount) { show($("cuMsg"), false, "金額を入れてください。"); return; }
  if (!iso) { show($("cuMsg"), false, "利用日を入れてください。"); return; }
  if (farDate(iso)) { show($("cuMsg"), false, FAR_MSG); return; }
  const splits = [];
  for (const x of cu.splits) {
    const n = Number(digits(x.amt));
    if (!n) { show($("cuMsg"), false, "内訳の金額を入れてください（いらない内訳は × で消せます）。"); return; }
    splits.push({cat: x.cat, amt: n, memo: (x.memo || "").trim()});
  }
  if (sum(splits, x => x.amt) > amount) { show($("cuMsg"), false, "内訳の合計が金額より多くなっています。"); return; }
  const rec = {date: iso, card: cu.card, amt: amount, cat: cu.cat, memo: $("cuMemo").value.trim(), splits, fx: cu.fx || ""};
  const id = cu.id || newId(), isNew = !cu.id;
  change(st => {
    const c = st.cardUses.find(x => x.id === id);
    if (c) Object.assign(c, rec); else if (isNew) st.cardUses.push({id, at: Date.now(), ...rec});
    const saved = st.cardUses.find(x => x.id === id); if (saved && !saved.splits.length) delete saved.splits; if (saved && !saved.fx) delete saved.fx;
  });
  renderAll(); closeCu();
});
$("cuDel").addEventListener("click", () => { $("cuDel").hidden = true; $("cuDelConfirm").hidden = false; });
$("cuDelNo").addEventListener("click", () => { $("cuDel").hidden = false; $("cuDelConfirm").hidden = true; });
$("cuDelYes").addEventListener("click", () => { const id = cu.id, r = state.cardUses.find(x => x.id === id); closeCu(); delUndo("cardUses", id, `カードの利用${delName(r, "")}`); });

/* ---------- カードの請求（見込み・確定） ---------- */
// 今日より前の直近1回と、これからの2回分
function billsOf(card){
  const k0 = monthKey(todayIso()), today = todayIso(), out = [];
  for (let k = addMonthKey(k0, -1); k <= addMonthKey(k0, 3); k = addMonthKey(k, 1)) out.push(cardBill(card, k));
  const past = out.filter(b => b.date < today && b.amt).slice(-1);
  const next = out.filter(b => b.date >= today).slice(0, 2);
  return [...past, ...next];
}
function renderBills(){
  const box = $("bills"); box.innerHTML = "";
  const cards = S().cards;
  $("addCard").hidden = $("openCsv").hidden = $("moreBill").hidden = !cards.length;
  if (!cards.length) {
    box.appendChild(el("span", "empty", "クレジットカードは登録されていません。使う場合は「設定」で追加すると、利用の記録・請求の予想・明細CSVの取り込みができます。"));
    return;
  }
  const today = todayIso();
  cards.forEach(card => {
    box.appendChild(el("div", "groupH", `${card}　${closeLabel(card)}`));
    billsOf(card).forEach(b => {
      const parts = !b.confirmed && b.amt ? `（使った分${fmtYen(sum(b.uses, c => c.amt))}＋カードの固定費${fmtYen(sum(b.fixedItems, f => f.amt))}）` : "";
      const st = b.confirmed ? "確定" : b.date < today ? "引き落とし済み（予想の金額）" : b.amt ? "予想" + parts + "・明細が来たらタップして金額を直す" : "利用の記録なし・請求があればタップして入れる";
      box.appendChild(line(md(b.date), `${Number(b.key.slice(5))}月の引き落とし`, st, b.amt, {tap: () => openBill(card, b.key), subWarn: !b.confirmed && b.date >= today && b.amt > 0}));
    });
  });
}
// 請求の一覧：記録を始めた月から、これから3か月先まで（金額のある月だけ）
function renderBillsAll(){
  const box = $("billsAll"); box.innerHTML = "";
  const today = todayIso(), end = addMonthKey(monthKey(today), 3);
  S().cards.forEach(card => {
    box.appendChild(el("div", "groupH", `${card}　${closeLabel(card)}`));
    const list = monthsFrom(addMonthKey(startKey(), 1), end).map(k => cardBill(card, k)).filter(b => b.amt || b.confirmed).reverse();
    if (!list.length) box.appendChild(el("span", "empty", "まだ請求はありません。"));
    list.forEach(b => box.appendChild(line(md(b.date), `${b.key.slice(0, 4)}年${Number(b.key.slice(5))}月の引き落とし`, b.confirmed ? "確定 ›" : (b.date < today ? "引き落とし済み（予想） ›" : "予想 ›"), b.amt, {tap: () => openBill(card, b.key), subWarn: !b.confirmed && b.date >= today})));
  });
  if (!S().cards.length) box.appendChild(el("span", "empty", "クレジットカードは登録されていません。"));
}
let bill = null;
function billMonths(card){
  const k0 = monthKey(todayIso()), list = [];
  for (let k = addMonthKey(k0, -2); k <= addMonthKey(k0, 3); k = addMonthKey(k, 1)) list.push(k);
  return list;
}
function renderBillSheet(keepAmt){
  chips($("bCards"), S().cards, () => bill.card, v => { bill.card = v; renderBillSheet(false); });
  const sel = $("bMonth"); sel.innerHTML = "";
  billMonths(bill.card).forEach(k => { const o = el("option", "", `${md(cardPayDate(bill.card, k))}（${Number(k.slice(5))}月の引き落とし）`); o.value = k; if (k === bill.key) o.selected = true; sel.appendChild(o); });
  const b = cardBill(bill.card, bill.key);
  if (!keepAmt) $("bAmt").value = b.confirmed ? yenStr(b.amt) : "";
  $("bAmt").placeholder = b.estimate ? b.estimate.toLocaleString("ja-JP") : "0";
  $("bHint").textContent = `予想は ${fmtYen(b.estimate)}（記録した利用とカード払いの固定費の合計）です。カード会社のアプリや明細で確定した請求額を入れてください。${b.account}から引き落とされます。`;
  $("bDel").hidden = !b.confirmed;
  $("bMsg").hidden = true;
  // この請求に入っている利用（タップで修正・内訳の入力）
  const box = $("bUses"); box.innerHTML = "";
  b.uses.slice().sort((x, y) => y.date.localeCompare(x.date)).forEach(c => {
    const ps = cuParts(c), split = ps.length > 1;
    const fxf = c.fx ? state.fixed.find(f => f.id === c.fx) : null;
    const label = (fxf ? `固定費「${fxf.name}」・` : "") + (split ? `内訳${ps.length}件（${[...new Set(ps.map(p => p.cat))].join("・")}）` : (c.cat || "カテゴリ未設定"));
    box.appendChild(line(md(c.date), c.memo || "（内容なし）", label, c.amt, {tap: () => { closeBill(); openCu(c); }, subWarn: !c.cat && !split}));
  });
  b.fixedItems.forEach(f => box.appendChild(line("毎月", f.name, `固定費・${f.cat}`, f.amt)));
  if (b.confirmed && b.amt > b.known) box.appendChild(line("", "記録していない利用", CARD_OTHER, b.amt - b.known));
  if (!box.children.length) box.appendChild(el("span", "empty", "この請求に入る利用はまだ記録されていません。"));
  $("bUsesH").textContent = `この請求の内訳（${b.uses.length}件）`;
}
$("bAddUse").addEventListener("click", () => { const card = bill.card; closeBill(); openCu(null); cu.card = card; cuChips(); });
function openBill(card, key){
  bill = {card: card || S().cards[0], key: key || monthKey(todayIso())};
  if (!bill.card) return;
  renderBillSheet(false); openSheet($("billBg"));
}
const closeBill = sheet($("billBg"), $("billClose"), () => { bill = null; });
$("bMonth").addEventListener("change", e => { bill.key = e.target.value; renderBillSheet(false); });
moneyInput($("bAmt"));
$("bSave").addEventListener("click", () => {
  const amount = Number(digits($("bAmt").value));
  if (!amount) { show($("bMsg"), false, "確定した請求額を入れてください。"); return; }
  const {card, key} = bill, date = cardPayDate(card, key), acct = cardInfo(card).account;
  change(st => {
    st.tx = st.tx.filter(t => !(t.cat === CARD_PAY && t.card === card && billKeyOfTx(t) === key));
    st.tx.push({id: newId(), date, memo: `${card}の請求（${Number(key.slice(5))}月）`, cat: CARD_PAY, card, amt: amount, pay: acct, billKey: key, at: Date.now()});
  });
  renderAll(); closeBill();
});
$("bDel").addEventListener("click", () => {
  const {card, key} = bill;
  change(st => { st.tx = st.tx.filter(t => !(t.cat === CARD_PAY && t.card === card && billKeyOfTx(t) === key)); });
  renderAll(); closeBill();
});

/* ---------- 固定費 ---------- */
let fx = null;
const monthLabel = k => `${k.slice(0, 4)}年${Number(k.slice(5))}月`;
const ruleLabel = r => r === "next" ? "（休日は次の平日）" : r === "prev" ? "（休日は前の平日）" : "";
function renderFixed(box = $("fixed")){
  box.innerHTML = "";
  const key = monthKey(todayIso()), on = state.fixed.filter(f => fixedActive(f, key));
  const n = state.fixed.length, total = sum(on, f => fixedAmt(f, key));
  if (box.id === "fixed") {
    $("fxSummary").textContent = n ? `${n === on.length ? `${n}件` : `登録${n}件（今月は${on.length}件）`}・今月 ${fmtYen(total)}` : "";
    $("fxSummary").hidden = !n;
    // 履歴・予定の「固定費」にも、今月の分を日付順に出す（12/18 2回目レビュー。要約だけで中身が見えなかった）
    const fm = $("fxMonth"), key = monthKey(todayIso()); fm.innerHTML = "";
    if (!n) fm.innerHTML = '<span class="empty">固定費はまだありません。家賃やスマホ代などを入れると、引き落とし日に自動で残高から引かれます。</span>';
    const mon = activeFixed(key).map(f => ({f, d: f.method === CARD_METHOD ? "" : (fixedDate(f, key) || "")})).sort((a, b) => (a.d || "9").localeCompare(b.d || "9"));
    mon.slice(0, 8).forEach(({f, d}) => fm.appendChild(line(md(d), f.name, f.method, Number(f.amt) || 0, {tap: () => openFx(state.fixed.find(x => x.id === f.id))})));
    if (mon.length > 8) fm.appendChild(el("span", "muted", `ほか${mon.length - 8}件は「すべて見る」で`));
  }
  if (!n) { box.innerHTML = '<span class="empty">固定費はまだありません。</span>'; return; }
  const groups = [["口座・お財布から", state.fixed.filter(f => f.method !== CARD_METHOD)], ["カードで（カードの請求に含まれます）", cardFixed()]];
  groups.forEach(([title, list]) => {
    if (!list.length) return;
    box.appendChild(el("div", "groupH", title));
    list.slice().sort((a, b) => (Number(a.day) || 99) - (Number(b.day) || 99)).forEach(f => {
      const when = (f.month ? `毎年${f.month}月${f.method === CARD_METHOD ? "" : dayText(f.day)}` : f.method === CARD_METHOD ? "" : `毎月${dayText(f.day)}`) + (f.method === CARD_METHOD ? (f.month ? "・" : "") + f.card : `${ruleLabel(f.rule)}・${f.method}`);
      const span = f.to && f.to < key ? `${monthLabel(f.to)}で終了` : f.from && f.from > key ? `${monthLabel(f.from)}から` : f.to ? `${monthLabel(f.to)}まで` : "";
      const over = f.over && f.over[key] != null ? "今月は金額を変更" : "";
      const share = f.month ? `月割り ${fmtYen(yearShare(f))}` : "";
      const row = line(f.method === CARD_METHOD ? "" : dayText(f.day), f.name, [when, f.cat, span, over, share].filter(Boolean).join("・"), f.month ? Number(f.amt) : fixedAmt(f, key), {tap: () => openFx(f)});
      if (!fixedActive(f, key)) row.classList.add("off");
      box.appendChild(row);
    });
  });
  const t = el("div", "total"); t.append(el("span", "", "今月の合計"), el("span", "num", fmtYen(total)));
  box.appendChild(t);
}
// 選択肢の最後に「＋ 新しく作る」。押すとその場で名前を入れて追加できる。onAdd がエラー文を返したら表示する
function newForm(placeholder, onAdd, onCancel){
  const w = el("div", "newPay"), inp = el("input"); inp.placeholder = placeholder; inp.autocomplete = "off";
  const msg = el("span", "hint over"); msg.hidden = true;
  const no = el("button", "btn ghost small", "やめる"), ok = el("button", "btn primary small", "追加"); no.type = ok.type = "button";
  const go = () => { const v = inp.value.trim(); if (!v) { inp.focus(); return; } const e = onAdd(v); if (e) { msg.hidden = false; msg.textContent = e; } };
  ok.addEventListener("click", go); no.addEventListener("click", onCancel);
  inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); go(); } });
  const bt = el("div", "btns"); bt.append(no, ok);
  w.append(inp, msg, bt); setTimeout(() => inp.focus(), 0);
  return w;
}
function addNewChip(box, placeholder, onAdd){
  const b = el("button", "addNew", "＋ 新しく作る"); b.type = "button";
  b.addEventListener("click", () => { const w = newForm(placeholder, onAdd, () => w.replaceWith(b)); b.replaceWith(w); });
  box.appendChild(b);
}
const nameTaken = v => S().accounts.includes(v) || S().cards.includes(v) ? `「${v}」はもうあります。` : "";
function createCat(v){
  if (S().cats.includes(v)) return `「${v}」はもうあります。`;
  if ([INCOME, CARD_PAY, MOVE].includes(v)) return `「${v}」はカテゴリの名前に使えません。`;
  change(st => st.settings.cats.push(v)); return "";
}
function createPay(v, card, close, payDay, rule){
  const e = nameTaken(v); if (e) return e;
  change(st => {
    if (!card) { st.settings.accounts.push(v); return; }
    st.settings.cards.push(v);
    st.settings.cardInfo[v] = {close, lag: 1, pay: payDay, rule: rule === "prev" ? "prev" : "next", account: st.settings.accounts.find(a => !st.settings.savings.includes(a)) || st.settings.accounts[0]};
  });
  return "";
}
// 支払方法の「＋ 新しく作る」：口座・お財布か、カード（締め日・引き落とし日も）を作る
function addPayChip(box, allowCard, onDone){
  const b = el("button", "addNew", "＋ 新しく作る"); b.type = "button";
  b.addEventListener("click", () => {
    let card = allowCard === "only";
    const w = el("div", "newPay");
    const seg = el("div", "seg"); seg.setAttribute("role", "group");
    const sA = el("button", "", "口座・お財布"), sC = el("button", "", "クレジットカード"); sA.type = sC.type = "button"; seg.append(sA, sC);
    const inp = el("input"); inp.autocomplete = "off";
    const grid = el("div", "row2");
    const mk = (label, opts, val) => { const l = el("label", "", label), sel = el("select"); opts.forEach(([v, t]) => { const o = el("option", "", t); o.value = v; sel.appendChild(o); }); sel.value = val; l.appendChild(sel); grid.appendChild(l); return sel; };
    const close = mk("締め日", CLOSE_OPTS, 0);
    const payD = mk("引き落とし日（翌月）", [...Array(31)].map((_, d) => [d + 1, `${d + 1}日`]), 27);
    const ruleS = mk("引き落とし日が休日のとき", [["next", "次の平日"], ["prev", "前の平日"]], "next");
    const note = el("span", "hint", "引き落とし口座や「翌々月払い」は、あとで設定で変えられます。");
    const msg = el("span", "hint over"); msg.hidden = true;
    const draw = () => {
      sA.setAttribute("aria-pressed", String(!card)); sC.setAttribute("aria-pressed", String(card));
      grid.hidden = note.hidden = !card;
      inp.placeholder = card ? "カードの名前（例：〇〇カード）" : "口座・お財布の名前（例：〇〇銀行）";
    };
    sA.addEventListener("click", () => { card = false; draw(); }); sC.addEventListener("click", () => { card = true; draw(); });
    const no = el("button", "btn ghost small", "やめる"), ok = el("button", "btn primary small", "追加"); no.type = ok.type = "button";
    no.addEventListener("click", () => w.replaceWith(b));
    ok.addEventListener("click", () => {
      const v = inp.value.trim(); if (!v) { inp.focus(); return; }
      const e = createPay(v, card, Number(close.value), Number(payD.value), ruleS.value);
      if (e) { msg.hidden = false; msg.textContent = e; return; }
      onDone(v, card);
    });
    const bt = el("div", "btns"); bt.append(no, ok);
    if (allowCard === true) w.append(seg);
    w.append(inp, grid, note, msg, bt); draw(); b.replaceWith(w); inp.focus();
  });
  box.appendChild(b);
}
// 毎月の何日・何年何月を、カレンダーのような表から選ぶ
const dayText = d => Number(d) === 31 ? "月末" : `${d}日`;
const pickVal = id => $(id).dataset.value || "";
function picker(host, o){
  host.innerHTML = ""; host.classList.remove("open");
  host.dataset.value = o.value == null ? "" : String(o.value);
  const btn = el("button", "pickBtn"); btn.type = "button";
  const panel = el("div", "pickPanel"); panel.hidden = true;
  const label = v => o.type === "day" ? (v ? (Number(v) === 1 ? "1日（月初）" : dayText(v)) : "選んでください") : o.type === "moy" ? (v ? `${v}月` : "選んでください") : (v ? monthLabel(v) : o.empty);
  const close = () => { panel.hidden = true; host.classList.remove("open"); };
  const set = v => { host.dataset.value = v; btn.textContent = label(v); close(); if (o.onChange) o.onChange(v); };
  const cell = (text, on, fn, cls) => { const c = el("button", cls || "", text); c.type = "button"; c.setAttribute("aria-pressed", String(on)); c.addEventListener("click", fn); return c; };
  btn.textContent = label(host.dataset.value);
  let year = 0;
  const draw = () => {
    panel.innerHTML = "";
    const v = host.dataset.value;
    if (o.type === "day") {
      const q = el("div", "pickQuick");
      q.append(cell("月初（1日）", v === "1", () => set("1")), cell("月末", v === "31", () => set("31")));
      const g = el("div", "pickGrid days");
      // 1日は上の「月初（1日）」だけに色を付ける（同じ日に2つ色が付かないように）
      for (let d = 1; d <= 30; d++) g.appendChild(cell(String(d), d > 1 && String(d) === v, () => set(String(d))));
      panel.append(q, g);
      panel.appendChild(el("span", "hint", "29〜31日がない月は、その月の最後の日になります。"));
      return;
    }
    if (o.type === "moy") {
      const g = el("div", "pickGrid months");
      for (let m = 1; m <= 12; m++) g.appendChild(cell(`${m}月`, String(m) === v, () => set(String(m))));
      panel.appendChild(g);
      return;
    }
    if (!year) year = Number((v || (o.min && o.min()) || monthKey(todayIso())).slice(0, 4));
    const nav = el("div", "pickNav");
    const pv = el("button", "iconbtn", "‹"), nx = el("button", "iconbtn", "›"); pv.type = nx.type = "button";
    pv.setAttribute("aria-label", "前の年"); nx.setAttribute("aria-label", "次の年");
    pv.addEventListener("click", () => { year--; draw(); }); nx.addEventListener("click", () => { year++; draw(); });
    nav.append(pv, el("b", "num", `${year}年`), nx);
    const g = el("div", "pickGrid months"), now = monthKey(todayIso());
    const lo = o.min ? o.min() : "";
    for (let m = 1; m <= 12; m++) { const k = `${year}-${pad(m)}`, c = cell(`${m}月`, k === v, () => set(k), k === now ? "now" : ""); if (lo && k < lo) c.disabled = true; g.appendChild(c); }
    panel.append(nav, g);
    if (o.empty) panel.appendChild(cell(o.empty, v === "", () => set(""), "wide"));
  };
  btn.addEventListener("click", () => {
    if (!panel.hidden) return close();
    document.querySelectorAll(".pick.open").forEach(p => { p.classList.remove("open"); p.querySelector(".pickPanel").hidden = true; });
    year = 0; draw(); panel.hidden = false; host.classList.add("open");
  });
  host.append(btn, panel);
}
function fxChips(){
  chips($("fCats"), outCats(fx.cat), () => fx.cat, v => fx.cat = v);
  addNewChip($("fCats"), "カテゴリ名", v => { const e = createCat(v); if (e) return e; fx.cat = v; fxChips(); renderAll(); });
  const methods = [...pays(fx.method === CARD_METHOD ? null : fx.method), ...S().cards];
  chips($("fMethods"), methods, () => fx.method === CARD_METHOD ? fx.card : fx.method, v => { if (isCard(v)) { fx.method = CARD_METHOD; fx.card = v; } else { fx.method = v; fx.card = ""; } fxChips(); }, n => isCard(n) ? "card" : "");
  addPayChip($("fMethods"), true, (v, card) => {
    if (card) { fx.method = CARD_METHOD; fx.card = v; } else { fx.method = v; fx.card = ""; }
    fxChips(); renderAll();
  });
  const card = fx.method === CARD_METHOD;
  $("fDayWrap").hidden = card; $("fCardNote").hidden = !card;
  $("fMonthly").setAttribute("aria-pressed", String(!fx.yearly)); $("fYearly").setAttribute("aria-pressed", String(!!fx.yearly));
  $("fMonthWrap").hidden = !fx.yearly; $("fYearNote").hidden = !fx.yearly;
  $("fDayLabel").textContent = fx.yearly ? "引き落とし日" : "毎月の引き落とし日";
  $("fAmtLabel").firstChild.textContent = fx.yearly ? "金額（円・1回分）" : "金額（円・毎月）";
  $("fOverBox").hidden = !!fx.yearly;
  [["fKeep","keep"],["fPrev","prev"],["fNext","next"]].forEach(([id, v]) => $(id).setAttribute("aria-pressed", String((fx.rule || "keep") === v)));
  fxNextDate();
  renderOvers();
}
// 次に引き落とされる日を、保存する前に見せる（休日で前後の月にずれることもある）
function nextDates(day, rule, from, to, n = 2, month){
  if (!day) return [];
  const t = todayIso(), out = [], o = {day, rule, from, to, month};
  keysAround(t, addDays(t, month ? 800 : 120)).forEach(k => {
    if (!fixedActive(o, k)) return;
    const [y, m] = k.split("-").map(Number), d = adjustWeekday(isoOf(y, m, Math.min(Number(day), daysIn(y, m))), rule);
    if (d > t && !out.includes(d)) out.push(d);
  });
  return out.sort().slice(0, n);
}
const dateLong = iso => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8))}（${"日月火水木金土"[dow(iso)]}）`;
function fxNextDate(){
  const ds = fx && fx.method !== CARD_METHOD && (!fx.yearly || pickVal("fMonth")) ? nextDates(pickVal("fDay"), fx.rule, pickVal("fFrom"), pickVal("fTo"), 2, fx.yearly ? pickVal("fMonth") : null) : [];
  $("fNextDate").textContent = ds.length ? `次の引き落とし日：${ds.map(dateLong).join("、")}` : "";
}
function incNextDate(){
  const ds = inc && inc.kind === "monthly" ? nextDates(pickVal("iDay"), $("iRule").value, pickVal("iFrom"), pickVal("iTo")) : [];
  $("iNextDate").textContent = ds.length ? `次の入金日：${ds.map(dateLong).join("、")}` : "";
}
function renderOvers(){
  const box = $("fOvers"); box.innerHTML = "";
  Object.keys(fx.over).sort().forEach(k => {
    const r = el("div", "overRow");
    const x = el("button", "x", "×"); x.type = "button"; x.setAttribute("aria-label", monthLabel(k) + "の金額を元に戻す");
    x.addEventListener("click", () => { delete fx.over[k]; renderOvers(); });
    r.append(el("span", "", monthLabel(k)), el("span", "num", fmtYen(fx.over[k])), x);
    box.appendChild(r);
  });
  if (Object.keys(fx.over).length) $("fOverBox").open = true;
}
function openFx(f){
  const key = monthKey(todayIso());
  fx = {id: f ? f.id : null, cat: f ? f.cat : "住居", method: f ? f.method : S().accounts[0], card: f ? (f.card || "") : "", rule: f ? (f.rule || "keep") : "next",
    over: Object.assign({}, f && f.over || {}), yearly: !!(f && f.month)};
  picker($("fMonth"), {type: "moy", value: f && f.month ? f.month : "", onChange: fxNextDate});
  $("fxEditH").textContent = f ? "固定費を修正する" : "固定費を追加する";
  $("fName").value = f ? f.name : ""; $("fAmt").value = f ? yenStr(f.amt) : "";
  picker($("fDay"), {type: "day", value: f && f.day ? f.day : "", onChange: fxNextDate});
  picker($("fFrom"), {type: "month", empty: "はじめから", value: f ? (f.from || "") : key, onChange: fxNextDate});
  picker($("fTo"), {type: "month", empty: "ずっと", value: f ? (f.to || "") : "", min: () => pickVal("fFrom"), onChange: fxNextDate});
  picker($("fOverMonth"), {type: "month", value: key});
  $("fOverAmt").value = "";
  $("fOverBox").open = false;
  $("fSave").textContent = f ? "保存する" : "追加する";
  $("fDel").hidden = !f; $("fDelConfirm").hidden = true; $("fMsg").hidden = true;
  fxChips(); openSheet($("fxBg"));
}
const closeFx = sheet($("fxBg"), $("fxClose"), () => { fx = null; });
$("addFx").addEventListener("click", () => openFx(null));
$("addFx2").addEventListener("click", () => openFx(null));
$("fKeep").addEventListener("click", () => { fx.rule = "keep"; fxChips(); });
$("fMonthly").addEventListener("click", () => { fx.yearly = false; fxChips(); });
$("fYearly").addEventListener("click", () => { fx.yearly = true; fxChips(); });
$("fPrev").addEventListener("click", () => { fx.rule = "prev"; fxChips(); });
$("fNext").addEventListener("click", () => { fx.rule = "next"; fxChips(); });
moneyInput($("fAmt")); moneyInput($("fOverAmt"));
$("fOverAdd").addEventListener("click", () => {
  const k = pickVal("fOverMonth"), v = digits($("fOverAmt").value);
  if (!k) { show($("fMsg"), false, "月を選んでください。"); return; }
  if (v === "") { show($("fMsg"), false, "その月の金額を入れてください。"); return; }
  fx.over[k] = Number(v); $("fOverAmt").value = ""; $("fMsg").hidden = true; renderOvers();
});
$("fSave").addEventListener("click", () => {
  const name = $("fName").value.trim(), amount = Number(digits($("fAmt").value)), card = fx.method === CARD_METHOD, day = Number(pickVal("fDay"));
  const from = pickVal("fFrom"), to = pickVal("fTo");
  if (!name) { show($("fMsg"), false, "項目名を入れてください。"); return; }
  if (!amount) { show($("fMsg"), false, "金額を入れてください。"); return; }
  const month = fx.yearly ? Number(pickVal("fMonth")) : 0;
  if (fx.yearly && !(month >= 1 && month <= 12)) { show($("fMsg"), false, "何月に引き落とされるかを選んでください。"); return; }
  if (!card && !(day >= 1 && day <= 31)) { show($("fMsg"), false, fx.yearly ? "引き落とし日を選んでください。" : "毎月の引き落とし日を選んでください。"); return; }
  if (from && to && to < from) { show($("fMsg"), false, "「いつまで」は「いつから」より後の月にしてください。"); return; }
  const rec = {cat: fx.cat, name, amt: amount, method: fx.method, card: card ? fx.card : "", day: card ? null : day, rule: card ? "keep" : fx.rule, from, to, over: fx.yearly ? {} : Object.assign({}, fx.over)};
  if (month) rec.month = month;
  const id = fx.id || newId(), isNew = !fx.id;
  change(st => { const f = st.fixed.find(x => x.id === id); if (f) { Object.assign(f, rec); if (!month) delete f.month; } else if (isNew) st.fixed.push({id, ...rec}); });
  renderAll(); closeFx();
});
$("fDel").addEventListener("click", () => { $("fDel").hidden = true; $("fDelConfirm").hidden = false; });
$("fDelNo").addEventListener("click", () => { $("fDel").hidden = false; $("fDelConfirm").hidden = true; });
$("fDelYes").addEventListener("click", () => { const id = fx.id, r = state.fixed.find(x => x.id === id); closeFx(); delUndo("fixed", id, `固定費${delName(r, "")}`); });
/* ---------- 収入の予定 ---------- */
function renderIncomes(box = $("incomes")){
  box.innerHTML = "";
  const today = todayIso(), key = monthKey(today);
  const plans = state.plans.filter(p => p.date >= addDays(today, -7)).sort((a, b) => a.date.localeCompare(b.date));
  if (!state.incomes.length && !plans.length) box.innerHTML = '<span class="empty">まだありません。給料など毎月の収入を入れると、次の収入日まで使えるお金がわかります。</span>';
  state.incomes.forEach(inc => {
    const nx = incomeEvents(today, addDays(today, 400)).find(e => e.inc === inc);
    const span = inc.to && inc.to < key ? `${monthLabel(inc.to)}で終了` : inc.from && inc.from > key ? `${monthLabel(inc.from)}から` : inc.to ? `${monthLabel(inc.to)}まで` : "";
    const sub = [`毎月${dayText(inc.day)}${ruleLabel(inc.rule)}`, inc.account + (isSaving(inc.account) ? "（貯金用）" : ""), nx ? `次は${md(nx.date)}` : "", span].filter(Boolean).join("・");
    const row = line(dayText(inc.day), inc.name, sub, Number(inc.amt) || 0, {tap: () => openInc(inc, "monthly"), plus: true});
    if (!nx) row.classList.add("off");
    box.appendChild(row);
  });
  plans.forEach(p => box.appendChild(line(md(p.date), p.name, `1回だけ・${p.account}` + (p.date < today ? "・予定日を過ぎています" : ""), Number(p.amt) || 0, {tap: () => openInc(p, "once"), plus: true})));
  if (!$("sSave").dataset.touched) $("sSave").value = yenStr(S().save);
  $("saveLink").textContent = `毎月先に分けておく貯金：${S().save ? fmtYen(S().save) : "なし"}（変える ›）`;
}
let inc = null;
function incKind(k){
  inc.kind = k;
  $("iMonthly").setAttribute("aria-pressed", String(k === "monthly")); $("iOnce").setAttribute("aria-pressed", String(k === "once"));
  $("iMonthlyWrap").hidden = k !== "monthly"; $("iDateWrap").hidden = k !== "once";
  incNextDate();
}
$("iRule").addEventListener("change", incNextDate);
function incAccts(){
  chips($("iAccts"), pays(inc.account), () => inc.account, v => inc.account = v, n => isSaving(n) ? "saving" : "");
  addPayChip($("iAccts"), false, v => { inc.account = v; incAccts(); renderAll(); });
}
function openInc(r, kind){
  const key = monthKey(todayIso());
  inc = {id: r ? r.id : null, kind, account: r ? r.account : S().accounts[0], orig: kind};
  $("incEditH").textContent = r ? "収入の予定を直す" : "収入の予定を追加する";
  $("iName").value = r ? r.name : (kind === "monthly" && !state.incomes.length ? "給料" : "");
  $("iAmt").value = r ? yenStr(r.amt) : "";
  picker($("iDay"), {type: "day", value: r && kind === "monthly" ? r.day : 25, onChange: incNextDate});
  $("iRule").value = r && kind === "monthly" ? (r.rule || "keep") : "prev";
  picker($("iFrom"), {type: "month", empty: "はじめから", value: r && kind === "monthly" ? (r.from || "") : key, onChange: incNextDate});
  picker($("iTo"), {type: "month", empty: "ずっと", value: r && kind === "monthly" ? (r.to || "") : "", min: () => pickVal("iFrom"), onChange: incNextDate});
  $("iDate").value = r && kind === "once" ? r.date : "";
  $("iSave").textContent = r ? "保存する" : "追加する";
  $("iDel").hidden = !r; $("iDelConfirm").hidden = true; $("iMsg").hidden = true;
  // 既存の予定は種類を変えられない（毎月⇔1回）。新しく作るときだけ切り替えられる
  $("iMonthly").disabled = $("iOnce").disabled = !!r;
  incKind(kind); incAccts(); openSheet($("incBg"));
}
const closeInc = sheet($("incBg"), $("incClose"), () => { inc = null; });
$("addInc").addEventListener("click", () => openInc(null, "monthly"));
$("addPlan").addEventListener("click", () => openInc(null, "once"));
$("iMonthly").addEventListener("click", () => incKind("monthly"));
$("iOnce").addEventListener("click", () => incKind("once"));
moneyInput($("iAmt"));
$("iSave").addEventListener("click", () => {
  const name = $("iName").value.trim(), amt = Number(digits($("iAmt").value)) || 0;
  if (!name) { show($("iMsg"), false, "名前を入れてください。"); return; }
  if (!amt) { show($("iMsg"), false, "金額を入れてください（だいたいでかまいません）。"); return; }
  const id = inc.id || newId(), acct = inc.account;
  if (inc.kind === "monthly") {
    const from = pickVal("iFrom"), to = pickVal("iTo");
    if (from && to && to < from) { show($("iMsg"), false, "「いつまで」は「いつから」より後の月にしてください。"); return; }
    const rec = {name, amt, day: Number(pickVal("iDay")) || 25, rule: $("iRule").value, account: acct, from, to};
    change(st => { const x = st.incomes.find(i => i.id === id); if (x) Object.assign(x, rec); else st.incomes.push({id, ...rec}); });
  } else {
    const date = $("iDate").value;
    if (!date) { show($("iMsg"), false, "入金日を入れてください。"); return; }
    if (farDate(date)) { show($("iMsg"), false, FAR_MSG); return; }
    const rec = {name, amt, date, account: acct};
    change(st => { const x = st.plans.find(i => i.id === id); if (x) Object.assign(x, rec); else st.plans.push({id, ...rec}); });
  }
  renderAll(); closeInc();
});
$("iDel").addEventListener("click", () => { $("iDel").hidden = true; $("iDelConfirm").hidden = false; });
$("iDelNo").addEventListener("click", () => { $("iDel").hidden = false; $("iDelConfirm").hidden = true; });
$("iDelYes").addEventListener("click", () => {
  const id = inc.id, key = inc.kind === "monthly" ? "incomes" : "plans", r = state[key].find(x => x.id === id);
  closeInc(); delUndo(key, id, `収入の予定${delName(r, "")}`);
});
/* ---------- 予定の支出・収入（仮）の一覧と入力（docs/specs/temps.md） ---------- */
function renderTemps(){
  const box = $("temps"); box.innerHTML = "";
  const today = todayIso(), list = state.temps.slice().sort((a, b) => a.date.localeCompare(b.date));
  if (!list.length && !plannedMoves().length) box.innerHTML = '<span class="empty">まだありません。「来月の飲み会 ¥5,000」のように入れると、それを引いた「使えるお金」がわかります。</span>';
  list.forEach(t => {
    const w = tempWhen(t), past = t.date < today;
    const sub = [t.kind === "in" ? "収入" : "支出", t.pay + (w.card ? `（${md(w.date)}に${w.acct}から引き落とし）` : ""), past ? "日付を過ぎています（計算に入れていません）" : ""].filter(Boolean).join("・");
    const row = line(md(t.date), t.name, sub, Number(t.amt) || 0, {tap: () => openTemp(t), plus: t.kind === "in", subWarn: past});
    box.appendChild(row);
  });
  // 予定に入れた口座の間の移動も、ここに出して直せるようにする（12/18 2回目レビュー D）。記録なので計算にはもう入っている
  const mv = plannedMoves();
  if (mv.length) {
    box.appendChild(el("p", "ledgerH", "口座の間の移動の予定"));
    mv.forEach(t => box.appendChild(line(md(t.date), `${t.pay} → ${t.to}`, t.date > today ? "移動の予定（残高にはその日から入れます）" : "移したか、まだ確かめていません", Number(t.amt) || 0, {tap: () => openEdit(t), subWarn: t.date <= today})));
  }
}
// 予定に入れた移動：明日からの移動と、その日が来たのにまだ「移した」と答えていない移動プラン
const isPlanMove = t => t.cat === MOVE && (t.plan || t.memo === "移動プラン") && !t.done;
const plannedMoves = () => state.tx.filter(t => t.cat === MOVE && (t.date > todayIso() || isPlanMove(t))).sort((a, b) => a.date.localeCompare(b.date));
// その日になった移動プランは「移しましたか？」と聞く
function renderMoveAsk(){
  const bar = $("moveBar"), t = state.sample ? null : state.tx.filter(x => isPlanMove(x) && x.date <= todayIso()).sort((a, b) => a.date.localeCompare(b.date))[0];
  bar.hidden = !t;
  if (!t) return;
  bar.dataset.id = t.id;
  $("moveText").textContent = `${t.date === todayIso() ? "今日" : md(t.date)}の移動（${t.pay} → ${t.to} ${freeYen(t.amt)}）は移しましたか？`;
}
$("moveDone").addEventListener("click", () => {
  const id = $("moveBar").dataset.id;
  if (!change(st => { const t = st.tx.find(x => x.id === id); if (t) t.done = 1; })) return;
  renderAll(); toast("移したことにしました。残高はこの移動を入れて計算しています。");
});
$("moveNot").addEventListener("click", () => {
  // まだなら明日に延ばす（その日まで残高に入れない）。やめるなら「履歴・予定」から消せる
  const id = $("moveBar").dataset.id, t0 = state.tx.find(x => x.id === id); if (!t0) return;
  const before = t0.date, next = addDays(todayIso(), 1);
  if (!change(st => { const t = st.tx.find(x => x.id === id); if (t) t.date = next; })) return;
  renderAll();
  toast(`移動を明日（${md(next)}）に延ばしました。移さないなら「履歴・予定」の予定（仮）から消せます。`, () => { change(st => { const t = st.tx.find(x => x.id === id); if (t) t.date = before; }); renderAll(); });
});
let tmp = null;
const tmpList = () => tmp.kind === "out" ? [...S().accounts, ...S().cards] : S().accounts;
function tmpKind(k){
  tmp.kind = k;
  $("tmpKOut").setAttribute("aria-pressed", String(k === "out")); $("tmpKIn").setAttribute("aria-pressed", String(k === "in"));
  $("tmpDateL").firstChild.textContent = k === "in" ? "入る日" : "使う日";
  $("tmpPayL").textContent = k === "in" ? "入金される口座" : "支払方法";
  $("tmpName").placeholder = k === "in" ? "例：立て替えた分を返してもらう" : "例：飲み会";
  $("tmpRec").textContent = k === "in" ? "実際に入ったので記録する" : "実際に使ったので記録する";
  if (!tmpList().includes(tmp.pay)) tmp.pay = k === "out" && tmpList().includes(S().lastPay) ? S().lastPay : S().accounts[0];
  tmpPays();
}
function tmpPays(){
  chips($("tmpPays"), tmpList(), () => tmp.pay, v => { tmp.pay = v; tmpHint(); }, n => isCard(n) ? "card" : isSaving(n) ? "saving" : "");
  addPayChip($("tmpPays"), tmp.kind === "out", v => { tmp.pay = v; tmpPays(); renderAll(); });
  tmpHint();
}
function tmpHint(){
  const d = $("tmpDate").value, h = $("tmpHint");
  if (tmp.kind === "out" && isCard(tmp.pay)) h.textContent = d ? `カードで払う予定なので、${md(cardPayDate(tmp.pay, billKeyOfUse(tmp.pay, d)))}の${tmp.pay}の引き落とし（${cardInfo(tmp.pay).account}から）として計算します。` : "カードで払う予定なら、そのカードの引き落とし日に計算します。";
  else if (isSaving(tmp.pay)) h.textContent = "貯金用の口座の予定は「使えるお金」には入りません（口座ごとの見込みにだけ入ります）。";
  else h.textContent = "予定（仮）です。記録ではないので、振り返りや残高には入りません。その日が過ぎたら、実際の金額を記録してください（ここから記録すると、予定は消えます）。";
}
function openTemp(r, kind){
  tmp = {id: r ? r.id : null, kind: r ? r.kind : kind || "out", pay: r ? r.pay : null, date: r ? r.date : ""};
  $("tmpEditH").textContent = r ? "予定（仮）を直す" : "予定（仮）を入れる";
  $("tmpName").value = r ? r.name : ""; $("tmpAmt").value = r ? yenStr(r.amt) : "";
  $("tmpDate").value = r ? r.date : "";
  $("tmpSave").textContent = r ? "保存する" : "追加する";
  $("tmpRec").hidden = $("tmpDel").hidden = !r; $("tmpDelConfirm").hidden = true; $("tmpMsg").hidden = true;
  tmpKind(tmp.kind); openSheet($("tmpBg"));
}
const closeTemp = sheet($("tmpBg"), $("tmpClose"), () => { tmp = null; });
$("addTempOut").addEventListener("click", () => openTemp(null, "out"));
$("addTempIn").addEventListener("click", () => openTemp(null, "in"));
$("tmpKOut").addEventListener("click", () => tmpKind("out"));
$("tmpKIn").addEventListener("click", () => tmpKind("in"));
$("tmpDate").addEventListener("input", tmpHint);
// 直したら前のエラーは消す（12/18 2回目レビュー：日付を入れたあとも残っていた）
["tmpDate", "tmpAmt", "tmpName"].forEach(id => ["input", "change"].forEach(ev => $(id).addEventListener(ev, () => { $("tmpMsg").hidden = true; })));
// 日付の近道：明日・来週（7日後）・来月（来月の同じ日。ない日は月末）
$("tmpQuick").addEventListener("click", e => {
  const b = e.target.closest("button[data-q]"); if (!b) return;
  const t = todayIso(), q = b.dataset.q;
  let d = q === "m" ? (() => { const k = addMonthKey(monthKey(t), 1), [y, m] = k.split("-").map(Number); return isoOf(y, m, Math.min(Number(t.slice(8)), daysIn(y, m))); })() : addDays(t, Number(q));
  $("tmpDate").value = d; $("tmpDate").dispatchEvent(new Event("input", {bubbles: true}));
});
moneyInput($("tmpAmt"));
$("tmpSave").addEventListener("click", () => {
  const amt = Number(digits($("tmpAmt").value)) || 0, date = $("tmpDate").value;
  const name = $("tmpName").value.trim() || (tmp.kind === "in" ? "収入" : "支出");
  if (!amt) { show($("tmpMsg"), false, "金額を入れてください（だいたいでかまいません）。"); return; }
  if (!date) { show($("tmpMsg"), false, tmp.kind === "in" ? "入る日を入れてください（だいたいの日でかまいません）。" : "使う日を入れてください（だいたいの日でかまいません）。"); return; }
  if (date < todayIso() && date !== tmp.date) { show($("tmpMsg"), false, "今日より前の日付は予定にできません。もう使った・入った分は「実際に使ったので記録する」か「記録する」の画面で記録してください。"); return; }
  if (farDate(date)) { show($("tmpMsg"), false, FAR_MSG); return; }
  const id = tmp.id || newId(), isNew = !tmp.id, rec = {kind: tmp.kind, name, amt, date, pay: tmp.pay}, fromAdd = tmp.fromAdd, fb = freeMoney();
  if (!change(st => { const x = st.temps.find(v => v.id === id); if (x) Object.assign(x, rec); else st.temps.push({id, ...rec}); })) { show($("tmpMsg"), false, "端末に保存できませんでした。入力はそのまま残してあります。"); return; }
  if (fromAdd) clearAdd();
  renderAll(); closeTemp();
  const fm = freeMoney();
  toast(`予定（仮）「${name}」を${isNew ? "入れました" : "直しました"}。` + (fm.est.rec ? " " + tempEffect(fb, fm, rec) : ""),
    isNew ? () => { change(st => { st.temps = st.temps.filter(v => v.id !== id); }); renderAll(); } : null,
    fm.est.rec ? ["使えるお金を見る", () => { showTab("tHome"); showChk("now"); }] : null);
});
// 予定（仮）を入れた・直したとき、どの金額が変わったかを伝える（次の収入より後の予定は「収入のあと」だけが変わる, 12/18）
function tempEffect(fb, fm, t){
  if (fm.free !== fb.free) return `次の収入まで使えるお金は ${fmtYen(fb.free)} → ${fmtYen(fm.free)} です。`;
  const d = fm.afterFree - fb.afterFree;
  if (d) return `${md(fm.next)}の収入のあとに使えるお金が${fmtYen(Math.abs(d))}${d < 0 ? "減ります" : "増えます"}。次の収入までの金額は変わりません。`;
  // 変わらない理由は1つに絞る（12/18 2回目レビュー）
  const w = t ? tempWhen(t) : null;
  if (w && isSaving(w.acct)) return `貯金用の口座（${w.acct}）の予定なので、使えるお金には入れていません。`;
  if (w && w.card) return `${w.card}の引き落としが${md(w.date)}で、今の計算の期間（${md(addDays(fm.afterEnd, -1))}まで）より先なので、使えるお金はまだ変わりません。`;
  return `${w ? md(w.date) + "は" : "この予定は"}今の計算の期間（${md(addDays(fm.afterEnd, -1))}まで）より先なので、使えるお金はまだ変わりません。`;
}
// 「記録する」の画面から：入れかけた内容（金額・内容・支払方法・日付）のまま、予定（仮）のシートを開く（12/18 利用者の希望）
$("addToTemp").addEventListener("click", () => {
  if (kind === "move") return;
  openTemp(null, kind);
  const a = digits($("amt").value), d = $("date").value;
  if (a) $("tmpAmt").value = yenStr(Number(a));
  $("tmpName").value = $("memo").value.trim();
  if (d && d > todayIso()) $("tmpDate").value = d;
  if (tmpList().includes(pay)) { tmp.pay = pay; tmpPays(); }
  tmp.fromAdd = !!(a || $("memo").value.trim());
});
$("tmpDel").addEventListener("click", () => { $("tmpDel").hidden = true; $("tmpDelConfirm").hidden = false; });
$("tmpDelNo").addEventListener("click", () => { $("tmpDel").hidden = false; $("tmpDelConfirm").hidden = true; });
$("tmpDelYes").addEventListener("click", () => {
  const id = tmp.id, r = state.temps.find(x => x.id === id);
  closeTemp(); delUndo("temps", id, `予定（仮）${delName(r, "")}`);
});
// 実際に使った・入ったら：「記録する」の画面に入れて、記録したときに予定から外す（二重に数えない）
let fromTemp = null;
$("tmpRec").addEventListener("click", () => { const t = state.temps.find(x => x.id === tmp.id); closeTemp(); if (t) recordTemp(t); });
function recordTemp(t){
  showTab("tAdd"); clearAdd(); setKind(t.kind);
  if (payList().includes(t.pay)) pay = t.pay;
  renderAddChips();
  $("amt").value = yenStr(t.amt); $("memo").value = t.name; $("date").value = t.date < todayIso() ? t.date : todayIso();
  fromTemp = t; payHint();
  show($("saveMsg"), true, `予定（仮）「${t.name}」を記録にします。実際の金額・${t.kind === "out" ? "カテゴリ・" : ""}日付を確かめて「記録する」を押すと、予定からは消えます。`);
  $("amt").focus();
}

// 予定日を過ぎた収入がまだ記録されていなければ知らせる
function renderMiss(){
  const miss = missedIncomes().filter(e => !(S().missSnooze || []).includes(e.name + e.date));
  const bar = $("missBar");
  if (!miss.length || state.sample) { bar.hidden = true; return; }
  const e = miss[0];
  bar.hidden = false; bar.dataset.k = e.name + e.date;
  $("missText").textContent = `${md(e.date)}の「${e.name}」（予定 ${fmtYen(e.amt)}）はもう入りましたか？ 入ったら記録しておくと、残高と使えるお金が正しくなります。`;
  $("missRec").onclick = () => {
    showTab("tAdd"); setKind("in"); pay = e.acct; renderAddChips();
    $("amt").value = yenStr(e.amt); $("memo").value = e.name; $("date").value = e.date; payHint(); $("amt").focus();
  };
}
$("missLater").addEventListener("click", () => { const k = $("missBar").dataset.k; change(st => st.settings.missSnooze = [...(st.settings.missSnooze || []).slice(-20), k]); renderMiss(); });

/* ---------- カード明細CSVの取り込み ---------- */
// CSV を行と列に分ける（"..." の中のカンマ・改行・"" に対応）
function parseCsv(text){
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map(r => r.map(c => c.trim())).filter(r => r.some(Boolean));
}
const zen2han = v => String(v || "").replace(/[０-９／－．，]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
function csvDate(v){
  const t = zen2han(v).trim();
  let m = t.match(/^(\d{2,4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})/) || t.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return null;
  let y = Number(m[1]); const mo = Number(m[2]), d = Number(m[3]);
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2099 || mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
  return isoOf(y, mo, d);
}
function csvAmt(v){
  const t = zen2han(v).replace(/[¥￥,，円\s]/g, "").replace(/^\((.*)\)$/, "-$1").replace(/^▲/, "-");
  return /^-?\d+$/.test(t) ? Number(t) : null;
}
async function readCsvFile(file){
  const buf = await file.arrayBuffer();
  let text;
  try { text = new TextDecoder("utf-8", {fatal: true}).decode(buf); }
  catch (_) { text = new TextDecoder("shift_jis").decode(buf); }   // 日本のカード会社のCSVは Shift_JIS が多い
  return parseCsv(text.replace(/^﻿/, ""));
}
// どの列が「利用日・内容・金額」かを、見出しと中身から推測する
function guessCols(rows){
  const width = Math.max(...rows.map(r => r.length));
  const cnt = f => [...Array(width)].map((_, i) => rows.filter(r => f(r[i] || "", i)).length);
  const best = (scores, skip = []) => { let b = -1; scores.forEach((n, i) => { if (!skip.includes(i) && n > 0 && (b < 0 || n > scores[b])) b = i; }); return b; };
  const dateCol = best(cnt(v => !!csvDate(v)));
  const data = rows.filter(r => csvDate(r[dateCol] || ""));
  const firstData = rows.indexOf(data[0]);
  const head = firstData > 0 ? rows[firstData - 1] : [];
  const byHead = words => { for (const w of words) { const i = head.findIndex(h => h && h.replace(/\s/g, "").includes(w)); if (i >= 0 && i !== dateCol) return i; } return -1; };
  const dCnt = (f) => [...Array(width)].map((_, i) => data.filter(r => f(r[i] || "")).length);
  let amtCol = byHead(["利用金額", "ご利用金額", "利用額", "金額", "支払総額", "請求額"]);
  if (amtCol < 0) amtCol = best(dCnt(v => csvAmt(v) !== null && csvAmt(v) !== 0), [dateCol]);
  let memoCol = byHead(["利用店名", "ご利用店名", "店名", "利用先", "ご利用先", "加盟店", "内容", "摘要", "明細"]);
  if (memoCol < 0) memoCol = best(dCnt(v => v && csvAmt(v) === null && !csvDate(v)), [dateCol, amtCol]);
  return {width, head, dateCol, amtCol, memoCol};
}
let csv = null;
function csvCatGuess(memo){
  if (!memo) return "";
  const hit = state.cardUses.slice().sort((a, b) => b.date.localeCompare(a.date)).find(c => c.memo === memo && c.cat);
  if (hit) return hit.cat;
  const t = state.tx.slice().sort((a, b) => b.date.localeCompare(a.date)).find(x => x.memo === memo && x.cat !== INCOME && x.cat !== CARD_PAY && x.cat !== MOVE);
  return t ? t.cat : "";
}
function csvItems(){
  const {rows, cols} = csv, out = [];
  csv.skippedMinus = 0; csv.minusRows = [];
  // 登録済みの利用（同じカード・同じ日・同じ金額）。内容も同じなら「登録済み」、内容が違えば「要確認」
  // 日付が前後3日以内で金額が同じものも「要確認」にする（手で記録した日と、明細の利用日がずれることがある）
  const pool = state.cardUses.filter(c => c.card === csv.card).map(c => ({date: c.date, amt: Number(c.amt), memo: c.memo || "", used: false}));
  const norm = v => zen2han(String(v || "")).toLowerCase().replace(/[\s　・.,，．\-－ｰー]/g, "");
  const same = (a, b) => { const x = norm(a), y = norm(b); return !x || !y || x.includes(y) || y.includes(x); };
  rows.forEach(r => {
    const date = csvDate(r[cols.dateCol] || ""), amt = csvAmt(r[cols.amtCol] || "");
    if (!date || amt === null || amt === 0) return;
    if (amt < 0) { csv.skippedMinus++; csv.minusRows.push({date, memo: cols.memoCol >= 0 ? (r[cols.memoCol] || "") : "", amt}); return; }
    const memo = cols.memoCol >= 0 ? (r[cols.memoCol] || "") : "";
    const exact = pool.filter(c => !c.used && c.date === date && c.amt === amt), hit = exact.find(c => same(c.memo, memo));
    let dup = false, maybe = "";
    if (hit) { dup = true; hit.used = true; }
    else if (exact.length) maybe = `同じ日・同じ金額の「${exact[0].memo || "（内容なし）"}」が登録済み`;
    out.push({date, memo, amt, cat: csvCatGuess(memo), dup, maybe});
  });
  // 同じ日のものを全部見たあとで、前後3日の近いものを探す（同じ日のものを先に取られないように）
  out.forEach(x => {
    if (x.dup || x.maybe) return;
    const near = pool.filter(c => !c.used && c.amt === x.amt && c.date !== x.date && Math.abs(daysBetween(c.date, x.date)) <= 3)
      .sort((a, b) => Math.abs(daysBetween(a.date, x.date)) - Math.abs(daysBetween(b.date, x.date)))[0];
    if (near) { near.used = true; x.maybe = `${md(near.date)}に同じ金額の「${near.memo || "（内容なし）"}」が登録済み（${Math.abs(daysBetween(near.date, x.date))}日ずれ）`; x.near = 1; }
  });
  // 同じ金額のカード払いの固定費があれば、ひも付けの候補として表示する（1つの固定費は月に1件だけ）
  const taken = {};
  out.forEach(x => {
    if (x.dup) return;
    const f = fxCandidates(csv.card, x.date, x.amt).find(f => !taken[f.id + monthKey(x.date)]);
    if (f) { x.fx = f; taken[f.id + monthKey(x.date)] = 1; }
  });
  return out;
}
function csvColOptions(sel, val, allowNone){
  sel.innerHTML = "";
  const sample = csv.rows.find(r => csvDate(r[csv.cols.dateCol] || "")) || [];
  if (allowNone) { const o = el("option", "", "なし"); o.value = "-1"; sel.appendChild(o); }
  for (let i = 0; i < csv.cols.width; i++) {
    const name = csv.cols.head[i] || `${i + 1}列目`, ex = sample[i] ? `（例：${sample[i].slice(0, 12)}）` : "";
    const o = el("option", "", name + ex); o.value = String(i); if (i === val) o.selected = true; sel.appendChild(o);
  }
  if (val < 0 && allowNone) sel.value = "-1";
}
function renderCsv(keepChecks){
  const items = csvItems();
  if (!keepChecks) { csv.on = items.map(x => !x.dup && !x.maybe); csv.fxOn = items.map(() => false); }
  csv.items = items;
  chips($("csvCards"), S().cards, () => csv.card, v => { csv.card = v; renderCsv(false); }, () => "card");
  addPayChip($("csvCards"), "only", v => { csv.card = v; renderCsv(false); renderAll(); });
  const box = $("csvPreview"); box.innerHTML = "";
  if (!items.length) box.innerHTML = '<span class="empty">取り込める行が見つかりませんでした。「読み取る列を変える」で利用日と金額の列を選んでください。</span>';
  items.forEach((x, i) => {
    const row = el("label", "line ck" + (csv.on[i] ? "" : " off"));
    const cb = el("input"); cb.type = "checkbox"; cb.checked = csv.on[i];
    cb.addEventListener("change", () => { csv.on[i] = cb.checked; row.classList.toggle("off", !cb.checked); csvCount(); });
    const t = el("span", "t", x.memo || "（内容なし）");
    const c = el("span", "c", " " + (x.dup ? "登録済み" : x.maybe ? `要確認：${x.maybe}。別の利用ならチェックを入れてください` : (x.cat || "カテゴリ未設定")));
    if (x.maybe) c.classList.add("warn");
    t.appendChild(c);
    // 金額が同じカード払いの固定費があるときは、その支払いかどうかを自分で選ぶ（自動ではひも付けない）
    if (x.fx) {
      const q = el("button", "fxAsk", ""); q.type = "button";
      const draw = () => { q.setAttribute("aria-pressed", String(!!csv.fxOn[i])); q.textContent = csv.fxOn[i] ? `✓ 固定費「${x.fx.name}」の支払い` : `固定費「${x.fx.name}」の支払いなら押す`; };
      q.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); csv.fxOn[i] = !csv.fxOn[i]; draw(); });
      draw(); t.appendChild(q);
    }
    row.append(cb, el("span", "d num", md(x.date)), t, el("span", "num", fmtYen(x.amt)));
    box.appendChild(row);
  });
  // 取り込まない行（返品などのマイナス）も、グレーで理由つきで並べる
  csv.minusRows.forEach(x => {
    const row = el("div", "line ck off");
    const t = el("span", "t", x.memo || "（内容なし）"); const c = el("span", "c", " 取り込みません：マイナス（返品・取り消しなど）。必要なら元の利用の金額を直してください"); t.appendChild(c);
    row.append(el("span", ""), el("span", "d num", md(x.date)), t, el("span", "num", "−" + fmtYen(-x.amt)));
    box.appendChild(row);
  });
  const ds = items.map(x => x.date).sort();
  $("csvInfo").textContent = items.length
    ? `${items.length}件を読み取りました（${md(ds[0])}〜${md(ds[ds.length - 1])}、合計 ${fmtYen(sum(items, x => x.amt))}）。` + (csv.skippedMinus ? ` 返品などのマイナス ${csv.skippedMinus}件は取り込みません（必要なら元の利用の金額を直してください）。` : "") + (items.some(x => x.maybe) ? ` 「要確認」が${items.filter(x => x.maybe).length}件あります。` : "")
    : "";
  csvCount();
}
function csvCount(){
  const n = csv.on.filter(Boolean).length;
  $("csvGo").disabled = !n; $("csvGo").textContent = n ? `${n}件を取り込む` : "取り込む行がありません";
}
const closeCsv = sheet($("csvBg"), $("csvClose"), () => { csv = null; });
$("openCsv").addEventListener("click", () => { if (!S().cards.length) { openSetPage("pgCard"); show($("stMsgCard"), false, "先にクレジットカードを追加してください。"); return; } csv = null; $("csvDone").hidden = true; $("csvPick").textContent = "CSVファイルを選ぶ"; $("csvBody").hidden = true; $("csvMsg").hidden = true; openSheet($("csvBg")); });
$("csvPick").addEventListener("click", () => $("csvFile").click());
// 形式がわかるように、見本のCSV（架空のデータ）を落とせるようにする
$("csvSample").addEventListener("click", () => {
  const t = todayIso(), rows = [["利用日", "利用先", "利用金額"], [addDays(t, -6), "コンビニ", "540"], [addDays(t, -4), "ネット通販", "3,280"], [addDays(t, -2), "ネット通販（返品）", "-500"]];
  const blob = new Blob(["\ufeff" + rows.map(r => r.join(",")).join("\r\n")], {type: "text/csv"});
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "kakeibo-csv-sample.csv"; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("csvFile").addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  $("csvMsg").hidden = true;
  try {
    const rows = await readCsvFile(file);
    const cols = guessCols(rows);
    if (cols.dateCol < 0 || cols.amtCol < 0) throw new Error("no columns");
    csv = {rows, cols, card: S().cards[0], on: []};
    csvColOptions($("csvDate"), cols.dateCol); csvColOptions($("csvMemo"), cols.memoCol, true); csvColOptions($("csvAmt"), cols.amtCol);
    $("csvBody").hidden = false; $("csvPick").textContent = "別のファイルを選ぶ";
    renderCsv(false);
  } catch (_) {
    $("csvBody").hidden = true;
    show($("csvMsg"), false, "このファイルからは利用日と金額を読み取れませんでした。カード会社の「利用明細のCSV」を選んでください。");
  }
});
[["csvDate", "dateCol"], ["csvMemo", "memoCol"], ["csvAmt", "amtCol"]].forEach(([id, k]) => $(id).addEventListener("change", e => { if (csv) { csv.cols[k] = Number(e.target.value); renderCsv(false); } }));
$("csvGo").addEventListener("click", () => {
  if (!csv) return;
  const pick = csv.items.map((x, i) => Object.assign({}, x, {fx: csv.fxOn[i] ? x.fx : null})).filter((_, i) => csv.on[i]);
  if (!pick.length) return;
  const card = csv.card, now = Date.now(), recs = pick.map((x, n) => Object.assign({id: newId(), date: x.date, card, amt: x.amt, cat: x.cat || (x.fx ? x.fx.cat : ""), memo: x.memo, at: now + n}, x.fx ? {fx: x.fx.id} : {}));
  change(st => { recs.forEach(r => { if (!st.cardUses.some(c => c.id === r.id)) st.cardUses.push(r); }); });
  const noCat = recs.filter(r => !r.cat).length;
  renderAll(); closeCsv();
  showTab("tFixed");
  show($("csvDone"), true, `${card}の利用を${recs.length}件（${fmtYen(sum(recs, r => r.amt))}）取り込みました。` + (noCat ? ` カテゴリ未設定の${noCat}件は、タップするとカテゴリを選べます。` : ""));
  const ids = new Set(recs.map(r => r.id));
  toast(`${recs.length}件を取り込みました。`, () => {
    change(st => { st.cardUses = st.cardUses.filter(c => !ids.has(c.id)); });
    renderAll(); show($("csvDone"), true, `取り込んだ${recs.length}件を取り消しました。`);
  });
});


/* ---------- 名前の一覧を編集する部品（口座・カテゴリ） ---------- */
// rows: [{orig: 元の名前 or null, name}]。名前を変えると、保存のときに過去の記録も新しい名前に書きかえる
// opts.saving：「貯金用」の切り替えを出す（口座）。opts.usage(元の名前)：使っている記録の数（× を押したときの確認に使う）
function listEditor(box, rows, placeholder, onChange, opts = {}){
  box.innerHTML = "";
  const redraw = () => { listEditor(box, rows, placeholder, onChange, opts); if (onChange) onChange(); };
  rows.forEach((r, i) => {
    const row = el("div", "edRow sortable" + (opts.saving ? " withSave" : ""));
    const up = el("button", "iconbtn", "↑"), down = el("button", "iconbtn", "↓");
    up.type = down.type = "button"; up.disabled = i === 0; down.disabled = i === rows.length - 1;
    up.setAttribute("aria-label", `${r.name || placeholder}を上へ`); down.setAttribute("aria-label", `${r.name || placeholder}を下へ`);
    up.addEventListener("click", () => { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; redraw(); box.querySelectorAll(".edRow")[i - 1].querySelector("button[aria-label$='を上へ']").focus(); });
    down.addEventListener("click", () => { [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; redraw(); box.querySelectorAll(".edRow")[i + 1].querySelector("button[aria-label$='を下へ']").focus(); });
    const inp = el("input"); inp.value = r.name; inp.placeholder = placeholder; inp.autocomplete = "off";
    inp.setAttribute("aria-label", `${placeholder}${i + 1}`);
    inp.addEventListener("input", () => { r.name = inp.value; if (onChange) onChange(); });
    const del = el("button", "iconbtn", "×"); del.type = "button"; del.setAttribute("aria-label", `${r.name || placeholder}を消す`);
    const remove = () => { rows.splice(i, 1); redraw(); };
    del.addEventListener("click", () => {
      const n = r.orig && opts.usage ? opts.usage(r.orig) : 0;
      if (!n) return remove();
      if (row.nextElementSibling && row.nextElementSibling.classList.contains("delAsk")) return;
      const ask = el("div", "delAsk");
      ask.append(el("p", "", `「${r.orig}」は ${n}件 の記録・設定で使われています。一覧から消しても、これまでの記録はそのまま残ります（その名前のまま表示されます）。` + (opts.detail ? opts.detail(r.orig, rows.filter(x => x !== r).map(x => x.name.trim()).filter(Boolean)) : "")));
      const no = el("button", "btn ghost small", "やめる"), yes = el("button", "btn danger solid small", "一覧から消す");
      no.type = yes.type = "button";
      no.addEventListener("click", () => ask.remove()); yes.addEventListener("click", remove);
      const bt = el("div", "btns"); bt.append(no, yes); ask.appendChild(bt);
      row.after(ask); yes.focus();
    });
    row.append(del, inp);
    if (opts.saving) {
      const sv = el("button", "saveTog", "貯金用"); sv.type = "button"; sv.setAttribute("aria-pressed", String(!!r.saving));
      sv.title = "貯金用の口座は「使えるお金」に含めません";
      sv.addEventListener("click", () => { r.saving = !r.saving; sv.setAttribute("aria-pressed", String(r.saving)); if (onChange) onChange(); });
      row.append(sv);
    }
    row.append(up, down); box.appendChild(row);
  });
}
// 名前ごとに、使っている記録・設定の数を数える
function usageOf(kind, name){
  if (kind === "acc") return state.tx.filter(t => t.pay === name || t.to === name).length + state.fixed.filter(f => f.method === name).length
    + state.incomes.filter(x => x.account === name).length + state.plans.filter(x => x.account === name).length + state.temps.filter(x => x.pay === name).length
    + Object.values(S().cardInfo).filter(c => c.account === name).length + state.balances.filter(b => Number(b.vals[name])).length;
  if (kind === "cat") return state.tx.filter(t => t.cat === name).length + state.fixed.filter(f => f.cat === name).length
    + state.cardUses.filter(c => c.cat === name || (c.splits || []).some(x => x.cat === name)).length;
  return state.cardUses.filter(c => c.card === name).length + state.fixed.filter(f => f.card === name).length + state.tx.filter(t => t.card === name).length + state.temps.filter(x => x.pay === name).length;
}
const accRowsFromState = () => S().accounts.map(a => ({orig: a, name: a, saving: isSaving(a)}));
// カード：名前・締め日・支払月・引き落とし日・引き落とし口座
function cardEditor(box, rows, accounts){
  box.innerHTML = "";
  if (!rows.length) box.appendChild(el("span", "empty", "カードはありません。"));
  rows.forEach((r, i) => {
    const wrap = el("div", "cardRow");
    const head = el("div", "edRow");
    const name = el("input"); name.value = r.name; name.placeholder = "カードの名前（例：〇〇カード）"; name.autocomplete = "off";
    name.setAttribute("aria-label", `カード${i + 1}の名前`);
    name.addEventListener("input", () => r.name = name.value);
    const del = el("button", "iconbtn", "×"); del.type = "button"; del.setAttribute("aria-label", `カード${i + 1}を消す`);
    del.addEventListener("click", () => {
      const n = r.orig ? usageOf("card", r.orig) : 0;
      if (!n) { rows.splice(i, 1); cardEditor(box, rows, accounts); return; }
      if (wrap.querySelector(".delAsk")) return;
      const ask = el("div", "delAsk");
      ask.append(el("p", "", `「${r.orig}」は ${n}件 の利用・固定費・請求で使われています。一覧から消しても、これまでの記録はそのまま残ります。`));
      const no = el("button", "btn ghost small", "やめる"), yes = el("button", "btn danger solid small", "一覧から消す");
      no.type = yes.type = "button";
      no.addEventListener("click", () => ask.remove()); yes.addEventListener("click", () => { rows.splice(i, 1); cardEditor(box, rows, accounts); });
      const bt = el("div", "btns"); bt.append(no, yes); ask.appendChild(bt);
      head.after(ask); yes.focus();
    });
    head.append(del, name);
    const grid = el("div", "row2");
    const mkSel = (label, opts, val, set) => {
      const lab = el("label", "", label), s = el("select");
      opts.forEach(([v, t]) => { const o = el("option", "", t); o.value = String(v); if (String(v) === String(val)) o.selected = true; s.appendChild(o); });
      s.addEventListener("change", () => set(s.value)); lab.appendChild(s); return lab;
    };
    grid.append(
      mkSel("締め日", CLOSE_OPTS, r.close, v => r.close = Number(v)),
      mkSel("引き落とし", [[1, "翌月"], [2, "翌々月"]], r.lag, v => r.lag = Number(v)),
      mkSel("引き落とし日", [...Array(31)].map((_, d) => [d + 1, `${d + 1}日`]), r.pay, v => r.pay = Number(v)),
      mkSel("引き落とし口座", accounts().map(a => [a, a]), (accounts().includes(r.account) ? r.account : (r.account = payFallback(accounts()))), v => r.account = v),
      mkSel("引き落とし日が休日のとき", [["next", "次の平日"], ["prev", "前の平日"]], r.rule || "next", v => r.rule = v));
    wrap.append(head, grid); box.appendChild(wrap);
  });
}
const newCardRow = accts => ({orig: null, name: "", close: 0, lag: 1, pay: 27, rule: "next", account: accts[0] || ""});
const cardRowsFromState = () => S().cards.map(c => Object.assign({orig: c, name: c}, cardInfo(c)));
const clean = rows => rows.map(r => Object.assign({}, r, {name: String(r.name || "").trim()})).filter(r => r.name);
function dupName(rows){ const seen = new Set(); for (const r of rows) { if (seen.has(r.name)) return r.name; seen.add(r.name); } return ""; }

// 名前の変更を、これまでの記録・残高・固定費にも反映する
function applyRenames(st, accMap, cardMap, catMap){
  const ra = n => accMap[n] || n, rc = n => cardMap[n] || n, rt = n => catMap[n] || n;
  st.tx.forEach(t => { t.pay = ra(t.pay); if (t.to) t.to = ra(t.to); if (t.card) t.card = rc(t.card); t.cat = rt(t.cat); });
  st.incomes.forEach(x => x.account = ra(x.account)); st.plans.forEach(x => x.account = ra(x.account));
  (st.temps || []).forEach(x => x.pay = rc(ra(x.pay)));
  st.cardUses.forEach(c => { c.card = rc(c.card); if (c.cat) c.cat = rt(c.cat); (c.splits || []).forEach(x => x.cat = rt(x.cat)); });
  st.fixed.forEach(f => { if (f.method !== CARD_METHOD) f.method = ra(f.method); if (f.card) f.card = rc(f.card); f.cat = rt(f.cat); });
  st.balances.forEach(b => { const v = {}; Object.keys(b.vals).forEach(k => v[ra(k)] = (v[ra(k)] || 0) + Number(b.vals[k] || 0)); b.vals = v; });
  st.settings.lastPay = rc(ra(st.settings.lastPay || ""));
  st.settings.lastPayIn = ra(st.settings.lastPayIn || ""); st.settings.lastPayMove = ra(st.settings.lastPayMove || "");
}
function saveLists(accRows, cardRows, catRows){
  const acc = clean(accRows), cards = clean(cardRows), cats = catRows ? clean(catRows) : null;
  if (!acc.length) return "口座・お財布を1つ以上入れてください。";
  if (cats && !cats.length) return "カテゴリを1つ以上入れてください。";
  const d = dupName(acc) || dupName(cards) || (cats && dupName(cats));
  if (d) return `「${d}」が2つあります。名前を変えてください。`;
  const accNames = acc.map(r => r.name), cardNames = cards.map(r => r.name);
  const both = accNames.find(n => cardNames.includes(n)); if (both) return `「${both}」が口座とカードの両方にあります。名前を変えてください。`;
  const bad = [...(cats || []).map(r => r.name)].find(n => n === INCOME || n === CARD_PAY || n === MOVE); if (bad) return `「${bad}」はカテゴリの名前に使えません。`;
  const map = rows => { const m = {}; rows.forEach(r => { if (r.orig && r.orig !== r.name) m[r.orig] = r.name; }); return m; };
  const accMap = map(acc), cardMap = map(cards), catMap = cats ? map(cats) : {};
  const ok = change(st => {
    applyRenames(st, accMap, cardMap, catMap);
    st.settings.accounts = accNames;
    st.settings.savings = acc.filter(r => r.saving).map(r => r.name);
    st.settings.cards = cardNames;
    st.settings.cardInfo = {};
    cards.forEach(r => st.settings.cardInfo[r.name] = {close: r.close, lag: r.lag, pay: r.pay, rule: r.rule === "prev" ? "prev" : "next", account: accMap[r.account] || r.account});
    if (cats) {
      st.settings.cats = cats.map(r => r.name);
      // 予算も名前の変更についていき、消したカテゴリの予算はなくす
      const nb = {};
      Object.keys(st.settings.budgets || {}).forEach(c => { const to = catMap[c] || c; if (st.settings.cats.includes(to)) nb[to] = st.settings.budgets[c]; });
      st.settings.budgets = nb;
    }
  });
  return ok === false ? "端末に保存できませんでした。入力はそのまま残してあります。" : "";
}

/* ---------- 設定 ---------- */
let stAcc = [], stCards = [], stCats = [];
// 設定のデータを画面に入れる（設定のトップ・専用ページのどちらから開いても使う）
function prepSettings(){
  stAcc = accRowsFromState();
  stCards = cardRowsFromState();
  stCats = S().cats.map(c => ({orig: c, name: c}));
  drawAcc(); cardEditor($("stCards"), stCards, stAccts);
  drawCats();
  $("stMsg").hidden = true; $("dataMsg").hidden = true; $("impAsk").hidden = true; $("impPwBox").hidden = true; $("impUndo").hidden = true; impData = null;
  $("stCheck").hidden = SAMPLE_MODE; $("sampleDataNote").hidden = !SAMPLE_MODE;
  const bk = bkGet();
  $("stRestore").hidden = !bk; document.querySelectorAll("#setBg .delAsk:not(#impAsk):not(#impPwBox)").forEach(x => x.remove());
  if (bk) $("stRestore").textContent = `${bk.why === "broken" ? "読めなかった" : bk.why === "restore" ? "戻す前の" : bk.why === "import" ? "読み込む前の" : "アプリ更新前の"}データに戻す（${md(new Date(bk.at).toISOString().slice(0, 10))}に保管）`;
  $("exportHint").textContent = "データはこのブラウザの中だけにあります。機種変更やブラウザの履歴削除で消えることがあるので、ときどき書き出して保存してください。" +
    (S().lastExport ? `（最後に書き出した日：${md(new Date(S().lastExport).toISOString().slice(0, 10))}）` : "（まだ書き出していません）");
  if (SAMPLE_MODE) ["stImport","stExport","stWipe","stRestore","stSetup","stSample","stSampleHint"].forEach(id => $(id).hidden = true);
  renderSetLists(); renderWeekStart(); renderPersist(); renderLock(); drawBudgetEd(); renderSetMenu();
  setSnap = listSnap(); document.querySelectorAll(".unsavedAsk").forEach(x => x.remove());
}
function openSettings(){ prepSettings(); openPage($("setBg")); }
// 設定のトップの一覧：項目ごとに、いまの中身を短く出す
function renderSetMenu(){
  const st = S(), nb = st.cats.filter(c => budgetOf(c)).length;
  $("siAcc").textContent = st.accounts.join("・") + (st.savings.length ? `（貯金用 ${st.savings.length}）` : "");
  $("siCard").textContent = st.cards.length ? st.cards.join("・") : "まだありません";
  $("siCat").textContent = `${st.cats.length}個`;
  $("siBudget").textContent = nb ? `${nb}カテゴリに予算` : "まだ決めていません";
  $("siInc").textContent = state.incomes.length || state.plans.length ? `毎月 ${state.incomes.length}件・1回だけ ${state.plans.filter(x => x.date >= todayIso()).length}件` + (st.save ? `・先に分けておく貯金 ${fmtYen(st.save)}` : "") : "まだありません";
  const fxOn = state.fixed.filter(f => fixedActive(f, monthKey(todayIso()))).length;
  $("siFx").textContent = state.fixed.length ? (fxOn === state.fixed.length ? `${state.fixed.length}件` : `登録${state.fixed.length}件（今月は${fxOn}件）`) : "まだありません";
  $("siLock").textContent = LK.on ? "オン" : "オフ";
  $("siView").textContent = weekStart() === 1 ? "月曜はじまり" : "日曜はじまり";
  $("siData").textContent = "書き出し・読み込み・別の端末へ移す" + (st.lastExport ? `（最後に書き出した日 ${md(new Date(st.lastExport).toISOString().slice(0, 10))}）` : "");
}
// 設定の専用ページ：設定のトップからも、ほかの画面からも開ける。「戻る」で開く前の画面に戻る
const SET_PAGES = ["pgAcc", "pgCard", "pgCat", "pgBudget", "pgInc", "pgFx", "pgLock", "pgData", "pgView"];
const SAVE_OF = {pgAcc: ["stSaveAcc", "stMsgAcc"], pgCard: ["stSaveCard", "stMsgCard"], pgCat: ["stSave", "stMsg"]};
function openSetPage(id){
  if ($(id).hidden || !$(id).classList.contains("pageOn")) prepSettings();
  Object.values(SAVE_OF).forEach(([, m]) => $(m).hidden = true);
  openPage($(id));
  // カレンダーの表示：開くたびに今月・今日を出す
  if (id === "pgView") { const o = PCALS[1]; o.m = monthKey(todayIso()); o.d = todayIso(); drawPlanCal(o); }
}
const SET_CLOSE = {};
SET_PAGES.forEach(id => {
  SET_CLOSE[id] = sheet($(id), $(id).querySelector(".setBack"), () => { closePage($(id)); if (!$("setBg").hidden) renderSetMenu(); }, SAVE_OF[id] ? () => unsavedGuard(id) : null);
});
function closeSetPages(){ SET_PAGES.forEach(id => { if (!$(id).hidden) SET_CLOSE[id](true); }); }
// 設定のトップの一覧と、ほかの画面の「◯◯を変える ›」から専用ページへ
document.querySelectorAll("[data-page]").forEach(b => b.addEventListener("click", () => { if (!$("choiceBg").hidden) closeChoice(true); openSetPage(b.dataset.page); }));
// 口座・カード・カテゴリの一覧を変えて保存せずに閉じようとしたら、捨ててよいか聞く
const listSnap = () => JSON.stringify([clean(stAcc), stAcc.map(r => !!r.saving), cardRowsKey(stCards), clean(stCats)]);
const cardRowsKey = rows => rows.map(r => [String(r.name || "").trim(), r.close, r.lag, r.pay, r.rule, r.account]);
let setSnap = "";
const closeSettings = sheet($("setBg"), $("setClose"), () => closePage($("setBg")));
// 口座・カード・カテゴリの専用ページで、変えて保存せずに戻ろうとしたら、捨ててよいか聞く
function unsavedGuard(id){
  if (!setSnap || listSnap() === setSnap) return true;
  const btn = $(SAVE_OF[id][0]);
  if (btn.parentElement.querySelector(".unsavedAsk")) return false;
  const ask = el("div", "delAsk unsavedAsk"); ask.id = "unsavedAsk";
  ask.append(el("p", "", "変更をまだ保存していません。"));
  const no = el("button", "btn ghost small", "保存しないで戻る"), yes = el("button", "btn primary small", "保存して戻る");
  no.type = yes.type = "button";
  no.addEventListener("click", () => { ask.remove(); prepSettings(); SET_CLOSE[id](true); });
  yes.addEventListener("click", () => { ask.remove(); btn.click(); if ($(SAVE_OF[id][1]).classList.contains("ok")) SET_CLOSE[id](true); });
  const bt = el("div", "btns"); bt.append(no, yes); ask.appendChild(bt);
  btn.after(ask); yes.focus();
  return false;
}
$("openSet").addEventListener("click", openSettings);
const stAccts = () => clean(stAcc).map(r => r.name);
const drawAcc = () => listEditor($("stAcc"), stAcc, "口座・お財布", () => cardEditor($("stCards"), stCards, stAccts), {saving: true, usage: n => usageOf("acc", n), detail: accDelDetail});
// 引き落とし口座が消えたときの代わり：貯金用でない最初の口座
function payFallback(names){
  const rows = stAcc;
  const saving = n => rows.some(x => String(x.name || "").trim() === n && x.saving) || isSaving(n);
  return names.find(n => !saving(n)) || names[0] || "";
}
// 口座を消すと何が変わるかを、具体的に説明する
function accDelDetail(name, rest){
  const out = [], v = Math.round(estimate(todayIso(), Date.now()).vals[name] || 0);
  if (v) out.push(`今の残高 ${freeYen(v)} は「今の残高」の合計と「使えるお金」から外れます（先にほかの口座へ移す記録をしておくと、お金は消えません）。`);
  const cards = S().cards.filter(c => (S().cardInfo[c] || {}).account === name);
  if (cards.length) out.push(`カード「${cards.join("・")}」の引き落とし口座は「${payFallback(rest) || "—"}」に変わります（設定のカードの所で変えられます）。`);
  const inc = state.incomes.filter(x => x.account === name).length, fx = state.fixed.filter(f => f.method === name).length;
  if (inc || fx) out.push(`${[inc ? `毎月の収入 ${inc}件` : "", fx ? `固定費 ${fx}件` : ""].filter(Boolean).join("・")}がこの口座のままになるので、設定で入金先・支払い元を変えてください。`);
  return out.length ? "\n" + out.join("\n") : "";
}
const drawCats = () => listEditor($("stCats"), stCats, "カテゴリ", null, {usage: n => usageOf("cat", n)});
$("stAccAdd").addEventListener("click", () => { stAcc.push({orig: null, name: "", saving: false}); drawAcc(); [...$("stAcc").querySelectorAll("input")].pop().focus(); });
$("stCardAdd").addEventListener("click", () => { stCards.push(newCardRow(stAccts())); cardEditor($("stCards"), stCards, stAccts); [...$("stCards").querySelectorAll(".cardRow input")].pop().focus(); });
$("stCatAdd").addEventListener("click", () => { stCats.push({orig: null, name: ""}); drawCats(); [...$("stCats").querySelectorAll("input")].pop().focus(); });
function renderWeekStart(){ $("wsSun").setAttribute("aria-pressed", String(weekStart() === 0)); $("wsMon").setAttribute("aria-pressed", String(weekStart() === 1)); }
$("wsSun").addEventListener("click", () => { change(st => st.settings.weekStart = 0); renderWeekStart(); renderAll(); });
$("wsMon").addEventListener("click", () => { change(st => st.settings.weekStart = 1); renderWeekStart(); renderAll(); });
// 月の予算：カテゴリごとに金額を入れる。欄から出たとき・Enter ですぐ保存する（空なら予算なし）
function drawBudgetEd(){
  const box = $("stBudget"); box.innerHTML = ""; $("budgetMsg").hidden = true;
  S().cats.forEach(c => {
    const lab = el("label", "bEdRow"); lab.dataset.cat = c;
    const nm = el("span", "dotName"), dot = el("i", "dot"); dot.style.background = catColor(c); nm.append(dot, el("span", "", c));
    const wrap = el("span", "bEdIn"), inp = el("input", "num");
    inp.inputMode = "numeric"; inp.autocomplete = "off"; inp.enterKeyHint = "done"; inp.placeholder = "予算なし";
    inp.setAttribute("aria-label", `${c}の月の予算（円）`);
    inp.value = budgetOf(c) ? budgetOf(c).toLocaleString("ja-JP") : "";
    moneyInput(inp);
    const commit = () => {
      const n = Number(digits(inp.value)) || 0;
      if (n === budgetOf(c)) return;
      if (!change(st => { st.settings.budgets = Object.assign({}, st.settings.budgets); if (n > 0) st.settings.budgets[c] = n; else delete st.settings.budgets[c]; })) { show($("budgetMsg"), false, "端末に保存できませんでした。"); return; }
      inp.value = n ? n.toLocaleString("ja-JP") : "";
      renderHome(); renderLook();
      show($("budgetMsg"), true, n ? `${c}の予算を月${fmtYen(n)}にしました。` : `${c}の予算をなくしました。`);
    };
    inp.addEventListener("change", commit);
    inp.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); commit(); inp.blur(); } });
    wrap.append(el("span", "yen", "¥"), inp);
    lab.append(nm, wrap); box.appendChild(lab);
  });
}
// 「今月の使い道」からカテゴリを押したとき：設定の予算の欄を開いて、そのカテゴリの欄に入れられるようにする
function openBudget(cat){
  openSetPage("pgBudget");
  setTimeout(() => {
    const row = cat && $("stBudget").querySelector(`label[data-cat="${CSS.escape(cat)}"]`);
    if (row) { row.classList.add("flash"); setTimeout(() => row.querySelector("input").focus({preventScroll: true}), 450); }
  }, 80);
}
$("budgetGo").addEventListener("click", () => { lookMonth = monthKey(todayIso()); showChk("look"); renderLook(); setTimeout(() => $("lCatH").scrollIntoView({block: "start"}), 0); });
Object.values(SAVE_OF).forEach(([b, m]) => $(b).addEventListener("click", () => {
  document.querySelectorAll(".unsavedAsk").forEach(x => x.remove());
  const err = saveLists(stAcc, stCards, stCats);
  if (err) { show($(m), false, err); return; }
  renderAll(); prepSettings();
  show($(m), true, "保存しました。");
}));

/* ---------- 書き出し・読み込み ---------- */
// 書き出しは、毎回「暗号化する／しない」を選んでもらう（ロックがオンなら「暗号化する」を最初から選ぶ）
let expDone = null, expEnc = false;
function openExport(done){
  expDone = done || null; expEnc = LK.on;
  $("expPw").value = ""; $("expPw2").value = ""; $("expMsg").hidden = true; $("expGo").disabled = false;
  renderExpMode(); $("expBg").hidden = false; document.body.classList.add("locked");
}
function renderExpMode(){
  $("expEnc").setAttribute("aria-pressed", String(expEnc)); $("expPlain").setAttribute("aria-pressed", String(!expEnc));
  $("expPwBox").hidden = !expEnc; $("expPlainHint").hidden = expEnc;
}
const closeExport = sheet($("expBg"), $("expClose"));
$("expEnc").addEventListener("click", () => { expEnc = true; renderExpMode(); $("expPw").focus(); });
$("expPlain").addEventListener("click", () => { expEnc = false; renderExpMode(); });
$("expGo").addEventListener("click", async () => {
  let pw = null;
  if (expEnc) {
    pw = $("expPw").value;
    if (pw.length < 4) { show($("expMsg"), false, "パスワードは4文字以上にしてください。"); return; }
    if (pw !== $("expPw2").value) { show($("expMsg"), false, "2つのパスワードが同じではありません。"); return; }
  }
  $("expGo").disabled = true;
  try {
    const okd = await exportData(pw);
    if (okd) { closeExport(true); if (expDone) expDone(pw != null); }
  } catch (_) { show($("expMsg"), false, "書き出せませんでした。もう一度お試しください。"); }
  finally { $("expGo").disabled = false; }
});
// 暗号化した書き出しファイル：パスワードから鍵を作り、家計簿のデータ全体を AES-GCM で暗号化する
async function encryptFile(text, pw){
  const salt = rnd(16), key = await pbkdf(pw, salt, LK_ITER, ["encrypt", "decrypt"]);
  return JSON.stringify(Object.assign({app: "My家計簿", kakeibo: "encrypted", v: 1, kdf: "PBKDF2-SHA256", iter: LK_ITER, salt: b64(salt)}, await aesEnc(key, text)));
}
async function decryptFile(o, pw){ return JSON.parse(await aesDec(await pbkdf(pw, unb64(o.salt), o.iter, ["encrypt", "decrypt"]), o)); }
async function exportData(pw){
  const name = `kakeibo-${todayIso()}.json`, plain = JSON.stringify(state, null, 2);
  const text = pw != null ? await encryptFile(plain, pw) : plain;
  const file = new File([text], name, {type: "application/json"});
  let done = false;
  // スマホでは共有シートから「ファイルに保存」やドライブに送れる
  if (navigator.canShare && navigator.share && /iPhone|iPad|Android/i.test(navigator.userAgent) && navigator.canShare({files: [file]})) {
    try { await navigator.share({files: [file], title: "家計簿のデータ"}); done = true; }
    catch (e) { if (e && e.name === "AbortError") return false; }
  }
  if (!done) {
    const a = el("a"); a.href = URL.createObjectURL(file); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  change(st => { st.settings.lastExport = Date.now(); st.settings.backupSnooze = 0; });
  renderBackup();
  return true;
}
// 結果はボタンのすぐ下に出す（画面の一番上に戻さない）
function dataMsg(ok, text){ const b = $("dataMsg"); show(b, ok, text); b.scrollIntoView({block: "nearest", behavior: "smooth"}); }
function dataSummary(d){
  const tx = (d.tx || []).filter(t => t && t.date), dates = tx.map(t => t.date).sort();
  const range = dates.length ? `${dates[0].replace(/-/g, "/")}〜${dates[dates.length - 1].replace(/-/g, "/")}` : "記録なし";
  const accts = (d.settings && Array.isArray(d.settings.accounts)) ? d.settings.accounts.length : 0;
  return `記録 ${tx.length}件（${range}）・口座 ${accts}個・固定費 ${(d.fixed || []).length}件`;
}
let impData = null;
const isDataOk = data => !!(data && data.settings && Array.isArray(data.tx));
async function readDataFile(file){
  const data = JSON.parse(await file.text());
  if (data && data.kakeibo === "encrypted" && data.salt && data.iv && data.data) return {encrypted: data};
  if (!isDataOk(data)) throw new Error("形式が違います");
  return data;
}
$("stExport").addEventListener("click", () => openExport(enc => {
  $("exportHint").textContent = "データはこのブラウザの中だけにあります。機種変更やブラウザの履歴削除で消えることがあるので、ときどき書き出して保存してください。（最後に書き出した日：今日）";
  dataMsg(true, `書き出しました（ファイル名：kakeibo-${todayIso()}.json${enc ? "・暗号化" : ""}）。${enc ? "読み込むときは、いま決めたパスワードが必要です。" : ""}なくさないように、ファイルアプリやクラウドに保存しておいてください。`);
}));
let fileMode = "import";
$("stImport").addEventListener("click", () => { fileMode = "import"; $("impAsk").hidden = true; $("impPwBox").hidden = true; $("stFile").click(); });
$("stCheck").addEventListener("click", () => { fileMode = "check"; $("impAsk").hidden = true; $("impPwBox").hidden = true; $("stFile").click(); });
$("stFile").addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  let data;
  try { data = await readDataFile(file); }
  catch (_) { dataMsg(false, "このファイルは読めませんでした。このアプリの「書き出す」で作ったファイル（kakeibo-日付.json）を選んでください。"); return; }
  if (data.encrypted) { askFilePw(data.encrypted); return; }
  gotFile(data);
});
// 暗号化したファイル：パスワードを聞いてから、いつもの確認に進む
let impEnc = null;
function askFilePw(o){
  impEnc = o; $("dataMsg").hidden = true; $("impAsk").hidden = true;
  $("impPw").value = ""; $("impPwMsg").hidden = true; $("impPwBox").hidden = false; $("impPw").focus();
  $("impPwBox").scrollIntoView({block: "nearest", behavior: "smooth"});
}
$("impPwNo").addEventListener("click", () => { impEnc = null; $("impPwBox").hidden = true; });
$("impPwBox").addEventListener("submit", async e => {
  e.preventDefault();
  if (!impEnc) return;
  $("impPwGo").disabled = true;
  let data = null;
  try { data = await decryptFile(impEnc, $("impPw").value); } catch (_) {}
  $("impPwGo").disabled = false;
  if (!isDataOk(data)) { show($("impPwMsg"), false, "パスワードが違うか、ファイルが壊れています。書き出したときに決めたパスワードを入れてください。"); return; }
  impEnc = null; $("impPwBox").hidden = true; gotFile(data);
});
function gotFile(data){
  if (fileMode === "check") { dataMsg(true, `ファイルの中身：${dataSummary(data)}。このファイルから元に戻せます（読み込みはしていません）。`); return; }
  impData = data; $("dataMsg").hidden = true;
  $("impText").textContent = `今のデータ：${dataSummary(state)}\n読み込むファイル：${dataSummary(data)}\n\n今のデータはこのファイルの内容に置き換わります。置き換える前のデータは保管するので、あとから「読み込む前のデータに戻す」で戻せます。`;
  $("impAsk").hidden = false; $("impAsk").scrollIntoView({block: "nearest", behavior: "smooth"});
}
$("impNo").addEventListener("click", () => { impData = null; $("impAsk").hidden = true; });
$("impYes").addEventListener("click", () => {
  if (!impData) return;
  const before = JSON.stringify(state);
  try { bkSet({at: Date.now(), why: "import", raw: before}); }
  catch (_) { $("impAsk").hidden = true; dataMsg(false, "端末の空きが足りず、今のデータを保管できなかったので読み込みをやめました。"); return; }
  const data = impData; impData = null; $("impAsk").hidden = true;
  if (!change(st => replaceState(st, data))) { dataMsg(false, "端末に保存できなかったので、読み込みをやめました（今のデータはそのままです）。"); return; }
  setWelcome(false); renderAll(); prepSettings();
  dataMsg(true, `読み込みました：${dataSummary(state)}。`); $("impUndo").hidden = false;
});
$("impUndo").addEventListener("click", () => { $("impUndo").hidden = true; restoreBackup(); });
// 押しただけでは何も起きない：内容を説明して「はい」を押したときだけ実行する
function askFirst(btn, text, yesLabel, onYes, danger){
  const next = btn.nextElementSibling;
  if (next && next.classList.contains("delAsk")) { next.remove(); return; }
  const ask = el("div", "delAsk" + (danger ? "" : " soft"));
  ask.append(el("p", "", text));
  const no = el("button", "btn ghost small", "やめる"), yes = el("button", "btn small " + (danger ? "danger solid" : "primary"), yesLabel);
  no.type = yes.type = "button";
  no.addEventListener("click", () => ask.remove()); yes.addEventListener("click", () => { ask.remove(); onYes(); });
  const bt = el("div", "btns"); bt.append(no, yes); ask.appendChild(bt);
  btn.after(ask); ask.scrollIntoView({block: "nearest", behavior: "smooth"});
}
function restoreBackup(){
  try {
    const b = bkGet(), data = JSON.parse(b.raw);
    const now = JSON.stringify(state);
    change(st => replaceState(st, data));
    // 戻す前のデータも残しておく（もう一度押せば戻せる）
    bkSet({at: Date.now(), why: "restore", raw: now});
    renderAll(); prepSettings(); toast("保管していたデータに戻しました。戻す前のデータも保管してあります。");
  } catch (_) { toast("戻せませんでした。"); }
}
$("stSample").addEventListener("click", openSamplePage);
$("setupResume").addEventListener("click", () => { showTab("tAdd"); openSetup(); });
$("stRestore").addEventListener("click", () => askFirst($("stRestore"),
  "今のデータが、保管してあるデータに置き換わります。保管したあとに入れた記録は見えなくなります（今のデータも保管するので、もう一度押せば戻せます）。",
  "保管したデータに戻す", restoreBackup, true));
$("stSetup").addEventListener("click", () => askFirst($("stSetup"),
  "口座・今の残高・毎月の収入・カードを、順番に入れ直す画面を開きます。これまでの記録は消えません（残高を入れると、今日の残高として記録します）。",
  "はじめの設定を開く", () => { closeSettings(true); openSetup(); }));
const renderSetLists = () => renderIncomes($("stIncomes"));
$("stAddInc").addEventListener("click", () => openInc(null, "monthly"));
$("stAddPlan").addEventListener("click", () => openInc(null, "once"));
// すべてのデータを消す：全画面で確認し、「消す」と入力するまで消せない
$("stWipe").addEventListener("click", () => {
  $("wipeInput").value = ""; $("wipeYes").disabled = true; $("wipeBg").hidden = false; $("wipeExport").focus();
});
$("wipeInput").addEventListener("input", () => { $("wipeYes").disabled = $("wipeInput").value.trim() !== "消す"; });
$("wipeExport").addEventListener("click", () => openExport(() => { $("wipeExport").textContent = "書き出しました（もう一度書き出す）"; }));
$("wipeNo").addEventListener("click", () => { $("wipeBg").hidden = true; $("wipeExport").textContent = "先に書き出す"; });
$("wipeYes").addEventListener("click", () => {
  if ($("wipeInput").value.trim() !== "消す") return;
  // 最初から使い直す操作なので、ロック（パスコード・復旧コード・Face ID）と保管データもまとめて消す
  try { [KEY, BACKUP_KEY, LK_FAIL].forEach(k => localStorage.removeItem(k)); } catch (_) {}
  Object.assign(LK, {on: false, key: null, info: null, saved: null, bk: null, dirty: false, bkDirty: false});
  hideToast(); change(st => replaceState(st, emptyState())); $("wipeBg").hidden = true; renderAll(); closeSettings(true); showTab("tAdd"); openSetup();
});

/* 書き出しのおすすめ：データを入れはじめて14日、または前回の書き出しから30日たったら知らせる */
const DAY = 86400000;
// iPhone・iPad の Safari で、ホーム画面に追加せずに開いているか（7日ほど開かないとデータが消されることがある）
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const iosRisk = () => isIOS() && !standalone();
function renderA2hs(){
  $("a2hsBar").hidden = SAMPLE_MODE || state.sample || !hasData() || !iosRisk() || (S().a2hsSnooze || 0) > Date.now();
}
$("a2hsLater").addEventListener("click", () => { change(st => st.settings.a2hsSnooze = Date.now() + 7 * DAY); renderA2hs(); renderBackup(); });
$("a2hsHow").addEventListener("click", () => { openSettings(); $("secAppBox").open = true; setTimeout(() => $("secApp").scrollIntoView({block: "start"}), 80); });
function renderBackup(){
  renderA2hs();
  const st = S(), now = Date.now();
  if (saveFailed) return;   // 保存できなかったお知らせを、書き出しのお知らせで消さない
  if (state.sample || !hasData() || st.backupSnooze > now) { $("backupBar").hidden = true; return; }
  const since = st.lastExport || st.createdAt || now;
  const days = Math.floor((now - since) / DAY);
  // iPhone の Safari（ホーム画面に追加していない）は、データを消されることがあるので7日ごとに知らせる
  const risk = iosRisk(), need = st.lastExport ? days >= (risk ? 7 : 30) : days >= (risk ? 7 : 14);
  // ホーム画面に追加のお知らせが出ているときは、1つずつ出す
  $("backupBar").hidden = !need || !$("a2hsBar").hidden;
  if (need) $("backupText").textContent = (st.lastExport
    ? `最後の書き出しから${days}日たちました。データはこの端末の中だけにあるので、書き出して保存しておくと安心です。`
    : "データはこの端末の中だけにあります。機種変更などで消えないように、一度書き出して保存しておきましょう。") + (risk ? "（iPhone のブラウザでは、しばらく開かないとデータが消えることがあります）" : "");
}
$("backupNow").addEventListener("click", () => openExport());
$("backupLater").addEventListener("click", () => { change(st => st.settings.backupSnooze = Date.now() + 7 * DAY); renderBackup(); });

/* ---------- はじめの設定 ---------- */
let su = null;
// はじめの設定（12/18 4つのレビュー）：残高 → 収入 → 毎月の引き落とし → カード の4つ。
// 口座の並べ替え・削除・貯金用の指定は設定のページだけに置く。終わったらすぐ「使えるお金」を見せる。
const SU_STEPS = [
  ["今の残高", "4つの手順で、2〜3分で終わります。どれもあとから設定で直せます。\nまず、それぞれ今いくら入っているかを入れてください。わからない所は空欄（0円）でかまいません。"],
  ["毎月の収入", "給料など、毎月入るお金です。次の収入日までに使えるお金を計算します。金額はだいたいでかまいません。"],
  ["毎月の引き落とし", "家賃やスマホ代など、毎月決まって出ていくお金です。ボタンを押して金額と日にちを入れてください。なければ「次へ」で飛ばせます。"],
  ["クレジットカード", "カードで払うと、あとで口座から引き落とされます。使っているときだけ、締め日と引き落とし日を入れてください。"]];
const SU_LAST = SU_STEPS.length - 1;
// よくある引き落とし（押すと行が増える。カテゴリがなければ「その他」）
const SU_PRESETS = [["家賃", "住居", 27], ["スマホ", "通信費", 26], ["ネット", "通信費", 27], ["電気・ガス", "光熱費", 26], ["水道", "光熱費", 26], ["保険", "保険", 27], ["サブスク", "趣味", 27]];
function openSetup(){
  const st = S();
  su = {step: 0, cards: cardRowsFromState(), newAcc: [], fx: [], useCard: st.cards.length > 0};
  if (!su.cards.length) su.cards.push(newCardRow(st.accounts));
  const inc0 = state.incomes[0];
  su.incId = inc0 ? inc0.id : null;
  $("suIncName").value = inc0 ? inc0.name : "給料"; $("suIncAmt").value = inc0 ? yenStr(inc0.amt) : "";
  picker($("suIncDay"), {type: "day", value: inc0 ? inc0.day : 25}); $("suIncRule").value = inc0 ? (inc0.rule || "keep") : "prev";
  su.incAcct = inc0 ? inc0.account : "";
  $("suSave").value = yenStr(st.save);
  $("suBank").innerHTML = "";
  renderSetup(); openSheet($("setupBg"));
}
const suAccts = () => S().accounts;
function drawSuNewAcc(){
  const box = $("suNewAcc"); box.innerHTML = "";
  su.newAcc.forEach((r, i) => {
    const row = el("div", "edRow suAccRow");
    const del = el("button", "iconbtn", "×"); del.type = "button"; del.setAttribute("aria-label", `${r.name || "足した口座"}を消す`);
    del.addEventListener("click", () => { su.newAcc.splice(i, 1); drawSuNewAcc(); });
    const nm = el("input"); nm.value = r.name; nm.placeholder = "例：〇〇銀行"; nm.autocomplete = "off"; nm.setAttribute("aria-label", `足す口座の名前${i + 1}`);
    nm.addEventListener("input", () => r.name = nm.value);
    const amt = el("input", "num"); amt.value = r.val; amt.placeholder = "0"; amt.inputMode = "numeric"; amt.autocomplete = "off"; amt.setAttribute("aria-label", `足す口座の残高${i + 1}`);
    moneyInput(amt, true); amt.addEventListener("input", () => r.val = amt.value);
    row.append(del, nm, amt); box.appendChild(row);
  });
}
function drawSuFx(){
  const pre = $("suFxPre"); pre.innerHTML = "";
  SU_PRESETS.forEach(([name, c, day]) => {
    if (su.fx.some(r => r.name === name)) return;
    const b = el("button", "addNew", "＋ " + name); b.type = "button";
    b.addEventListener("click", () => { su.fx.push({name, cat: c, amt: "", day}); drawSuFx(); [...$("suFx").querySelectorAll("input.num")].pop().focus(); });
    pre.appendChild(b);
  });
  const box = $("suFx"); box.innerHTML = "";
  su.fx.forEach((r, i) => {
    const row = el("div", "suFxRow");
    const top = el("div", "edRow");
    const del = el("button", "iconbtn", "×"); del.type = "button"; del.setAttribute("aria-label", `${r.name || "引き落とし"}を消す`);
    del.addEventListener("click", () => { su.fx.splice(i, 1); drawSuFx(); });
    const nm = el("input"); nm.value = r.name; nm.placeholder = "例：ジム"; nm.autocomplete = "off"; nm.setAttribute("aria-label", `引き落としの名前${i + 1}`);
    nm.addEventListener("input", () => r.name = nm.value);
    top.append(del, nm);
    const two = el("div", "row2");
    const la = el("label"); la.append(el("span", "", "毎月の金額（円）"));
    const amt = el("input", "num"); amt.value = r.amt; amt.placeholder = SU_EX[r.name] || "例：5,000"; amt.inputMode = "numeric"; amt.autocomplete = "off";
    moneyInput(amt); amt.addEventListener("input", () => r.amt = amt.value); la.appendChild(amt);
    const ld = el("div", "lab"); ld.append(el("span", "label", "引き落とし日"));
    const pk = el("div", "pick"); pk.id = "suFxDay" + i; ld.appendChild(pk);
    picker(pk, {type: "day", value: r.day, onChange: v => r.day = Number(v)});
    two.append(la, ld); row.append(top, two);
    // 引き落とし元と休日のとき（12/18 2回目レビュー C）：初めは1行で見せ、「変える」を押したときだけ選ぶ
    if (!r.method || !suFxAccts().includes(r.method)) r.method = suFxAccts()[0];
    if (!r.rule) r.rule = "next";
    const how = el("div", "suFxHow");
    const howT = el("span", "", `${r.method}から・${SU_RULE[r.rule]}`);
    const chg = el("button", "link", r.open ? "閉じる" : "変える"); chg.type = "button"; chg.setAttribute("aria-expanded", String(!!r.open));
    chg.setAttribute("aria-label", `${r.name || "引き落とし"}の引き落とし元と休日のときを${r.open ? "閉じる" : "変える"}`);
    chg.addEventListener("click", () => { r.open = !r.open; drawSuFx(); });
    how.append(howT, chg); row.appendChild(how);
    if (r.open) {
      const two2 = el("div", "row2");
      const lm = el("label"); lm.append(el("span", "", "引き落とし元"));
      const sm = el("select"); suFxAccts().forEach(a => { const o = el("option", "", a); o.value = a; sm.appendChild(o); }); sm.value = r.method;
      sm.addEventListener("change", () => { r.method = sm.value; drawSuFx(); }); lm.appendChild(sm);
      const lr = el("label"); lr.append(el("span", "", "休日のとき"));
      const sr = el("select"); Object.entries(SU_RULE).forEach(([v, t]) => { const o = el("option", "", t.replace("休日は", "")); o.value = v; sr.appendChild(o); }); sr.value = r.rule;
      sr.addEventListener("change", () => { r.rule = sr.value; drawSuFx(); }); lr.appendChild(sr);
      two2.append(lm, lr); row.appendChild(two2);
    }
    const sh = shiftNote(r.day, r.rule);
    if (sh) row.appendChild(el("p", "hint suShift", sh));
    box.appendChild(row);
  });
}
// 金額の例（12/18 2回目レビュー：家賃の例が「8,000」だった）
const SU_EX = {"家賃": "例：65,000", "スマホ": "例：3,000", "ネット": "例：5,000", "電気・ガス": "例：9,000", "水道": "例：3,000", "保険": "例：6,000", "サブスク": "例：1,000"};
const SU_RULE = {next: "休日は次の平日", prev: "休日は前の平日", keep: "休日もその日"};
const suFxAccts = () => { const a = S().accounts.filter(x => !isSaving(x)); return a.length ? a : S().accounts; };
// 次の引き落とし日が休日でずれるときの一言（例：「1/20は日曜なので1/21に引き落とされます」）
function shiftNote(day, rule){
  const today = todayIso(), [y, m] = today.split("-").map(Number);
  let d = isoOf(y, m, Math.min(Number(day) || 1, daysIn(y, m)));
  if (adjustWeekday(d, rule) < today) { const k = addMonthKey(monthKey(today), 1), [y2, m2] = k.split("-").map(Number); d = isoOf(y2, m2, Math.min(Number(day) || 1, daysIn(y2, m2))); }
  const adj = adjustWeekday(d, rule);
  if (adj === d) return "";
  const w = new Date(d + "T00:00:00").getDay(), why = holidayName(d) || (w === 0 || w === 6 ? "日月火水木金土"[w] + "曜" : "銀行の休み");
  return `${md(d)}は${why}なので、${md(adj)}に引き落とされます。`;
}
// カードの次の引き落とし額（任意。だいたいでよい）。入れると、その月の請求の確定額として使う
function drawSuCardBills(){
  const box = $("suCardBills"); box.innerHTML = "";
  const rows = su.cards.filter(r => String(r.name || "").trim());
  if (!rows.length) return;
  box.appendChild(el("p", "hint", "次の引き落とし額がわかれば入れてください（だいたいでよく、空欄でもかまいません）。入れないと、これから記録する利用から予想します。"));
  rows.forEach((r, n) => {
    const lab = el("label"); lab.htmlFor = "suBill" + n; lab.textContent = `${r.name.trim()}の次の引き落とし額（円）`;
    const inp = el("input", "num"); inp.id = "suBill" + n; inp.inputMode = "numeric"; inp.placeholder = "空欄でもよい"; inp.autocomplete = "off"; inp.value = r.bill || "";
    moneyInput(inp); inp.addEventListener("input", () => r.bill = inp.value);
    lab.appendChild(inp); box.appendChild(lab);
  });
}
function renderSetup(){
  const i = su.step;
  $("suTitle").textContent = SU_STEPS[i][0]; $("suLead").textContent = SU_STEPS[i][1];
  [1, 2, 3, 4].forEach(n => $("su" + n).hidden = n !== i + 1);
  const dots = $("suDots"); dots.innerHTML = ""; SU_STEPS.forEach((_, n) => dots.appendChild(el("i", n === i ? "on" : n < i ? "past" : "")));
  $("suStep").textContent = `${i + 1} / ${SU_STEPS.length}`;
  $("suBack").hidden = i === 0; $("suNext").textContent = i === SU_LAST ? "はじめる" : "次へ";
  $("suMsg").hidden = true;
  if (i === 0) {
    const box = $("suBank"), keep = {}; box.querySelectorAll("input").forEach(x => keep[x.dataset.acct] = x.value);
    const est = estimate(todayIso(), Date.now());
    box.innerHTML = "";
    suAccts().forEach((a, n) => {
      const lab = el("label"); lab.htmlFor = "suB" + n; lab.textContent = a;
      const inp = el("input"); inp.id = "suB" + n; inp.inputMode = "numeric"; inp.dataset.acct = a; inp.placeholder = "0"; inp.autocomplete = "off";
      inp.value = keep[a] != null ? keep[a] : (est.rec && est.vals[a] ? Math.round(est.vals[a]).toLocaleString("ja-JP") : "");
      moneyInput(inp, true); lab.appendChild(inp); box.appendChild(lab);
    });
    drawSuNewAcc();
  }
  if (i === 1) {
    const sel = $("suIncAcct"), cur = sel.value || su.incAcct; sel.innerHTML = "";
    S().accounts.forEach(a => { const o = el("option", "", a); o.value = a; sel.appendChild(o); });
    sel.value = S().accounts.includes(cur) ? cur : S().accounts.find(a => !isSaving(a)) || S().accounts[0];
  }
  if (i === 2) drawSuFx();
  if (i === 3) {
    $("suCardYes").setAttribute("aria-pressed", String(su.useCard)); $("suCardNo").setAttribute("aria-pressed", String(!su.useCard));
    $("suCardWrap").hidden = !su.useCard;
    if (su.useCard) cardEditor($("suCards"), su.cards, suAccts);
    if (su.useCard) drawSuCardBills(); else $("suCardBills").innerHTML = "";
  }
}
// カードの名前を入れたら、次の引き落とし額の欄も合わせる（入力中の名前の欄は描き直さない）
$("suCards").addEventListener("input", e => { if (su && e.target.matches(".edRow input")) drawSuCardBills(); });
$("suCards").addEventListener("click", () => { if (su) setTimeout(drawSuCardBills, 0); });
// 「あとで」で閉じたら覚えておき、次に開いたとき勝手に出さない（上の案内から続きを開ける）
const closeSetup = sheet($("setupBg"), $("suClose"), () => {
  if (su && !su.done && !SAMPLE_MODE) change(st => st.settings.setupLater = Date.now());
  su = null; renderAll();
});
$("suAccAdd").addEventListener("click", () => { su.newAcc.push({name: "", val: ""}); drawSuNewAcc(); [...$("suNewAcc").querySelectorAll("input")].slice(-2)[0].focus(); });
$("suFxAdd").addEventListener("click", () => { su.fx.push({name: "", cat: "", amt: "", day: 27}); drawSuFx(); [...$("suFx").querySelectorAll(".edRow input")].pop().focus(); });
$("suCardAdd").addEventListener("click", () => { su.cards.push(newCardRow(suAccts())); cardEditor($("suCards"), su.cards, suAccts); [...$("suCards").querySelectorAll(".cardRow input")].pop().focus(); });
$("suCardYes").addEventListener("click", () => { su.useCard = true; if (!su.cards.length) su.cards.push(newCardRow(suAccts())); renderSetup(); });
$("suCardNo").addEventListener("click", () => { su.useCard = false; renderSetup(); });
moneyInput($("suIncAmt")); moneyInput($("suSave"));
$("suBack").addEventListener("click", () => { su.step--; renderSetup(); });
// はじめの設定でも、保存できなかったらその手順にとどまる（記録する画面と同じ, 12/18）
const SETUP_FAIL = "端末に保存できませんでした。入力はそのまま残してあります。もう一度「次へ」を押してください。";
$("suNext").addEventListener("click", () => {
  const i = su.step, err = m => show($("suMsg"), false, m);
  if (i === 0) {
    // 足した口座は名前を確かめてから一覧に加える
    const add = su.newAcc.filter(r => r.name.trim() || digits(r.val));
    if (add.some(r => !r.name.trim())) return err("足した口座・お財布の名前を入れてください。");
    const names = [...S().accounts, ...add.map(r => r.name.trim())];
    const dup = names.find((n, k) => names.indexOf(n) !== k);
    if (dup) return err(`「${dup}」が2つあります。名前を変えてください。`);
    if (add.length) {
      const e0 = saveLists([...accRowsFromState(), ...add.map(r => ({orig: null, name: r.name.trim(), saving: false}))], cardRowsFromState(), null);
      if (e0) return err(e0);
    }
    const vals = {};
    [...$("suBank").querySelectorAll("input")].forEach(x => { if (digits(x.value)) vals[x.dataset.acct] = signedVal(x.value) || 0; });
    add.forEach(r => { if (digits(r.val)) vals[r.name.trim()] = signedVal(r.val) || 0; });
    su.newAcc = [];
    if (Object.keys(vals).length) {
      S().accounts.forEach(a => { if (vals[a] == null) vals[a] = 0; });
      const rec = {id: newId(), date: todayIso(), at: Date.now(), vals};
      if (!change(st => { st.balances = st.balances.filter(b => !(b.date === rec.date && b.setup)); st.balances.push(Object.assign(rec, {setup: true})); })) return err(SETUP_FAIL);
    }
  }
  if (i === 1) {
    const amt = Number(digits($("suIncAmt").value)) || 0, name = $("suIncName").value.trim() || "給料";
    const rec = {name, amt, day: Number(pickVal("suIncDay")) || 25, rule: $("suIncRule").value, account: $("suIncAcct").value};
    const id = su.incId || newId(), save = Number(digits($("suSave").value)) || 0;
    if (!change(st => {
      st.settings.save = save;
      if (!amt) return;
      const x = st.incomes.find(v => v.id === id);
      if (x) Object.assign(x, rec); else st.incomes.push({id, ...rec, from: "", to: ""});
    })) return err(SETUP_FAIL);
    if (amt) su.incId = id;
  }
  if (i === 2) {
    const rows = su.fx.filter(r => r.name.trim() || digits(r.amt));
    const noName = rows.find(r => !r.name.trim()), noAmt = rows.find(r => !Number(digits(r.amt)));
    if (noName) return err("引き落としの名前を入れてください。");
    if (noAmt) return err(`「${noAmt.name}」の金額を入れてください（いらなければ × で消せます）。`);
    if (rows.length) {
      const method = S().accounts.find(a => !isSaving(a)) || S().accounts[0], from = todayIso().slice(0, 7);
      if (!change(st => {
        rows.forEach(r => {
          const c = st.settings.cats.includes(r.cat) ? r.cat : st.settings.cats.includes("その他") ? "その他" : st.settings.cats[0];
          st.fixed.push({id: newId(), cat: c, name: r.name.trim(), amt: Number(digits(r.amt)), method: st.settings.accounts.includes(r.method) ? r.method : method, card: "", day: Number(r.day) || 27, rule: SU_RULE[r.rule] ? r.rule : "next", from, to: "", over: {}});
        });
      })) return err(SETUP_FAIL);
      su.fx = [];
    }
  }
  if (i === 3) {
    const rows = su.useCard ? su.cards : [];
    if (su.useCard && !clean(rows).length) return err("カードの名前を入れてください（使わないなら「使っていない」を選んでください）。");
    const e3 = saveLists(accRowsFromState(), rows, null);
    if (e3) return err(e3);
    // 次の引き落とし額を入れたカードは、次の請求の確定額として記録する（カードの請求のページと同じ形）
    const bills = rows.filter(r => Number(digits(r.bill || "")) && S().cards.includes(String(r.name).trim()));
    if (bills.length && !change(st => bills.forEach(r => {
      const card = String(r.name).trim(), b = billsOf(card).find(x => x.date >= todayIso());
      if (!b) return;
      st.tx = st.tx.filter(t => !(t.cat === CARD_PAY && t.card === card && billKeyOfTx(t) === b.key));
      st.tx.push({id: newId(), date: b.date, memo: `${card}の請求（${Number(b.key.slice(5))}月）`, cat: CARD_PAY, card, amt: Number(digits(r.bill)), pay: cardInfo(card).account, billKey: b.key, at: Date.now()});
    }))) return err(SETUP_FAIL);
    su.done = true;
    if (!change(st => delete st.settings.setupLater)) return err(SETUP_FAIL);
    closeSetup(); showTab("tHome"); showChk("now");
    // 次の一歩を1回だけ知らせる（12/18 2回目レビュー）
    toast("準備ができました。使ったら「記録する」から入れてください。", null, ["記録する", () => { showTab("tAdd"); setKind("out"); }]);
    return;
  }
  su.step++; renderSetup();
});

/* ---------- よく使う記録（最近60日で2回以上入れた「内容・カテゴリ・支払方法」の組み合わせ） ---------- */
let favAll = false;
function renderFav(){
  const since = addDays(todayIso(), -60), groups = {};
  // 種類（支出・収入・移動）ごとに、いま選んでいる種類のものだけを出す
  const want = c => kind === "in" ? c === INCOME : kind === "move" ? c === MOVE : c !== INCOME && c !== MOVE && c !== CARD_PAY;
  const bump = (c, memo, p, amt, date, to) => {
    if (!want(c)) return;
    if (c === MOVE) memo = "";            // 移動は「どこから→どこへ」だけでまとめる
    const k = [c, memo, p, to || ""].join("\u0001");
    const g = groups[k] || (groups[k] = {c, memo, p, to, n: 0, amts: [], last: ""});
    g.n++; g.amts.push(Number(amt)); if (date >= g.last) { g.last = date; g.lastAmt = Number(amt); }
  };
  state.tx.forEach(t => { if (t.date >= since) bump(t.cat, t.memo, t.pay, t.amt, t.date, t.cat === MOVE ? t.to : ""); });
  state.cardUses.forEach(c => { if (c.date >= since && c.cat && !(c.splits && c.splits.length)) bump(c.cat, c.memo || c.cat, c.card, c.amt, c.date); });
  const favs = Object.values(groups).filter(g => g.n >= 2 && (pays().includes(g.p) || isCard(g.p)) && (!g.to || pays().includes(g.to))).sort((a, b) => b.n - a.n || b.last.localeCompare(a.last)).slice(0, 8);
  $("favWrap").hidden = !favs.length;
  const shown = favAll ? favs : favs.slice(0, 4);
  $("favMore").hidden = favs.length <= 4;
  $("favMore").textContent = favAll ? "少なく表示する" : `ほかに${favs.length - 4}件`;
  const box = $("favChips"); box.innerHTML = "";
  shown.forEach(g => {
    const same = g.amts.every(x => x === g.amts[0]);
    const b = el("button", "fav"); b.type = "button";
    const top = el("span", "fTop"); top.append(el("b", "", g.c === MOVE ? `${g.p}→${g.to}` : g.memo), el("span", "num", same ? fmtYen(g.amts[0]) : ""));
    b.append(top, el("span", "fSub", g.c === MOVE ? "移動" : g.c === INCOME ? "収入・" + g.p : g.c + "・" + g.p));
    b.addEventListener("click", () => {
      if (g.c !== INCOME && g.c !== MOVE) cat = g.c;
      if (g.c === MOVE) toAcct = g.to;
      pay = g.p; $("memo").value = g.c === MOVE || g.memo === g.c ? "" : g.memo;
      const typed = $("amt").value;
      if (!typed) $("amt").value = same ? g.amts[0].toLocaleString("ja-JP") : "";
      $("amt").placeholder = "0";
      const la = $("lastAmt"); la.hidden = same || !!typed;
      if (!same) { la.dataset.v = g.lastAmt.toLocaleString("ja-JP"); la.textContent = `前回の ${freeYen(g.lastAmt)} を使う`; }
      renderAddChips(); $("amt").focus();
      show($("saveMsg"), true, typed ? "入れていた金額はそのままにして、ほかの欄を入れました。" : same ? "入力欄に入れました。金額を確かめて「記録する」を押してください。" : "入力欄に入れました。金額を入れて「記録する」を押してください。");
    });
    box.appendChild(b);
  });
}
$("favMore").addEventListener("click", () => { favAll = !favAll; renderFav(); maskAdd(); });

/* ---------- サンプルデータ（すべて架空の金額） ---------- */
/* ---------- これ買って大丈夫？（買う前の試算。何も保存しない） ---------- */
// 仕様書：docs/specs/buy-check.md
const STALE_DAYS = 14, BIG_ONE = 30000, EXTEND_DAYS = 92;
// 試算：state の深い写しに仮の記録を1件足して freeMoney() を計算する。終わったら必ず元に戻す（保存はしない）
function simulate(buy, skipIncome, until){
  const saved = state, copy = structuredClone(state);
  if (buy) {
    if (isCard(buy.method)) copy.cardUses.push({id: "sim", card: buy.method, amt: buy.amt, date: buy.date, cat: CARD_OTHER, memo: "", at: Date.now()});
    else copy.tx.push({id: "sim", date: buy.date, memo: "", cat: "その他", amt: buy.amt, pay: buy.method, at: Date.now()});
  }
  SIMULATING = true; SIM_SKIP_INCOME = skipIncome || null; state = copy;
  try { return freeMoney(until); }
  finally { state = saved; SIMULATING = false; SIM_SKIP_INCOME = null; }
}
// ふだんの1日の支出：直近90日（始めたばかりなら最初の記録の日から）の支出の記録とカードの利用。
// 収入・移動・カードの請求・固定費・固定費にひも付いた利用・1回3万円以上は入れない。記録が少なければ「目安なし」
function dailyLiving(){
  const today = todayIso(), y = addDays(today, -1);
  const recs = [...state.tx.filter(t => t.cat !== INCOME && t.cat !== MOVE && t.cat !== CARD_PAY && t.date <= y).map(t => ({date: t.date, amt: Number(t.amt) || 0})),
    ...state.cardUses.filter(c => !c.fx && c.date <= y).map(c => ({date: c.date, amt: Number(c.amt) || 0}))];
  if (!recs.length) return {L: null, days: 0, recDays: 0, bigN: 0};
  const first = recs.reduce((m, r) => r.date < m ? r.date : m, y);
  const from = first > addDays(today, -90) ? first : addDays(today, -90);
  const days = daysBetween(from, today);
  const inRange = recs.filter(r => r.date >= from);
  const bigN = inRange.filter(r => r.amt >= BIG_ONE).length;
  const recDays = new Set(inRange.map(r => r.date)).size;
  if (days < 14 || recDays < days / 2) return {L: null, days, recDays, bigN};
  return {L: Math.round(sum(inRange.filter(r => r.amt < BIG_ONE), r => r.amt) / days), days, recDays, bigN};
}
// 引き落とし不足を「口座×日付」ごとの合計にする（買う前と後を比べるため）。仮の記録そのものの不足は除く
function shortMap(f){
  const m = {};
  f.shorts.forEach(i => { if (i.txId === "sim") return; const k = `${i.acct}|${i.date}`; m[k] = (m[k] || 0) + i.short; });
  return m;
}
const buyBillDate = (method, date) => isCard(method) ? cardPayDate(method, billKeyOfUse(method, date)) : date;
// 判定：上から順に見て、最初に当てはまったもの。level は ok（足りる見込み）・warn（注意）・unknown（わからない）・short（足りない）
function judgeBuy(method, amt, date, base, live){
  const card = isCard(method), payDate = buyBillDate(method, date), today = base.today;
  // カードの引き落とし（口座なら買う日）が見込みの期間より先でも、3か月先までなら、その後の収入日まで期間を延ばして判定する
  const target = card ? payDate : date;
  let f0 = base, until = null;
  if (target >= base.afterEnd && daysBetween(today, target) <= EXTEND_DAYS) {
    const ni = incomeEvents(addDays(target, 1), addDays(target, 62))[0];
    until = ni ? ni.date : addMonth(target);
    base._ext = base._ext || {};
    f0 = base._ext[until] || (base._ext[until] = simulate(null, null, until));
  }
  const f1 = simulate({method, amt, date}, null, until);
  const out = (level, reason, extra) => Object.assign({level, reason, method, date, payDate, card, f0, f1}, extra || {});
  // 足りない
  if (!card) {
    if (date === today) { const v = f1.est.vals[method]; if (v < 0) return out("short", `${method}が ${fmtYen(-v)} 足りません`, {fix: "charge"}); }
    else { const it = f1.shorts.find(i => i.txId === "sim"); if (it) return out("short", `${md(date)}に${method}が ${fmtYen(it.short)} 足りません`, {fix: "charge"}); }
  }
  const s0 = shortMap(f0), s1 = shortMap(f1);
  const worse = Object.keys(s1).filter(k => s1[k] > (s0[k] || 0)).sort((a, b) => a.split("|")[1].localeCompare(b.split("|")[1]))[0];
  if (worse) {
    const [acct, d] = worse.split("|"), item = f1.shorts.find(i => i.acct === acct && i.date === d && i.txId !== "sim");
    return out("short", `${md(d)} ${item ? item.name : "引き落とし"}で${acct}が ${fmtYen(s1[worse])} 足りなくなります` + (s0[worse] ? `（買う前は ${fmtYen(s0[worse])}）` : ""));
  }
  if (f1.free < 0) return out("short", `次の収入（${md(f1.next)}）まで ${fmtYen(-f1.free)} 足りません` + (f0.free < 0 ? `（買う前から ${fmtYen(-f0.free)} 足りません）` : ""));
  const span = `${md(f1.next)}〜${md(addDays(f1.afterEnd, -1))}`;
  if (f1.valid && f1.afterFree < 0) return out("short", `${span}で ${fmtYen(-f1.afterFree)} 足りません` + (card ? `（${md(payDate)}の引き落としを含む）` : ""));
  // わからない
  if (!f1.valid) return out("unknown", "収入の予定を入れると判定できます", {fix: "income"});
  if (date >= f1.afterEnd || payDate >= f1.afterEnd) return out("unknown", card ? `引き落としは ${md(payDate)} で、見込みの期間（${md(addDays(f1.afterEnd, -1))}まで）より先です` : `${md(date)}は、見込みの期間（${md(addDays(f1.afterEnd, -1))}まで）より先です`);
  // 注意
  const rec = f1.est.rec;
  if (rec && daysBetween(rec.date, today) > STALE_DAYS) return out("warn", `残高を確かめてから${daysBetween(rec.date, today)}日たっています`, {fix: "bank"});
  if (live.L == null) return out("warn", "記録が少なく、ふだんの支出がわかりません", {fix: "living"});
  const L = live.L, M = L ? L * 3 : 3000, D2 = daysBetween(f1.next, f1.afterEnd);
  const left1 = f1.free - L * f1.days, left2 = f1.afterFree - L * (f1.days + D2);
  if (left1 < M) return out("warn", left1 < 0 ? `ふだんの使い方だと、次の収入（${md(f1.next)}）まで ${fmtYen(-left1)} 足りなくなりそうです` : `次の収入（${md(f1.next)}）まで、ふだんの支出を引くと残りが ${fmtYen(left1)} です`);
  if (left2 < M) return out("warn", `${span}が苦しくなりそうです` + (card && payDate >= f1.next ? `（${md(payDate)}に引き落とし）` : ""));
  if (date > today && incomeEvents(date, date).length) {
    const g = simulate({method, amt, date}, date), sk = shortMap(g);
    if (g.free < 0 || Object.keys(sk).some(k => sk[k] > (s0[k] || 0)) || g.shorts.some(i => i.txId === "sim"))
      return out("warn", `${md(date)}の${incomeEvents(date, date)[0].name}の入金を確かめてから`);
  }
  const k0 = Object.keys(s0)[0];
  if (k0) { const [acct, d] = k0.split("|"); return out("warn", `買う前から ${md(d)} に${acct}が ${fmtYen(s0[k0])} 足りません`); }
  if (card && payDate >= f1.next) return out("ok", `${md(payDate)}に${cardInfo(method).account}から引き落とし（次の収入のあと）。${span}の見込みは ${fmtYen(f1.afterFree)}`);
  return out("ok", card ? `${md(payDate)}に${cardInfo(method).account}から引き落とし。買ったあとの使えるお金 ${fmtYen(f1.free)}` : `買ったあとの使えるお金 ${fmtYen(f1.free)}（1日 ${fmtYen(f1.perDay)}）`);
}
const BUY_ORDER = {ok: 0, warn: 1, unknown: 2, short: 3};
const BUY_LABEL = {ok: "足りる見込み", warn: "注意", unknown: "わからない", short: "足りない"};
const buyMethods = () => [...S().accounts.filter(a => !isSaving(a)), ...S().cards];
let buy = {date: null, L: null, Ledit: false, timer: 0, run: 0, bigOk: 0, stale: false, pay: "", more: false};
// ふだん一番使っている払い方（直近60日の支出とカード利用の件数）。なければ最初の口座
function usualPay(){
  const ms = buyMethods(), since = addDays(todayIso(), -60), n = {};
  state.tx.forEach(t => { if (t.date >= since && t.cat !== INCOME && t.cat !== MOVE && t.cat !== CARD_PAY) n[t.pay] = (n[t.pay] || 0) + 1; });
  state.cardUses.forEach(c => { if (c.date >= since) n[c.card] = (n[c.card] || 0) + 1; });
  return ms.filter(m => n[m]).sort((a, b) => n[b] - n[a])[0] || ms[0] || "";
}
function drawBuyPays(){
  const box = $("buyPays"); box.innerHTML = "";
  buyMethods().forEach(m => {
    const b = el("button", isCard(m) ? "card" : "", m); b.type = "button"; b.setAttribute("aria-pressed", String(m === buy.pay));
    b.addEventListener("click", () => { buy.pay = m; drawBuyPays(); if (buyAmt()) renderBuy(); });
    box.appendChild(b);
  });
}
function buyAmt(){ return Number(digits($("buyAmt").value)) || 0; }
function openBuy(){
  buy = {date: todayIso(), L: null, Ledit: false, timer: 0, run: 0, bigOk: 0, stale: false, pay: usualPay(), more: false};
  drawBuyPays();
  const noBal = !state.balances.length;
  $("buyNoBal").hidden = !noBal; $("buyMain").hidden = noBal;
  $("buyAmt").value = ""; $("buyBig").hidden = true; $("buyLEdit").hidden = true;
  $("buyList").innerHTML = ""; $("buyBasis").innerHTML = ""; $("buyWhenOk").hidden = true; $("buyLive").hidden = true;
  buyWhen("today"); renderBuy();
  openSheet($("buyBg"));
  if (!noBal) setTimeout(() => $("buyAmt").focus(), 50);
}
const closeBuy = sheet($("buyBg"), $("buyClose"), () => { buy.run++; clearTimeout(buy.timer); });
function buyWhen(which, iso){
  const t = todayIso();
  buy.date = which === "today" ? t : which === "tomorrow" ? addDays(t, 1) : (iso && iso >= t ? iso : buy.date);
  // 色が付くのは押したボタン1つだけ（「日付を選ぶ」を押したら、日付を決める前でも「今日」「明日」の色は消す）
  buy.mode = which;
  [["buyToday", "today"], ["buyTomorrow", "tomorrow"], ["buyPick", "pick"]].forEach(([id, m]) => $(id).setAttribute("aria-pressed", String(buy.mode === m)));
  $("buyDate").min = t;
  $("buyDateRow").hidden = which !== "pick";
  if (buy.date) $("buyDate").value = buy.date;
}
// 金額は打ち終わってから試算する（打つのが止まって少したったとき・キーボードの「完了（✓）」・Enter・欄の外を押したとき）。打っている途中は前の結果を薄くする
const BUY_WAIT = 800;
function buyTyping(){
  buy.bigOk = 0; buy.stale = true; buy.run++;
  $("buyBig").hidden = true;
  clearTimeout(buy.timer); buy.timer = setTimeout(() => { if (buy.stale && buyAmt()) renderBuy(); }, BUY_WAIT);
  if (!$("buyRes").hidden) { $("buyRes").classList.add("stale"); $("buyLive").hidden = false; $("buyLive").textContent = "打ち終えると試算します（「完了（✓）」ですぐ試算）"; }
}
function buyDone(){ clearTimeout(buy.timer); if (buy.stale) renderBuy(); }
const BUY_ICON = {ok: "M6 12.5l4 4 8-9", warn: "M12 6v8M12 17.5v.5", unknown: "M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7v.5M12 17.5v.5", short: "M7 7l10 10M17 7L7 17"};
function buyBadge(level){
  const b = el("span", "buyBadge " + level);
  const s = svgEl("svg", {viewBox: "0 0 24 24", "aria-hidden": "true"}); s.appendChild(svgEl("path", {d: BUY_ICON[level]})); b.append(s, el("span", "", BUY_LABEL[level]));
  return b;
}
// 予算があるカテゴリについて、この金額を使うと予算を超えるかを並べる（カテゴリは選ばなくてよい）
function renderBuyBudget(amt, date){
  const bx = $("buyBudget"); bx.innerHTML = "";
  const key = monthKey(date), rows = budgetRows(key);
  bx.hidden = !rows.length;
  if (!rows.length) return;
  bx.appendChild(el("b", "", `予算（${Number(key.slice(5, 7))}月）で使うなら`));
  rows.forEach(r => {
    const after = r.left - amt, lv = r.left < 0 ? "over" : after < 0 ? "over" : (r.used + amt) >= r.budget * BUDGET_WARN ? "warn" : "ok";
    const t = r.left < 0 ? `すでに予算を${fmtYen(-r.left)}超えています` : after < 0 ? `残り ${fmtYen(r.left)} → 予算を${fmtYen(-after)}超えます` : `残り ${fmtYen(r.left)} → ${fmtYen(after)}`;
    const line = el("div", "buyBud " + lv); line.dataset.cat = r.cat;
    line.append(el("span", "k", r.cat), el("span", "v num", t));
    // 予算内のままのカテゴリは畳む（12/18 2回目レビュー：予算の行が長く並んでいた）
    if (lv === "ok") { line.classList.add("fold"); line.hidden = !buy.budAll; }
    bx.appendChild(line);
  });
  const nOk = bx.querySelectorAll(".buyBud.fold").length;
  if (nOk) {
    const b = el("button", "link left", buy.budAll ? "予算内のカテゴリを閉じる" : `ほかの${nOk}カテゴリは使っても予算内です ›`); b.type = "button"; b.id = "buyBudAll";
    b.addEventListener("click", () => { buy.budAll = !buy.budAll; renderBuyBudget(amt, date); if (freeHidden()) maskAmounts(bx); });
    bx.appendChild(b);
  }
}
function renderBuy(){
  const amt = buyAmt(), run = ++buy.run;
  const res = $("buyRes");
  buy.stale = false; res.classList.remove("stale");
  if (!amt || !state.balances.length) { res.hidden = true; $("buyEmpty").hidden = false; $("buyLive").hidden = true; return; }
  if (amt >= BIG && buy.bigOk !== amt) { $("buyLive").hidden = true; $("buyBig").hidden = false; $("buyBigText").textContent = `${fmtYen(amt)} で試算しますか？（桁の打ち間違いがないか確かめてください）`; res.hidden = true; $("buyEmpty").hidden = true; return; }
  $("buyBig").hidden = true; $("buyEmpty").hidden = true; res.hidden = false;
  const live = dailyLiving(); if (buy.Ledit) live.L = buy.L;
  const base = simulate(null), date = buy.date;
  if (!buyMethods().includes(buy.pay)) { buy.pay = usualPay(); drawBuyPays(); }
  // 選んだ払い方を一番上に、ほかは判定の順（「ほかの払い方と比べる」で開く）
  const all = buyMethods().map(m => judgeBuy(m, amt, date, base, live));
  const sel = all.find(r => r.method === buy.pay) || all[0];
  const list = [sel, ...all.filter(r => r !== sel).sort((a, b) => BUY_ORDER[a.level] - BUY_ORDER[b.level])];
  $("buyAns").className = "buyAns " + sel.level; $("buyAns").textContent = buyAnswer(sel, list.slice(1));
  // 答えの下に、すぐ切り替えられるボタン（ほかの払い方）・ふだんの生活費を入れるボタン
  const alt = sel.level === "ok" ? null : buyAlt(list.slice(1));
  $("buyTry").hidden = !alt; if (alt) { $("buyTry").textContent = `${alt.method}で試す`; $("buyTry").dataset.method = alt.method; }
  $("buyLiv").hidden = !(sel.fix === "living");
  const nOther = list.length - 1;
  $("buyMore").hidden = !nOther; $("buyMore").textContent = buy.more ? "ほかの払い方を閉じる" : `ほかの払い方と比べる（${nOther}件）`;
  $("buyMore").setAttribute("aria-expanded", String(buy.more));
  const dt = dateText(date);
  $("buyFor").textContent = `${dt === "今日" || dt === "明日" ? `${dt} ${dateLong(date)}` : dateLong(date)}に ${fmtYen(amt)} を払う場合`;
  const box = $("buyList"); box.innerHTML = "";
  list.forEach((r, n) => {
    const d = el("details", "buyRow " + r.level); d.dataset.method = r.method; d.dataset.level = r.level;
    // 選んだ払い方の理由は、上の一文の答えに入っているので、行には出さない（12/18 2回目レビュー：同じ文が2回出ていた）
    if (n) { d.classList.add("other"); d.hidden = !buy.more; } else d.classList.add("sel");
    const sm = el("summary"); const top = el("span", "buyTop"); top.append(buyBadge(r.level), el("b", "", r.method)); sm.append(top, el("span", "buyWhy", r.reason));
    d.appendChild(sm);
    const body = el("div", "buyBody");
    const row = (k, v) => { const x = el("div", "buyLine"); x.append(el("span", "k", k), el("span", "v", v)); body.appendChild(x); };
    row("次の収入まで使えるお金", `${fmtYen(r.f0.free)} → ${fmtYen(r.f1.free)}（1日 ${fmtYen(r.f0.perDay)} → ${fmtYen(r.f1.perDay)}）`);
    row("お金が出ていく日", r.card ? `${md(r.payDate)}に${cardInfo(r.method).account}から（カードの引き落とし）` : `${dateText(r.date)}に${r.method}から`);
    if (r.f1.valid) row(`${md(r.f1.next)}〜${md(addDays(r.f1.afterEnd, -1))}の見込み（ほかに使わなかった場合）`, `${fmtYen(r.f0.afterFree)} → ${fmtYen(r.f1.afterFree)}`);
    if (!r.card) {
      const v0 = r.f0.est.vals[r.method] || 0;
      row(`${r.method}の残高`, r.date === r.f0.today ? `${fmtYen(v0)} → ${fmtYen(r.f1.est.vals[r.method] || 0)}` : `今 ${fmtYen(v0)}（${md(r.date)}に ${fmtYen(amt)} 出ていく予定として計算）`);
    }
    if (r.card) {
      const i = cardInfo(r.method), [yy, mm] = r.date.split("-").map(Number);
      const closeDay = i.close === 0 ? daysIn(yy, mm) : Math.min(i.close, daysIn(yy, mm));
      let after = addDays(isoOf(yy, mm, closeDay), 1);
      if (after <= r.date) { const nk = addMonthKey(monthKey(r.date), 1), [y2, m2] = nk.split("-").map(Number); after = addDays(isoOf(y2, m2, i.close === 0 ? daysIn(y2, m2) : Math.min(i.close, daysIn(y2, m2))), 1); }
      const nd = cardPayDate(r.method, billKeyOfUse(r.method, after));
      if (nd !== r.payDate) body.appendChild(el("p", "buyNote", `${md(after)}（あと${daysBetween(r.f0.today, after)}日）以降に使うと、引き落としは ${md(nd)} になります。払う額は同じです。`));
    }
    if (r.fix === "charge") body.appendChild(el("p", "buyNote", "チャージや口座の間の移動をするなら、先に「移動」を記録してから試してください。"));
    if (r.fix === "bank") { const b = el("button", "btn ghost small", "残高を更新する"); b.type = "button"; b.addEventListener("click", () => { closeBuy(true); goBank(); }); body.appendChild(b); }
    if (r.fix === "income") { const b = el("button", "btn ghost small", "収入の予定を入れる"); b.type = "button"; b.addEventListener("click", () => { closeBuy(true); $("goIncome").click(); }); body.appendChild(b); }
    if (r.fix === "living") { const b = el("button", "btn ghost small", "ふだんの1日の支出を入れる"); b.type = "button"; b.addEventListener("click", openLEdit); body.appendChild(b); }
    const when = el("p", "buyNote buyEarly"); when.hidden = true; body.appendChild(when);
    const rec = el("button", "btn secondary", "この内容で記録する"); rec.type = "button"; rec.addEventListener("click", () => buyRecord(r.method, amt, r.date));
    body.appendChild(rec);
    d.appendChild(body); box.appendChild(d);
  });
  renderBuyBudget(amt, date);
  // 根拠
  const bs = $("buyBasis"); bs.innerHTML = "";
  bs.appendChild(el("b", "", "もとにしたもの"));
  const rc = base.est.rec;
  bs.appendChild(el("p", "", `・残高：${rc ? `${md(rc.date)}に確かめた残高（${daysBetween(rc.date, base.today)}日前）${base.est.since ? "＋その後の記録" : ""}` : "未入力"}`));
  const lp = el("p", "");
  lp.textContent = buy.Ledit ? `・ふだんの1日の支出：${fmtYen(buy.L)}（このページで入れた金額）` : live.L != null
    ? `・ふだんの1日の支出：${fmtYen(live.L)}（直近${live.days}日、記録がある日 ${live.recDays}日分から${live.bigN ? `。1回3万円以上の${live.bigN}件を除く` : ""}）`
    : "・ふだんの1日の支出：記録が少ないので、見込みに入っていません";
  const lb = el("button", "link", "直す"); lb.type = "button"; lb.addEventListener("click", openLEdit); lp.append(" ", lb);
  bs.appendChild(lp);
  bs.appendChild(el("p", "", "・登録している収入・固定費・カードの請求"));
  if (S().savings.length) bs.appendChild(el("p", "", "・貯金用の口座は使えるお金に入れていないので、ここには出していません"));
  bs.appendChild(el("p", "muted", "保存はしません。記録していない出費があったり、残高を確かめてから日がたっていると、実際より多く出ることがあります。"));
  // 上に残す要約：選んだ払い方の判定と、ほかの件数（金額は入れない）
  $("buyLive").hidden = false;
  // 上に残す要約は短く（ほかの件数は「ほかの払い方と比べる」にある）
  const okAlt = sel.level !== "ok" && list.slice(1).find(r => r.level === "ok");
  $("buyLive").textContent = `${sel.method}：${BUY_LABEL[sel.level]}` + (okAlt ? `。${okAlt.method}なら足りる見込み` : "");
  $("buyWhenOk").hidden = true;
  if (freeHidden()) maskAmounts(res);
  // いつなら買える：足りる見込みでない方法を、翌日から見込みの期間の最後まで1日ずつ全部調べる（画面を固めないよう少しずつ）
  const todo = list.filter(r => r.level === "short" || (r.level === "warn" && r.fix !== "bank" && r.fix !== "living"));
  if (!todo.length) return;
  const started = Date.now(), found = {};
  const end = addDays(base.afterEnd, -1);
  let qi = 0, day = addDays(date, 1);
  const step = () => {
    if (run !== buy.run) return;
    const t0 = Date.now();
    while (qi < todo.length && Date.now() - t0 < 40) {
      const r = todo[qi];
      if (day > end) { found[r.method] = null; qi++; day = addDays(date, 1); continue; }
      if (judgeBuy(r.method, amt, day, base, live).level === "ok") { found[r.method] = day; qi++; day = addDays(date, 1); continue; }
      day = addDays(day, 1);
    }
    const timeout = Date.now() - started > 3000;
    if (qi < todo.length && !timeout) { setTimeout(step, 0); return; }
    if (run !== buy.run) return;
    todo.forEach((r, i) => {
      const p = box.querySelector(`details[data-method="${CSS.escape(r.method)}"] .buyEarly`); if (!p) return;
      p.hidden = false;
      p.textContent = r.method in found ? (found[r.method] ? `${dateLong(found[r.method])}以降なら足りる見込みです` : r.fix === "charge" && !incomeEvents(date, end).some(e => e.acct === r.method) && !state.tx.some(t => t.cat === MOVE && t.to === r.method && t.date >= date && t.date <= end) ? `${md(end)}までに${r.method}へお金が入る予定がありません（チャージや移動を記録すると変わります）` : `${md(end)}までの登録内容では、足りる見込みの日が見つかりません`) : "いつなら足りるかは、調べきれませんでした";
    });
    // 一番上の「いつなら」は、今払える方法（足りる見込み・注意）が1つもないときだけ
    if (!list.some(r => r.level === "ok" || r.level === "warn")) {
      const best = todo.filter(r => found[r.method]).sort((a, b) => found[a.method].localeCompare(found[b.method]))[0];
      const w = $("buyWhenOk"); w.hidden = false;
      if (best) {
        const inc = incomeEvents(found[best.method], found[best.method])[0];
        w.textContent = `${dateLong(found[best.method])}以降なら足りる見込みです（${best.method}で払う場合）` + (inc ? `。${md(found[best.method])}の${inc.name}の入金を確かめてから` : "");
      } else w.textContent = todo.some(r => !(r.method in found)) ? "いつなら足りるかは、調べきれませんでした" : `${md(end)}までの登録内容では、足りる見込みの日が見つかりません`;
    }
    if (freeHidden()) maskAmounts(res);
  };
  setTimeout(step, 0);
}
// 一文の答え：選んだ払い方でどうなるか ＋ 足りない・注意のときは、ほかの払い方の結果（比べた一覧と必ず同じ判定から作る。12/18 2回目レビュー）
function buyAlt(others){
  return others.find(r => r.level === "ok") || others.find(r => r.level === "warn") || null;
}
function buyAnswer(sel, others){
  const oks = others.filter(r => r.level === "ok").map(r => r.method), warns = others.filter(r => r.level === "warn");
  const left = r => `次の収入まで残り ${fmtYen(r.f1.free)}`;
  let alt = "";
  if (oks.length) alt = `${oks.slice(0, 2).join("か")}${oks.length > 2 ? "など" : ""}なら足りる見込みです。`;
  else if (warns.length) alt = `${warns[0].method}なら払えますが、注意があります（${warns[0].reason}）。`;
  else if (others.length && others.every(r => r.level === "short")) alt = "ほかの払い方でも足りません。";
  else if (others.length) alt = "ほかの払い方は、いまの登録内容では判定できません。";
  if (sel.level === "ok") return `${sel.method}で払っても、次の収入まで足りる見込みです（${left(sel)}）。`;
  // 記録が少ないときは「注意」でも、まず計算できた残りの金額を出す
  if (sel.level === "warn" && sel.fix === "living") return `${sel.method}で払うと、${left(sel)}です。ふだんの生活費はまだ入っていません（記録が少ないため）。`;
  if (sel.level === "short") return `${sel.method}だと足りません（${sel.reason}）。` + alt;
  if (sel.level === "warn") return `${sel.method}だと注意が必要です（${sel.reason}）。` + (oks.length ? alt : "");
  return `${sel.method}だと判定できません（${sel.reason}）。` + alt;
}
$("buyTry").addEventListener("click", () => { buy.pay = $("buyTry").dataset.method; drawBuyPays(); renderBuy(); });
$("buyLiv").addEventListener("click", openLEdit);
$("buyMore").addEventListener("click", () => {
  buy.more = !buy.more;
  $("buyList").querySelectorAll("details.other").forEach(d => d.hidden = !buy.more);
  $("buyMore").textContent = buy.more ? "ほかの払い方を閉じる" : `ほかの払い方と比べる（${$("buyList").querySelectorAll("details.other").length}件）`;
  $("buyMore").setAttribute("aria-expanded", String(buy.more));
});
function openLEdit(){
  const live = dailyLiving();
  $("buyLEdit").hidden = false; $("buyLInp").value = buy.Ledit ? (buy.L || 0).toLocaleString("ja-JP") : live.L != null ? live.L.toLocaleString("ja-JP") : "";
  $("buyLInp").focus();
}
function buyRecord(method, amt, date){
  closeBuy(true);
  setKind("out"); clearAdd();
  pay = method; $("amt").value = amt.toLocaleString("ja-JP"); $("date").value = date;
  renderAddChips(); showTab("tAdd");
  show($("saveMsg"), true, "金額・支払方法・日付を入れました。カテゴリと内容を選んで「記録する」を押すと記録されます（まだ記録していません）。");
}
$("buyOpen").addEventListener("click", openBuy);
$("buyGoBank").addEventListener("click", () => { closeBuy(true); goBank(); });
moneyInput($("buyAmt"));
$("buyAmt").addEventListener("input", buyTyping);
$("buyAmt").addEventListener("blur", buyDone);
$("buyAmt").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("buyAmt").blur(); buyDone(); } });
$("buyBigYes").addEventListener("click", () => { buy.bigOk = buyAmt(); renderBuy(); });
$("buyBigNo").addEventListener("click", () => { $("buyBig").hidden = true; $("buyAmt").focus(); $("buyAmt").select(); });
$("buyToday").addEventListener("click", () => { buyWhen("today"); renderBuy(); });
$("buyTomorrow").addEventListener("click", () => { buyWhen("tomorrow"); renderBuy(); });
$("buyPick").addEventListener("click", () => { buyWhen("pick"); try { $("buyDate").showPicker(); } catch (_) {} });
$("buyDate").addEventListener("change", () => { const v = $("buyDate").value; if (v && (v < todayIso() || farDate(v))) { $("buyDate").value = buy.date; return; } buyWhen("pick", v); renderBuy(); });
moneyInput($("buyLInp"));
$("buyLOk").addEventListener("click", () => { buy.Ledit = true; buy.L = Number(digits($("buyLInp").value)) || 0; $("buyLEdit").hidden = true; renderBuy(); });
$("buyLReset").addEventListener("click", () => { buy.Ledit = false; buy.L = null; $("buyLEdit").hidden = true; renderBuy(); });

function sampleState(){
  let seed = 20261217;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const between = (a, b, step = 10) => Math.round((a + rnd() * (b - a)) / step) * step;
  const pick = a => a[Math.floor(rnd() * a.length)];
  const s = emptyState();
  const prev = state; state = s;   // 計算関数は state を見るので、作る間だけ差し替える
  s.sample = true;
  // サンプルは「IT投資家社長の家計簿」（架空の人物・架空のデータ。発表やお試しで楽しく見られるように）
  const BANK = "プライベートバンク", SAVE = "資産運用口座", PP = "PayPay", CASH = "金庫の現金";
  const BLACK = "ブラックカード", PLAT = "プラチナカード";
  Object.assign(s.settings, {accounts: [BANK, SAVE, PP, CASH], savings: [SAVE], cards: [BLACK, PLAT],
    cats: ["美食", "会食", "お酒", "日用品", "乗り物", "出張", "投資", "AI・テック", "ゴルフ", "邸宅", "スタッフ", "光熱費", "通信費", "保険", "健康", "寄付", "税金", "その他"],
    cardInfo: {[BLACK]: {close: 0, lag: 1, pay: 27, account: BANK}, [PLAT]: {close: 15, lag: 1, pay: 10, account: BANK}}, save: 10000000});
  const today = todayIso(), cur = monthKey(today), first = addMonthKey(cur, -3) + "-01";
  const at = (iso, h) => isoMs(iso) + h * 3600000;
  s.balances.push({id: newId(), date: first, at: at(first, 7), vals: {[BANK]: 120000000, [SAVE]: 2800000000, [PP]: 300000, [CASH]: 8000000}});
  s.incomes.push(
    {id: newId(), name: "役員報酬", amt: 30000000, day: 25, rule: "prev", account: BANK, from: "", to: ""},
    {id: newId(), name: "株の配当", amt: 12000000, day: 10, rule: "next", account: BANK, from: "", to: ""});
  const fx = (cat, name, amt, day, rule, more) => s.fixed.push(Object.assign({id: newId(), cat, name, amt, method: BANK, day, rule, from: "", to: ""}, more || {}));
  const cardFx = (cat, name, amt, more) => s.fixed.push(Object.assign({id: newId(), cat, name, card: BLACK, amt, method: CARD_METHOD, day: null, rule: "keep", from: "", to: ""}, more || {}));
  fx("邸宅", "都心の邸宅の管理費", 850000, 27, "next");
  fx("邸宅", "シリコンバレーの別宅", 980000, 5, "next");
  fx("スタッフ", "秘書のお給料", 700000, 25, "prev");
  fx("スタッフ", "運転手のお給料", 480000, 25, "prev");
  fx("スタッフ", "専属シェフのお給料", 550000, 25, "prev");
  fx("乗り物", "自家用ジェットの格納庫", 1800000, 10, "next");
  fx("保険", "海外出張の保険", 120000, 5, "next");
  fx("健康", "パーソナルトレーナー", 300000, 20, "prev");
  fx("ゴルフ", "ゴルフ会員権の年会費", 1100000, 27, "next", {month: Number(addMonthKey(cur, 2).slice(5))});
  cardFx("AI・テック", "AIサービスの有料プラン（全部入り）", 98000);
  cardFx("AI・テック", "自宅の計算サーバー（クラウド）", 450000, {over: {[addMonthKey(cur, -1)]: 620000, [cur]: 780000}});
  cardFx("光熱費", "電気・ガス", 160000);
  cardFx("通信費", "スマホ", 2980);   // 社長でも自分のスマホは格安プラン（tests が名前と金額を使う）
  cardFx("その他", "経済ニュースの有料版（5紙）", 24500, {to: addMonthKey(cur, 2)});
  const tx = (date, memo, c, amt, p, h = 12, to) => { const r = {id: newId(), date, memo: to ? `${p}→${to}` : memo, cat: c, amt, pay: p, at: at(date, h + rnd())}; if (to) r.to = to; s.tx.push(r); };
  const cardUse = (date, memo, c, amt, card = BLACK) => s.cardUses.push({id: newId(), date, card, amt, cat: c, memo, at: at(date, 13 + rnd() * 8)});
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const wk = dow(d), weekend = wk === 0 || wk === 6;
    // 口座の間の移動：PayPay へのチャージ、金庫への補充、運用口座からの取り崩し（残高がマイナスにならないように）
    const e = estimate(d, at(d, 6.5)).vals;
    if (e[PP] < 100000) tx(d, "PayPayにチャージ", MOVE, Math.ceil((400000 - e[PP]) / 10000) * 10000, BANK, 7, PP);
    if (e[CASH] < 3000000) tx(d, "金庫に札束を補充", MOVE, 10000000, BANK, 7, CASH);
    if (e[BANK] < 40000000) tx(d, "運用口座から取り崩し", MOVE, 100000000, SAVE, 7, BANK);
    // 役員報酬の前日に、プライベートバンクに残った分を運用口座へ
    if (addDays(incomeDate(s.incomes[0], monthKey(d)), -1) === d && e[BANK] > 150000000) tx(d, "余った分を運用へ", MOVE, Math.floor((e[BANK] - 100000000) / 10000000) * 10000000, BANK, 21, SAVE);
    s.incomes.forEach(inc => {
      if (incomeDate(inc, monthKey(d)) !== d) return;
      const amt = inc.name === "役員報酬" ? 30000000 : between(8000000, 16000000, 10000);
      tx(d, inc.name, INCOME, amt, inc.account, 9);
      if (inc.name === "役員報酬") tx(d, "先取りで運用へ", MOVE, 10000000, BANK, 10, SAVE);
    });
    if (!weekend) tx(d, "朝の缶コーヒー（会議の前に）", "美食", 130, PP, 6);
    if (rnd() < 0.4) tx(d, pick(["コンビニのおにぎり", "立ち食いそば", "コンビニのサンドイッチ"]), "美食", between(150, 600), PP, 13);
    if (rnd() < 0.08) tx(d, "ドラッグストア", "日用品", between(800, 3000), PP, 19);
    if (rnd() < 0.08) tx(d, pick(["家電量販店（新しいガジェット）", "書店（未来の本をまとめ買い）"]), "AI・テック", between(5000, 80000, 100), PP, 18);
    if (weekend && rnd() < 0.5) tx(d, pick(["ゴルフのラウンド", "ゴルフ練習場", "ゴルフのコンペ"]), "ゴルフ", between(20000, 300000, 1000), CASH, 8);
    if (rnd() < 0.04) tx(d, pick(["災害支援への寄付", "子どもの教育支援への寄付", "研究者の奨学金への寄付"]), "寄付", between(1000000, 10000000, 100000), BANK, 15);
    if (rnd() < 0.03) tx(d, pick(["AIスタートアップに出資", "ロボット開発の会社に出資", "半導体ベンチャーに出資"]), "投資", between(10000000, 50000000, 1000000), BANK, 16);
    if (!weekend && rnd() < 0.6) cardUse(d, "ハイヤー", "乗り物", between(8000, 30000, 100));
    if (!weekend && rnd() < 0.35) cardUse(d, pick(["料亭で会食", "ステーキハウスで会食", "ホテルのラウンジで朝食会議"]), "会食", between(80000, 400000, 1000));
    if (rnd() < 0.25) {
      const r = rnd();
      if (r < 0.25) cardUse(d, "ネット通販", "日用品", between(20000, 90000), PLAT);
      else if (r < 0.42) cardUse(d, pick(["銀座の寿司", "焼き肉", "ラーメン（並ぶ店）"]), "美食", between(1000, 80000, 100));
      else if (r < 0.55) cardUse(d, pick(["ヴィンテージワイン", "日本酒（蔵元から）"]), "お酒", between(50000, 600000, 1000));
      else if (r < 0.7) cardUse(d, pick(["出張：サンフランシスコ（ファーストクラス）", "出張：ロンドン（ファーストクラス）", "出張：中東（ファーストクラス）", "出張：シンガポール"]), "出張", between(1500000, 4000000, 10000));
      else if (r < 0.82) cardUse(d, pick(["AIロボット（試作品）", "最新のスマホ", "VRゴーグル", "AI用の高性能パソコン"]), "AI・テック", between(100000, 2000000, 1000));
      else if (r < 0.92) cardUse(d, pick(["人間ドック（全部入り）", "マッサージ"]), "健康", between(20000, 300000, 1000));
      else cardUse(d, "", "", between(30000, 120000));
    }
  }
  // 内訳の例：各月はじめのネット通販（プラチナカード）を「日用品」と「AI・テック」に分ける
  const seen = {};
  s.cardUses.forEach(c => {
    const k = monthKey(c.date);
    if (c.memo !== "ネット通販" || seen[k] || c.amt < 30000) return;
    seen[k] = true; c.splits = [{cat: "AI・テック", amt: Math.round(c.amt * 0.4 / 10) * 10, memo: "ケーブル・充電器"}];
  });
  // 引き落とし日が過ぎた請求と、明細が出ている（引き落とし日まで2週間以内の）請求は、確定額を入れたことにする
  s.settings.cards.forEach(card => {
    monthsFrom(addMonthKey(monthKey(first), 1), addMonthKey(cur, 1)).forEach(k => {
      const b = cardBill(card, k);
      if (!b.estimate || daysBetween(today, b.date) > 14) return;
      s.tx.push({id: newId(), date: b.date, memo: `${card}の請求（${Number(k.slice(5))}月）`, cat: CARD_PAY, card, billKey: k, amt: b.estimate, pay: BANK, at: at(addDays(b.date, -14), 20)});
    });
  });
  // 「これ買って大丈夫？」で「残高が古い」とならないよう、3日前の夜に残高を確かめたことにする
  const b3 = addDays(today, -3);
  if (b3 > first) s.balances.push({id: newId(), date: b3, at: at(b3, 23.5), vals: estimate(b3, at(b3, 23.5)).vals});
  s.settings.budgets = {"会食": 4000000, "出張": 8000000, "AI・テック": 3000000, "ゴルフ": 1000000};
  // 予定の支出・収入（仮）の例
  s.temps.push(
    {id: newId(), kind: "out", name: "IT社長仲間との忘年会", amt: 600000, date: addDays(today, 2), pay: BANK},
    {id: newId(), kind: "in", name: "AIカンファレンスの講演料", amt: 1500000, date: addDays(today, 4), pay: BANK},
    {id: newId(), kind: "out", name: "ハワイでゴルフ合宿", amt: 5000000, date: addDays(today, 20), pay: BLACK});
  state = prev;
  return s;
}

/* ---------- はじめて・サンプル ---------- */
// はじめて開いたときは案内のカードだけを出す（12/18 記録の欄や残高の欄まで出ていて、黄色いボタンが4つあった）
function setWelcome(on){ $("welcome").hidden = !on; document.documentElement.classList.toggle("welcomeOnly", !!on); }
function loadSample(){ hideToast(); const d = sampleState(); change(st => replaceState(st, d)); setWelcome(false); renderAll(); showTab("tHome"); showChk("now"); }
$("wSample").addEventListener("click", openSamplePage);
$("wEmpty").addEventListener("click", () => { change(st => replaceState(st, emptyState())); setWelcome(false); renderAll(); openSetup(); });
$("sbStart").addEventListener("click", () => { if (SAMPLE_MODE) { location.href = "./"; return; } $("sbStart").hidden = true; $("sbConfirm").hidden = false; });
$("sbNo").addEventListener("click", () => { $("sbStart").hidden = false; $("sbConfirm").hidden = true; });
$("sbYes").addEventListener("click", () => { change(st => replaceState(st, emptyState())); $("sbStart").hidden = false; $("sbConfirm").hidden = true; renderAll(); showTab("tAdd"); openSetup(); });
/* ---------- ホーム画面に追加・オフライン ---------- */
let installEvt = null;
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("installBtn").hidden = standalone(); });
$("installBtn").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt();
  try { await installEvt.userChoice; } catch (_) {}
  installEvt = null; $("installBtn").hidden = true;
});
window.addEventListener("appinstalled", () => { $("installBtn").hidden = true; $("installHint").textContent = "ホーム画面に追加しました。次からはアイコンから開けます。"; });
if (standalone()) $("installHint").textContent = "ホーム画面から開いています。電波がないところでも使えます。";
// ブラウザがデータを消されにくくする設定（保存の永続化）を許可しているかを、設定に出す
function renderPersist(){
  if (SAMPLE_MODE || !navigator.storage || !navigator.storage.persisted) return;
  navigator.storage.persisted().then(p => {
    $("persistHint").hidden = false;
    $("persistHint").textContent = p ? "このブラウザでは、データを消されにくくする設定になっています（それでも機種変更などに備えて、ときどき書き出してください）。"
      : standalone() ? "ホーム画面のアイコンから開いているので、しばらく開かなくても自動では消えません。機種変更や故障に備えて、ときどき書き出してください。"
      : isIOS() ? "この開き方では、しばらく（7日ほど）開かないとデータが消されることがあります。ホーム画面に追加して、アイコンから開いて使ってください。"
      : "このブラウザには、データを消されにくくする設定を許可してもらえていません。ときどき書き出して保存してください。";
  }).catch(() => {});
}
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

/* ---------- 新しい版のお知らせ ----------
   データは保存したときにもう端末に入っているので「更新」ボタンは要らない。アプリの新しい版が公開されたときだけ、上に知らせる */
const MY_VER = ((document.querySelector('script[src*="app.js"]') || {}).src || "").split("v=")[1] || "";
let updLater = false;
async function checkUpdate(manual){
  if (!/^https?:$/.test(location.protocol)) return;
  try {
    const t = await (await fetch("index.html", {cache: "no-store"})).text();
    const m = t.match(/app\.js\?v=([^"'&]+)/), fresh = m && m[1] !== MY_VER;
    if (fresh && (manual || !updLater)) $("updBar").hidden = false;
    if (manual) toast(fresh ? "新しい版があります。上の「更新する」を押してください。" : "いまの版が最新です。");
  } catch (_) { if (manual) toast("確かめられませんでした。電波のよいところでもう一度試してください。"); }
}
$("updNow").addEventListener("click", () => location.reload());
$("updLater").addEventListener("click", () => { updLater = true; $("updBar").hidden = true; });
$("checkUpd").addEventListener("click", () => checkUpdate(true));
$("verHint").textContent = `アプリの版：${MY_VER ? MY_VER.slice(0, 4) + "/" + Number(MY_VER.slice(4, 6)) + "/" + Number(MY_VER.slice(6, 8)) + (MY_VER.length > 8 ? "-" + MY_VER.slice(8) : "") : "—"}`;
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkUpdate(false); });
setTimeout(() => checkUpdate(false), 4000);

/* ---------- 使い方と大切な注意のページ（設定から開く） ---------- */
const closeGuide = sheet($("guideBg"), $("guideClose"), () => closePage($("guideBg")));
$("openGuide").addEventListener("click", () => openPage($("guideBg")));

/* ---------- データを消されにくくする ----------
   ブラウザに「このサイトのデータは自動で消さないで」とお願いする（対応していない・断られたときは何もしない） */
if (!SAMPLE_MODE && navigator.storage && navigator.storage.persist) navigator.storage.persisted().then(p => { if (!p) navigator.storage.persist(); }).catch(() => {});

/* ---------- ロックと暗号化：画面 ---------- */
const pinOk = v => /^\d{4,8}$/.test(v);
const lkAuto = () => LK.info && LK.info.autoLock != null ? Number(LK.info.autoLock) : 5;
const bioName = () => isIOS() ? "Face ID・Touch ID" : "顔認証・指紋";
function pinField(id, label){
  const l = el("label", "", label), i = el("input");
  i.id = id; i.type = "password"; i.inputMode = "numeric"; i.pattern = "[0-9]*"; i.maxLength = 8; i.autocomplete = "off"; l.htmlFor = id;
  l.appendChild(i); return l;
}
async function pinMatches(pin){ try { await unwrapSecret(LK.info.wraps.pin, pin); return true; } catch (_) { return false; } }
// Face ID・指紋：パスキー（WebAuthn）の PRF 拡張で、端末だけが知っている値を受け取って鍵にする。サーバーは使わない
let bioOk = null;
async function bioAvail(){
  if (bioOk != null) return bioOk;
  try { bioOk = !!(window.PublicKeyCredential && window.isSecureContext && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (_) { bioOk = false; }
  return bioOk;
}
async function bioSecret(w){
  const a = await navigator.credentials.get({publicKey: {challenge: rnd(32), allowCredentials: [{type: "public-key", id: unb64(w.credId)}], userVerification: "required", timeout: 60000,
    extensions: {prf: {eval: {first: unb64(w.prfSalt)}}}}});
  const r = a.getClientExtensionResults().prf;
  if (!r || !r.results || !r.results.first) throw new Error("この端末では使えません");
  return r.results.first;
}
async function bioCreate(){
  const prfSalt = rnd(32);
  const cred = await navigator.credentials.create({publicKey: {rp: {name: "My家計簿"}, user: {id: rnd(16), name: "My家計簿", displayName: "My家計簿"}, challenge: rnd(32),
    pubKeyCredParams: [{type: "public-key", alg: -7}, {type: "public-key", alg: -257}], timeout: 60000,
    authenticatorSelection: {authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred"}, extensions: {prf: {eval: {first: prfSalt}}}}});
  const ext = cred.getClientExtensionResults().prf || {};
  if (!ext.enabled && !(ext.results && ext.results.first)) throw new Error("この端末では使えません");
  const w = {credId: b64(cred.rawId), prfSalt: b64(prfSalt)};
  w.secret = ext.results && ext.results.first ? ext.results.first : await bioSecret(w);
  return w;
}
const bioWrap = (dataKey, b) => hkdf(b.secret).then(k => wrapBy(dataKey, k, {credId: b.credId, prfSalt: b.prfSalt}));
// ロックをオンにする：暗号化して保存 → 読み直してパスコードで開けるか確かめる。だめなら元のまま
async function lkEnable(pin, rec, bio){
  const dataKey = await crypto.subtle.generateKey({name: "AES-GCM", length: 256}, true, ["encrypt", "decrypt"]);
  const wraps = {pin: await wrapSecret(dataKey, pin), recov: await wrapSecret(dataKey, normRec(rec))};
  if (bio) wraps.bio = await bioWrap(dataKey, bio);
  const info = {locked: 1, v: 1, wraps, autoLock: 5};
  const text = JSON.stringify(state), bk = bkGet();
  const enc = await aesEnc(dataKey, text), encB = bk ? await aesEnc(dataKey, JSON.stringify(bk)) : null;
  const prevMain = localStorage.getItem(KEY), prevBk = localStorage.getItem(BACKUP_KEY);
  const putBack = () => { try { if (prevMain != null) localStorage.setItem(KEY, prevMain); if (prevBk != null) localStorage.setItem(BACKUP_KEY, prevBk); } catch (_) {} };
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.assign({}, info, {enc})));
    const back = JSON.parse(localStorage.getItem(KEY));
    if (await aesDec(await unwrapSecret(back.wraps.pin, pin), back.enc) !== text) throw new Error("確かめられません");
    if (encB) localStorage.setItem(BACKUP_KEY, JSON.stringify({locked: 1, enc: encB}));
  } catch (e) { putBack(); throw e; }
  Object.assign(LK, {on: true, key: dataKey, info, saved: text, bk, dirty: false, bkDirty: false});
  try { localStorage.removeItem(LK_FAIL); } catch (_) {}
}
// ロックをオフにする：暗号化しない形で保存 → 読み直して確かめる。だめなら暗号化したまま
async function lkDisable(){
  await lkFlush();
  const text = JSON.stringify(state), bk = LK.bk;
  const prevMain = localStorage.getItem(KEY), prevBk = localStorage.getItem(BACKUP_KEY);
  try {
    localStorage.setItem(KEY, text);
    if (localStorage.getItem(KEY) !== text) throw new Error("確かめられません");
    if (bk) localStorage.setItem(BACKUP_KEY, JSON.stringify(bk)); else localStorage.removeItem(BACKUP_KEY);
  } catch (e) {
    try { localStorage.setItem(KEY, prevMain); if (prevBk != null) localStorage.setItem(BACKUP_KEY, prevBk); } catch (_) {}
    throw e;
  }
  Object.assign(LK, {on: false, key: null, info: null, saved: null, bk: null, dirty: false, bkDirty: false});
}
// 設定の「ロックと暗号化」
let lkUi = null;   // オンにする途中：{step, pin, rec, bio, regen}
function lkButton(box, id, text, fn, cls){
  const x = el("button", "btn " + (cls || "ghost"), text); x.type = "button"; if (id) x.id = id;
  x.addEventListener("click", () => fn(x)); box.appendChild(x); return x;
}
// ボタンの下に入力欄を開く。onYes がエラーの文を返したら、その文を出して閉じない
function lkForm(btn, fields, yesLabel, onYes, note, danger, bioLabel){
  const next = btn.nextElementSibling;
  if (next && next.classList.contains("lkAsk")) { next.remove(); return; }
  document.querySelectorAll("#lockBox .lkAsk").forEach(x => x.remove());
  const f = el("form", "delAsk lkAsk" + (danger ? "" : " soft"));
  if (note) f.appendChild(el("p", "", note));
  fields.forEach(([k, label]) => f.appendChild(pinField("lkf_" + k, label)));
  const msg = el("div", "msg"); msg.hidden = true; f.appendChild(msg);
  const no = el("button", "btn ghost small", "やめる"), yes = el("button", "btn small " + (danger ? "danger solid" : "primary"), yesLabel);
  no.type = "button"; yes.type = "submit";
  const bio = bioLabel ? el("button", "btn ghost", bioLabel) : null;
  if (bio) { bio.type = "submit"; bio.id = "lkChgBio"; }
  no.addEventListener("click", () => f.remove());
  f.addEventListener("submit", async e => {
    e.preventDefault(); yes.disabled = true;
    if (bio) bio.disabled = true;
    const v = {}; fields.forEach(([k]) => v[k] = f.querySelector("#lkf_" + k).value);
    let err = null;
    try { err = await onYes(v, !!bio && e.submitter === bio, f); } catch (_) { err = "できませんでした。もう一度お試しください（データはそのままです）。"; }
    yes.disabled = false;
    if (bio) bio.disabled = false;
    if (err) show(msg, false, err); else f.remove();
  });
  const bt = el("div", "btns"); bt.append(no, yes); if (bio) bt.appendChild(bio); f.appendChild(bt);
  btn.after(f); f.querySelector("input").focus();
}
function renderLock(){
  const box = $("lockBox"); box.textContent = "";
  if (SAMPLE_MODE) { box.appendChild(el("p", "hint", "サンプルではロックは使えません（自分の家計簿では、ここからオンにできます）。")); return; }
  if (lkUi) return drawLkSetup(box);
  if (!LK.on) {
    box.append(el("p", "lkState", "ロックはオフです"),
      el("p", "hint", `オンにすると、開くたびにパスコード（または${bioName()}）が必要になり、データは暗号化してこの端末に保存します。パスコードと復旧コードの両方を忘れると、データは二度と開けません（作った人にも開けません）。`));
    lkButton(box, "lkOnBtn", "ロックをオンにする", () => { lkUi = {step: 1}; renderLock(); $("lkf1").focus(); });
    return;
  }
  box.append(el("p", "lkState on", "ロックはオンです"),
    el("p", "hint", "データは暗号化して保存しています。ほかのアプリに切り替えたり画面を消したりして、下の時間がたつと自動でロックします。"));
  const seg = el("div", "seg"); seg.setAttribute("role", "group"); seg.setAttribute("aria-label", "自動でロックするまでの時間");
  [[0, "すぐ"], [1, "1分"], [5, "5分"], [15, "15分"]].forEach(([m, t]) => {
    const x = el("button", "", t); x.type = "button"; x.dataset.min = m; x.setAttribute("aria-pressed", String(lkAuto() === m));
    x.addEventListener("click", async () => { LK.info.autoLock = m; LK.dirty = true; await lkFlush(); renderLock(); });
    seg.appendChild(x);
  });
  box.append(el("p", "hint", "自動でロックするまでの時間"), seg);
  lkButton(box, "lkNow", "今すぐロックする", () => lockNow());
  lkButton(box, "lkChg", "パスコードを変える", x => lkForm(x, [["cur", "今のパスコード"], ["n1", "新しいパスコード（数字4〜8桁）"], ["n2", "もう一度"]], "変える", async (v, useBio, form) => {
    if (!pinOk(v.n1)) return "新しいパスコードは数字4〜8桁にしてください。";
    if (v.n1 !== v.n2) return "2つの新しいパスコードが同じではありません。";
    const key = LK.key, wraps = LK.info.wraps, previous = wraps.pin, registeredBio = wraps.bio;
    let verifiedKey = key;
    if (useBio) {
      try { verifiedKey = await lkBioKey(registeredBio); }
      catch (_) { return `${bioName()}で確認できませんでした。もう一度試すか、今のパスコードを入力してください。`; }
    } else if (!await pinMatches(v.cur)) return "今のパスコードが違います。";
    const next = await wrapSecret(verifiedKey, v.n1);
    if (!form.isConnected || form.closest("[hidden]") || LK.key !== key || LK.info.wraps !== wraps ||
        wraps.pin !== previous || (useBio && wraps.bio !== registeredBio)) return;
    wraps.pin = next; LK.dirty = true; await lkFlush();
    if (saveFailed) {
      wraps.pin = previous;
      return "新しいパスコードを保存できませんでした。もう一度お試しください。";
    }
    toast("パスコードを変えました。");
  }, "新しいパスコードは6桁以上がおすすめです。", false, LK.info.wraps.bio ? `${bioName()}で確認して変える` : ""));
  const bioSlot = el("div"); bioSlot.style.display = "contents"; box.appendChild(bioSlot);
  lkButton(box, "lkRecNew", "復旧コードを作り直す", x => lkForm(x, [["cur", "今のパスコード"]], "作り直す", async v => {
    if (!await pinMatches(v.cur)) return "今のパスコードが違います。";
    lkUi = {step: 2, regen: true, rec: newRecovery()}; renderLock(); $("lockBox").scrollIntoView({block: "start", behavior: "smooth"});
  }, "新しい復旧コードを表示します。メモしたあと、前の復旧コードは使えなくなります。"));
  lkButton(box, "lkOff", "ロックをオフにする", x => lkForm(x, [["cur", "今のパスコード"]], "ロックをオフにする", async v => {
    if (!await pinMatches(v.cur)) return "今のパスコードが違います。";
    await lkDisable(); renderLock(); toast("ロックをオフにしました。データは暗号化しない形で保存しています。");
  }, "オフにすると、開くときにパスコードが要らなくなり、データは暗号化しない形でこの端末に保存します。", true), "danger");
  // Face ID・指紋
  if (LK.info.wraps.bio) {
    lkButton(bioSlot, "lkBioOff", `${bioName()}で開くのをやめる`, async () => {
      delete LK.info.wraps.bio; LK.dirty = true; await lkFlush(); renderLock(); toast(`${bioName()}で開くのをやめました。パスコードで開きます。`);
    });
  } else bioAvail().then(okb => {
    if (!okb) return;
    lkButton(bioSlot, "lkBioOn", `${bioName()}でも開けるようにする`, async x => {
      x.disabled = true;
      try { LK.info.wraps.bio = await bioWrap(LK.key, await bioCreate()); LK.dirty = true; await lkFlush(); renderLock(); toast(`${bioName()}でも開けるようにしました。`); }
      catch (_) { x.disabled = false; toast(`${bioName()}を使えませんでした（この端末・ブラウザが対応していないか、取り消されました）。パスコードで開けます。`); }
    });
  });
}
function drawLkSetup(box){
  const u = lkUi, msg = el("div", "msg"); msg.hidden = true;
  const cancel = () => { lkUi = null; renderLock(); };
  const row = (noLabel, yesLabel, onYes) => {
    const no = el("button", "btn ghost small", noLabel), yes = el("button", "btn primary small", yesLabel);
    no.type = yes.type = "button"; no.addEventListener("click", cancel);
    yes.addEventListener("click", async () => { yes.disabled = true; try { await onYes(yes); } finally { yes.disabled = false; } });
    const bt = el("div", "btns"); bt.append(no, yes); box.append(msg, bt); return yes;
  };
  const err = t => show(msg, false, t);
  async function finish(){
    try { await lkEnable(u.pin, u.rec, u.bio); }
    catch (_) { err("ロックをオンにできませんでした（データはそのままです）。空き容量を確かめて、もう一度お試しください。"); return; }
    lkUi = null; renderLock(); toast("ロックをオンにしました。次に開くときからパスコードが必要です。");
  }
  if (u.step === 1) {
    box.append(el("p", "lkState", "1/3 パスコードを決める"),
      pinField("lkf1", "パスコード（数字4〜8桁）"), pinField("lkf2", "もう一度"), el("p", "hint", "6桁以上がおすすめです。誕生日など、ほかの人がわかる番号は避けてください。"));
    row("やめる", "次へ", () => {
      const a = $("lkf1").value, b = $("lkf2").value;
      if (!pinOk(a)) return err("パスコードは数字4〜8桁にしてください。");
      if (a !== b) return err("2つのパスコードが同じではありません。");
      u.pin = a; u.rec = newRecovery(); u.step = 2; renderLock();
    });
  } else if (u.step === 2) {
    box.append(el("p", "lkState", u.regen ? "新しい復旧コード" : "2/3 復旧コードをメモする"),
      el("p", "hint", "パスコードを忘れて決め直すときに必要です。表示するのは今だけなので、このスマホ以外の場所（紙・パスワード管理アプリなど）にメモしてください。"),
      el("p", "lkWarn", "パスコードと復旧コードの両方がわからなくなると、データは二度と開けません。"));
    const code = el("div", "lkCode num", u.rec); code.id = "lkRecCode"; box.appendChild(code);
    lkButton(box, "lkCopy", "コピーする", () => {
      if (navigator.clipboard) navigator.clipboard.writeText(u.rec).then(() => toast("コピーしました。メモ帳などに貼り付けて保存してください。"), () => toast("コピーできませんでした。書き写してください。"));
    }, "ghost small");
    const l = el("label", "", "確かめのため、復旧コードの最後の4文字を入れてください"), i = el("input");
    i.id = "lkLast4"; i.autocomplete = "off"; i.autocapitalize = "characters"; i.spellcheck = false; i.maxLength = 4; l.htmlFor = "lkLast4"; l.appendChild(i); box.appendChild(l);
    const yes = row("やめる", "メモしました", async () => {
      if (normRec(i.value) !== normRec(u.rec).slice(-4)) return err("最後の4文字が違います。メモした復旧コードを見て入れてください。");
      if (u.regen) {
        LK.info.wraps.recov = await wrapSecret(LK.key, normRec(u.rec)); LK.dirty = true; await lkFlush();
        lkUi = null; renderLock(); toast("復旧コードを作り直しました。前の復旧コードはもう使えません。"); return;
      }
      if (await bioAvail()) { u.step = 3; renderLock(); } else await finish();
    });
    yes.id = "lkMemo";
  } else {
    box.append(el("p", "lkState", `3/3 ${bioName()}`), el("p", "hint", `${bioName()}でも開けるようにしますか？ あとから設定で変えられます。使えないときは、いつでもパスコードで開けます。`));
    const no = el("button", "btn ghost small", "使わない"), yes = el("button", "btn primary small", "使う");
    no.type = yes.type = "button"; no.id = "lkBioNo"; yes.id = "lkBioYes";
    no.addEventListener("click", async () => { no.disabled = yes.disabled = true; u.bio = null; await finish(); });
    yes.addEventListener("click", async () => {
      no.disabled = yes.disabled = true;
      try { u.bio = await bioCreate(); } catch (_) { u.bio = null; no.disabled = yes.disabled = false; return err(`${bioName()}を使えませんでした（この端末・ブラウザが対応していないか、取り消されました）。「使わない」を押すと、パスコードだけでオンにします。`); }
      await finish();
    });
    const bt = el("div", "btns"); bt.append(no, yes); box.append(msg, bt);
  }
}
// ロック画面
function lkFailGet(){ try { return JSON.parse(localStorage.getItem(LK_FAIL) || "{}") || {}; } catch (_) { return {}; } }
function lkFailAdd(){
  const f = lkFailGet(); f.n = (f.n || 0) + 1;
  // 5回まちがえたら30秒待つ。そのあとも、まちがえるたびに倍にする（最大5分）。データは消さない
  if (f.n >= 5) f.until = Date.now() + Math.min(300, 30 * 2 ** (f.n - 5)) * 1000;
  try { localStorage.setItem(LK_FAIL, JSON.stringify(f)); } catch (_) {}
  return f;
}
const lkWait = () => Math.max(0, Math.ceil(((lkFailGet().until || 0) - Date.now()) / 1000));
function lkErr(text){ if (text) show($("lkErr"), false, text); else $("lkErr").hidden = true; }
let lkTimer = null;
function lkTick(){
  clearInterval(lkTimer);
  const go = () => {
    const w = lkWait(); $("lkGo").disabled = $("lkRecGo").disabled = w > 0;
    if (w > 0) lkErr(`何度かまちがえたので、${w >= 60 ? Math.floor(w / 60) + "分" + (w % 60 ? (w % 60) + "秒" : "") : w + "秒"}待ってからもう一度入れてください。データは消えません。`);
    else { clearInterval(lkTimer); if (lkFailGet().until && !$("lkErr").hidden && /待って/.test($("lkErr").textContent)) lkErr(""); }
  };
  go(); if (lkWait() > 0) lkTimer = setInterval(go, 1000);
}
function lkWrong(what){
  const f = lkFailAdd();
  if (f.n >= 5) lkTick(); else lkErr(`${what}が違います。${f.n >= 3 ? `あと${5 - f.n}回まちがえると、しばらく待つことになります。` : ""}`);
}
function showLock(){
  $("lockScr").hidden = false; document.body.classList.add("lkShown");
  const bio = !!(LK.info.wraps && LK.info.wraps.bio);
  $("lkBio").hidden = !bio; $("lkBio").textContent = bioName() + "で開く";
  lkTick();
  if (bio) lkBioTry(); else setTimeout(() => $("lkPin").focus(), 50);
}
async function lkOpen(k){
  let text;
  try { text = await aesDec(k, JSON.parse(localStorage.getItem(KEY)).enc); } catch (_) { lkErr("データを開けませんでした。"); return false; }
  LK.key = k; LK.saved = text;
  try {
    const b = JSON.parse(localStorage.getItem(BACKUP_KEY) || "null");
    if (b && b.locked) LK.bk = JSON.parse(await aesDec(k, b.enc));
    else if (b) { LK.bk = b; LK.bkDirty = true; }   // 暗号化されていない保管データがあれば、暗号化し直す
  } catch (_) {}
  let data = null;
  try { data = JSON.parse(text); if (data && data.version !== VERSION) keepBackup(text, "update"); } catch (_) { keepBackup(text, "broken"); }
  try { localStorage.removeItem(LK_FAIL); } catch (_) {}
  lkErr(""); $("lockScr").hidden = true; document.body.classList.remove("lkShown");
  start(normalize(data || {}));
  if (LK.bkDirty) lkFlush();
  return true;
}
async function lkBioKey(wrap){
  return unwrapBy(wrap, await hkdf(await bioSecret(wrap)));
}
async function lkBioTry(){
  try { await lkOpen(await lkBioKey(LK.info.wraps.bio)); }
  catch (_) { $("lkPin").focus(); }
}
$("lkBio").addEventListener("click", lkBioTry);
$("lkForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (lkWait()) return lkTick();
  const pin = $("lkPin").value; if (!pin) return;
  $("lkGo").disabled = true;
  let k = null; try { k = await unwrapSecret(LK.info.wraps.pin, pin); } catch (_) {}
  $("lkGo").disabled = false; $("lkPin").value = "";
  if (!k) { lkWrong("パスコード"); $("lkPin").focus(); return; }
  await lkOpen(k);
});
const lkRecMode = on => {
  $("lkForm").hidden = on; $("lkForgot").hidden = on; $("lkRecForm").hidden = !on;
  $("lkBio").hidden = on || !(LK.info.wraps && LK.info.wraps.bio); lkErr(""); lkTick();
  (on ? $("lkRec") : $("lkPin")).focus();
};
$("lkForgot").addEventListener("click", () => lkRecMode(true));
$("lkRecBack").addEventListener("click", () => lkRecMode(false));
$("lkRecForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (lkWait()) return lkTick();
  const a = $("lkNew1").value, b = $("lkNew2").value;
  if (!pinOk(a)) return lkErr("新しいパスコードは数字4〜8桁にしてください。");
  if (a !== b) return lkErr("2つの新しいパスコードが同じではありません。");
  $("lkRecGo").disabled = true;
  let k = null; try { k = await unwrapSecret(LK.info.wraps.recov, normRec($("lkRec").value)); } catch (_) {}
  $("lkRecGo").disabled = false;
  if (!k) return lkWrong("復旧コード");
  LK.info.wraps.pin = await wrapSecret(k, a);
  if (await lkOpen(k)) { LK.dirty = true; await lkFlush(); toast("新しいパスコードにしました。復旧コードはそのまま使えます。"); }
});
// 自動ロック：ほかのアプリに切り替えて、決めた時間がたってから戻ったらロックする（画面とメモリの鍵を捨てるため、開き直す）
let lkHiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (!LK.on || !LK.key) return;
  if (document.hidden) { lkHiddenAt = Date.now(); $("lkCover").hidden = false; lkFlush(); return; }
  if (Date.now() - lkHiddenAt >= lkAuto() * 60000) lockNow(); else $("lkCover").hidden = true;
});
window.addEventListener("pagehide", () => { if (LK.on && LK.key) lkFlush(); });
async function lockNow(){
  $("lkCover").hidden = false;
  await lkFlush();
  LK.key = null; location.reload();
}

/* ---------- 起動 ---------- */
/* ---------- 不具合・改善案を送る（Googleフォーム） ----------
   利用者が内容を見て「送る」を押したときだけ、この画面の内容をフォームに送る。家計簿のデータは入れない。
   エラーが起きたときも自動では送らず、「報告する」を出すだけ */
// フォームの formResponse と各欄の entry.番号。kinds はフォームの「内容の種類」の選択肢の文字（other は「その他:」の自由記入）。
// error の欄がないフォームでは、エラーの内容を「内容」の後ろに付けて送る
const FEEDBACK = {url: "https://docs.google.com/forms/d/e/1FAIpQLSc-N8ugQTuurq0QwCUjIZq_1sFwv7bN0gW01ISn-WlAYDI5VQ/formResponse", kind: "entry.61083132", text: "entry.404559942", device: "entry.1853622942", error: "", kinds: {fbBug: "不具合・エラー", fbIdea: "改善案", fbOther: {other: "その他"}}};
const fbReady = () => !!(FEEDBACK.url && FEEDBACK.kind && FEEDBACK.text);
const FB_KINDS = {fbBug: "不具合", fbIdea: "改善案", fbOther: "その他"};
let fbKind = "fbBug", fbLastErr = null, fbErrShown = false, fbSentAt = 0;
// 起きたエラーを覚えておく（このアプリのファイルで起きたものだけ。場所の URL はアプリの中の場所だけにする）
function fbNoteError(msg, stack){
  const origin = location.origin + location.pathname.replace(/[^/]*$/, "");
  const clip = t => String(t || "").split(origin).join("").split(location.origin).join("").slice(0, 900);
  fbLastErr = {msg: clip(msg).slice(0, 300), stack: clip(stack).split("\n").slice(0, 5).join("\n"), at: new Date().toISOString().slice(0, 16).replace("T", " ")};
  if (!fbReady() || fbErrShown || !state) return;
  fbErrShown = true;   // 1回開いている間に何度も出さない
  toast("アプリで問題が起きました。よければ内容を知らせてください。", null, ["報告する", () => openFeedback("fbBug")]);
}
window.addEventListener("error", e => {
  if (e.filename && !e.filename.startsWith(location.origin)) return;   // 拡張機能などほかのもののエラーは数えない
  fbNoteError(e.message, e.error && e.error.stack || `${e.filename || ""}:${e.lineno || ""}:${e.colno || ""}`);
});
window.addEventListener("unhandledrejection", e => {
  const r = e.reason, st = r && r.stack || "";
  if (st && !st.includes(location.origin)) return;
  fbNoteError(r && r.message || String(r), st);
});
function fbDevice(){
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  return [`アプリの版：${MY_VER || "—"}`, `端末・ブラウザ：${navigator.userAgent}`, `画面：${innerWidth}×${innerHeight}`,
    `開き方：${standalone ? "ホーム画面から" : "ブラウザで"}`, `ロック：${LK.on ? "オン" : "オフ"}`, SAMPLE_MODE ? "サンプルのページ" : ""].filter(Boolean).join("\n");
}
function fbFields(){
  const text = $("fbText").value.trim();
  const dev = $("fbDev").checked ? fbDevice() : "";
  const err = fbLastErr && $("fbErrCk").checked && !$("fbErrRow").hidden ? `${fbLastErr.at}\n${fbLastErr.msg}\n${fbLastErr.stack}`.trim() : "";
  const kv = (FEEDBACK.kinds || {})[fbKind];
  return {kind: kv && typeof kv === "object" ? kv.other : kv || FB_KINDS[fbKind], text, dev, err};
}
function renderFb(){
  Object.keys(FB_KINDS).forEach(id => $(id).setAttribute("aria-pressed", String(id === fbKind)));
  $("fbErrRow").hidden = !fbLastErr;
  const f = fbFields();
  $("fbPrev").textContent = `種類：${f.kind}\n\n内容：\n${f.text || "（まだ書いていません）"}` + (f.dev ? `\n\n端末の情報：\n${f.dev}` : "") + (f.err ? `\n\nエラーの内容：\n${f.err}` : "");
}
function openFeedback(kind){
  if (!fbReady()) return;
  if (kind) fbKind = kind;
  $("fbMsg").hidden = true; $("fbGo").disabled = false;
  renderFb(); openSheet($("fbBg"));
  setTimeout(() => $("fbText").focus({preventScroll: true}), 60);
}
const closeFb = sheet($("fbBg"), $("fbClose"));
Object.keys(FB_KINDS).forEach(id => $(id).addEventListener("click", () => { fbKind = id; renderFb(); }));
["fbText", "fbDev", "fbErrCk"].forEach(id => $(id).addEventListener("input", renderFb));
$("openFb").addEventListener("click", () => openFeedback(""));
$("fbGo").addEventListener("click", async () => {
  const f = fbFields();
  if (!f.text && !f.err) { show($("fbMsg"), false, "内容を書いてください。"); $("fbText").focus(); return; }
  if (Date.now() - fbSentAt < 30000) { show($("fbMsg"), false, "さきほど送ったばかりです。少し待ってから送ってください。"); return; }
  if (navigator.onLine === false) { show($("fbMsg"), false, "インターネットにつながっていません。電波のあるところで送ってください。書いた内容はそのまま残っています。"); return; }
  const body = new URLSearchParams();
  const kv = (FEEDBACK.kinds || {})[fbKind] || f.kind;
  if (kv && typeof kv === "object") { body.set(FEEDBACK.kind, "__other_option__"); body.set(FEEDBACK.kind + ".other_option_response", kv.other); }
  else body.set(FEEDBACK.kind, kv);
  const text = f.text || "（エラーの報告）";
  body.set(FEEDBACK.text, FEEDBACK.error || !f.err ? text : `${text}\n\n【エラーの内容】\n${f.err}`);
  if (FEEDBACK.device) body.set(FEEDBACK.device, f.dev || "（添えない）");
  if (FEEDBACK.error) body.set(FEEDBACK.error, f.err || "なし");
  $("fbGo").disabled = true;
  try {
    // Googleフォームは別のサイトなので、結果は読めない（no-cors）。送れたかどうかは通信が終わったかで判断する
    await fetch(FEEDBACK.url, {method: "POST", mode: "no-cors", body});
    fbSentAt = Date.now();
    $("fbText").value = ""; if (f.err) fbLastErr = null;
    closeFb(true);
    toast("送りました。ありがとうございます。");
  } catch (_) {
    show($("fbMsg"), false, "送れませんでした。電波のよいところで、もう一度お試しください。書いた内容はそのまま残っています。");
  } finally { $("fbGo").disabled = false; }
});
$("openFb").hidden = $("gFb").hidden = !fbReady();

function renderAll(){
  $("sampleBar").hidden = !state.sample;
  $("setupBar").hidden = SAMPLE_MODE || !S().setupLater || state.balances.length > 0;
  renderFav(); renderAddChips(); renderBankInputs(); maskAdd(); renderTx(); renderPlanCal(); renderBills(); renderFixed(); renderIncomes(); renderTemps(); renderHome(); renderLook(); renderBackup(); renderMiss(); renderMoveAsk(); renderResume(); renderTabPos();
  renderSetLists(); if (!$("setBg").hidden) renderSetMenu();
}
// 上のお知らせの帯は一度に1つだけ（12/18 2回目レビュー：3つ重なって画面が埋まった）。サンプルの帯は別
const BANNERS = ["updBar", "resumeBar", "setupBar", "moveBar", "missBar", "a2hsBar", "backupBar"];
function oneBanner(){
  let shown = false;
  // 保存できなくなったお知らせは何より先に出す
  const fail = $("backupBar") && /保存できなく/.test($("backupText").textContent);
  (fail ? ["backupBar", ...BANNERS.filter(x => x !== "backupBar")] : BANNERS).forEach(id => { const b = $(id); if (!b) return; const wait = !b.hidden && shown; b.classList.toggle("wait", wait); if (!b.hidden) shown = true; });
}
const bannerObs = new MutationObserver(oneBanner);
BANNERS.forEach(id => $(id) && bannerObs.observe($(id), {attributes: true, attributeFilter: ["hidden"]}));
bannerObs.observe($("backupText"), {childList: true, characterData: true, subtree: true});
function start(loaded){
  state = loaded;
  if (SAMPLE_MODE) state = normalize(sampleState());
  const firstVisit = !state;
  if (!state) state = emptyState();
  if (SAMPLE_MODE) {
    $("sampleBar").classList.add("slim");
    $("sampleBar").querySelector("span").textContent = "サンプル（架空のIT投資家社長の家計簿）・操作は保存されません";
    $("sbStart").className = "link"; $("sbStart").textContent = "自分の家計簿へ ›";
    document.title = "サンプル｜" + document.title;
  }
  setWelcome(firstVisit);
  $("date").value = todayIso();
  setKind("out");
  renderAll();
  // サンプルは、このアプリでわかること（使えるお金）から見せる
  if (SAMPLE_MODE) { showTab("tHome"); showChk("now"); }
  if (!firstVisit && !state.sample && !hasData() && !S().setupLater) openSetup();
}
/* ---------- 開く前の確認 ----------
   ① このブラウザに保存できるかを、始める前に試す（「すべての Cookie をブロック」・古いプライベートモード・空きがない など）。
      保存できず、読めるデータもないときは、入力させる前に理由と直し方を出して止める（入れた内容が消えるのを防ぐ）。
   ② LINE・Instagram・X などアプリの中のブラウザで開いたときは、ホーム画面に追加できず消えやすいので、Safari・Chrome で開くように案内する。
      X の iPhone 版は中のブラウザが Safari と同じ名乗りで見分けられないため、X に載せるリンクには ?from=x を付けてもらい、それで見分ける */
function storageOk(){
  try {
    const k = "kakeibo-probe";
    localStorage.setItem(k, "1");
    const ok = localStorage.getItem(k) === "1";
    localStorage.removeItem(k);
    return ok;
  } catch (_) { return false; }
}
const IN_APPS = [["LINE", /\bLine\//i], ["Instagram", /\bInstagram/i], ["Threads", /\bBarcelona/i], ["Facebook", /\bFBAN|\bFBAV|\bFB_IAB|\bFBIOS/i],
  ["X", /\bTwitter/i], ["TikTok", /musical_ly|Bytedance|\bTikTok/i], ["Google アプリ", /\bGSA\//], ["Yahoo! JAPAN アプリ", /\bYJApp/i]];
function inAppName(ua){
  ua = ua || navigator.userAgent;
  const hit = IN_APPS.find(([, re]) => re.test(ua));
  if (hit) return hit[0];
  if (/Android/.test(ua) && /; wv\)/.test(ua)) return "アプリ";   // Android のアプリの中のブラウザ（WebView）
  return "";
}
// X に載せたリンク（?from=x）から開いたか。1回だけ使い、アドレスからは消す（Safari で開き直したときに出さない）
const FROM = (new URLSearchParams(location.search).get("from") || "").toLowerCase();
if (FROM) {
  try { const u = new URL(location.href); u.searchParams.delete("from"); history.replaceState(null, "", u.pathname + u.search + u.hash); } catch (_) {}
}
const plainUrl = () => location.origin + location.pathname;
function showGate(kind, app, onStay){
  const isLine = app === "LINE", ios = isIOS();
  const how = [];
  if (kind === "inapp") {
    $("gateH").textContent = app === "X?" ? "X のアプリから開きましたか？" : (app === "アプリ" ? "アプリの中のブラウザ" : `${app} の中`) + "で開いています";
    $("gateLead").textContent = (app === "X?" ? "X のアプリの中のブラウザ（画面の下に Safari のマークがある画面）で開いているときは、" : "アプリの中のブラウザでは、")
      + "ホーム画面に追加できず、入れたデータも消えやすくなります。" + (ios ? "Safari" : "Chrome") + " で開いて使ってください。";
    if (isLine) how.push("下の「ブラウザで開く」を押してください。");
    else if (app === "X?") how.push(ios ? "画面の右下にある Safari のマーク（コンパス）を押すと、Safari で開けます。" : "右上のメニュー（点が3つ）から「ブラウザで開く」を選んでください。", "すでに Safari・Chrome で開いているなら、「このまま使う」を押してください。");
    else how.push(`右上や右下の「…」・共有のマークから「${ios ? "Safari で開く" : "ブラウザで開く"}」を選んでください。`, "見つからないときは、下のボタンでアドレスをコピーして、" + (ios ? "Safari" : "Chrome") + " に貼り付けて開いてください。");
    how.push("ここですでに記録しているなら、「このまま使う」→ 設定 →「データ・引っ越し」で書き出して、開き直したほうで読み込むと移せます。");
    $("gateExt").hidden = !isLine;
    if (isLine) $("gateExt").href = plainUrl() + "?openExternalBrowser=1";
    $("gateCopy").hidden = isLine || app === "X?";
    $("gateRetry").hidden = true;
    $("gateStay").hidden = !onStay;
    $("gateStay").textContent = app === "X?" ? "このまま使う" : "このまま使う（おすすめしません）";
  } else {
    $("gateH").textContent = "この開き方では保存できません";
    $("gateLead").textContent = "このブラウザは、サイトにデータを保存できない設定になっています。このまま使うと、入れた内容は閉じたときに消えてしまうので、先に設定を直してください。";
    how.push(ios ? "iPhone：「設定」→「アプリ」→「Safari」で「すべての Cookie をブロック」をオフにする（iOS 17 以前は「設定」→「Safari」）。"
      : "Chrome：右上のメニュー（点が3つ）→「設定」→「サイトの設定」→「Cookie とサイトデータ」で、サイトがデータを保存できるようにする。",
      "プライベートブラウズ（シークレットモード）なら、ふつうのタブで開き直す。",
      "端末の空き容量が少ないなら、空きを作る。");
    $("gateExt").hidden = true; $("gateCopy").hidden = true; $("gateStay").hidden = true;
    $("gateRetry").hidden = false;
  }
  const box = $("gateHow"); box.textContent = "";
  const ol = document.createElement(kind === "inapp" ? "ul" : "ol");
  how.forEach(t => { const li = document.createElement("li"); li.textContent = t; ol.appendChild(li); });
  const b = document.createElement("b"); b.textContent = kind === "inapp" ? "開きかた" : "直しかた";
  box.append(b, ol);
  $("gateCopied").hidden = true;
  $("gateScr").hidden = false; document.body.classList.add("lkShown");
  $("gateStay").onclick = () => {
    $("gateScr").hidden = true; document.body.classList.remove("lkShown");
    try { sessionStorage.setItem("kakeibo-gate", "stay"); } catch (_) {}
    onStay();
  };
}
$("gateRetry").addEventListener("click", () => location.reload());
$("gateCopy").addEventListener("click", async () => {
  const url = plainUrl();
  try { await navigator.clipboard.writeText(url); }
  catch (_) {
    const t = document.createElement("textarea"); t.value = url; t.setAttribute("readonly", ""); t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select(); try { document.execCommand("copy"); } catch (_) {} t.remove();
  }
  $("gateCopied").hidden = false;
});
function boot(){
  const loaded = load();
  // ロックがオンなら、パスコード（Face ID）で開くまで家計簿は表示しない
  if (loaded === "locked") { state = emptyState(); showLock(); }
  else start(loaded);
  // 読めるデータはあるが、保存できなくなっている（空きがない など）：見られるようにしたまま、保存できないことを知らせる
  if (loaded && !storageOk()) { saveFailed = true; alertBar("この端末に保存できなくなっています。新しい記録は保存されません。空き容量を確かめ、データは「書き出す」で残してください。"); }
}
function gateCheck(){
  if (SAMPLE_MODE) { start(null); return; }
  const stayed = (() => { try { return sessionStorage.getItem("kakeibo-gate") === "stay"; } catch (_) { return false; } })();
  const app = standalone() ? "" : inAppName() || (FROM === "x" ? "X?" : "");
  let hasSaved = false;
  try { hasSaved = !!localStorage.getItem(KEY); } catch (_) {}
  if (!storageOk() && !hasSaved) {
    // 保存できない。アプリの中のブラウザが原因のことが多いので、そのときは開き直す案内を先に出す
    state = emptyState();
    if (app) showGate("inapp", app, null); else showGate("nostore");
    return;
  }
  if (app && !stayed) { state = emptyState(); showGate("inapp", app, boot); return; }
  boot();
}
gateCheck();
