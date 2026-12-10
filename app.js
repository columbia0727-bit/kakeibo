"use strict";
/*
 * 家計簿 ― 次の収入まで使えるお金がわかる家計簿
 * データはすべて localStorage（この端末のブラウザ）に保存する。サーバーには何も送らない。
 *
 * データの形（state）
 *   settings : 口座・カテゴリ・カード・カードの引き落とし日/口座・次の収入日/予定額・先取り貯金
 *   tx       : 記録 {id, date:"YYYY-MM-DD", memo, cat, amt, pay, at:記録した時刻(ms)}
 *              cat が「収入」なら入金、「カード払い」ならカードの請求額（確定）、それ以外は支出
 *   cardUses : カードの利用 {id, date, card, amt, cat, memo, splits?}  → 翌月の引き落とし日に請求
 *              splits：内訳 [{cat, amt, memo}]。内訳の合計より amt が大きければ、残りは cat のカテゴリに入る
 *   fixed    : 毎月の固定費 {id, cat, name, amt, method:口座名 or "カード", day, rule:"keep"|"next"}
 *   balances : 残高の記録 {id, date, at, vals:{口座名: 金額}}
 */

const KEY = "kakeibo-v1";
const INCOME = "収入", CARD_PAY = "カード払い", CARD_METHOD = "カード", CARD_OTHER = "カード（未分類）";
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
function digits(v){ return String(v || "").replace(/[^0-9]/g, ""); }
function fmtYen(n){ return (n < 0 ? "-¥" : "¥") + Math.abs(Math.round(n)).toLocaleString("ja-JP"); }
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
// 銀行の休みなら次の営業日へ。月をまたぐときは前の営業日にする（「次の平日（月内）」）
function adjustWeekday(iso, rule){
  if (rule !== "next") return iso;
  let d = iso;
  while (isBankHoliday(d)) d = addDays(d, 1);
  if (monthKey(d) === monthKey(iso)) return d;
  d = iso;
  while (isBankHoliday(d)) d = addDays(d, -1);
  return d;
}

/* ---------- 保存 ---------- */
function emptyState(){
  return {version: 1, sample: false,
    settings: {accounts: ["メイン銀行", "PayPay", "現金"], cats: DEFAULT_CATS.slice(), cards: ["クレジットカード"], cardPayDay: 27, cardAccount: "メイン銀行", nextDate: "", nextAmt: 0, save: 0},
    tx: [], cardUses: [], fixed: [], balances: []};
}
let state = null;
function load(){
  try { const raw = localStorage.getItem(KEY); if (raw) return normalize(JSON.parse(raw)); } catch (_) {}
  return null;
}
function normalize(s){
  const e = emptyState();
  s = s && typeof s === "object" ? s : {};
  return {version: 1, sample: !!s.sample, settings: Object.assign(e.settings, s.settings || {}),
    tx: Array.isArray(s.tx) ? s.tx : [], cardUses: Array.isArray(s.cardUses) ? s.cardUses : [],
    fixed: Array.isArray(s.fixed) ? s.fixed : [], balances: Array.isArray(s.balances) ? s.balances : []};
}
function setStatus(text){ $("updated").textContent = text; }
function replaceState(target, src){ Object.keys(target).forEach(k => delete target[k]); Object.assign(target, normalize(src)); }
// 変更はすべて change(fn) を通して、終わったら localStorage に保存する
function change(fn){
  fn(state);
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (_) { setStatus("保存できませんでした。ブラウザのプライベートモードでは保存できないことがあります。"); }
}

/* ---------- 計算 ---------- */
const S = () => state.settings;
function startKey(){
  const ds = [...state.tx.map(t => t.date), ...state.cardUses.map(c => c.date), ...state.balances.map(b => b.date)].filter(Boolean).sort();
  return ds.length ? monthKey(ds[0]) : monthKey(todayIso());
}
function fixedDate(f, key){
  if (f.method === CARD_METHOD || !f.day) return null;
  const [y, m] = key.split("-").map(Number);
  return adjustWeekday(isoOf(y, m, Math.min(Number(f.day), daysIn(y, m))), f.rule);
}
function cardPayDate(key){
  const [y, m] = key.split("-").map(Number);
  return adjustWeekday(isoOf(y, m, Math.min(Number(S().cardPayDay) || 27, daysIn(y, m))), "next");
}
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
const cardFixed = () => state.fixed.filter(f => f.method === CARD_METHOD);
// カード払いの固定費のうち、その月のカードの利用に同じ金額がまだ出ていないもの（利用として記録したら二重に数えない）
function cardFixedPending(key){
  const used = state.cardUses.filter(c => monthKey(c.date) === key).map(c => Number(c.amt));
  return cardFixed().filter(f => { const i = used.indexOf(Number(f.amt)); if (i < 0) return true; used.splice(i, 1); return false; });
}
// billKey の月に引き落とされるカードの請求。「カード払い」の記録があればそれが確定額、なければ前月の利用＋カード払いの固定費で見込む
function cardBill(billKey){
  const usage = addMonthKey(billKey, -1);
  const conf = state.tx.filter(t => t.cat === CARD_PAY && monthKey(t.date) === billKey);
  const uses = sum(state.cardUses.filter(c => monthKey(c.date) === usage), c => c.amt);
  const fx = usage >= startKey() ? sum(cardFixedPending(usage), f => f.amt) : 0;
  if (conf.length) return {date: cardPayDate(billKey), amt: sum(conf, t => t.amt), confirmed: true, conf, estimate: uses + fx};
  return {date: cardPayDate(billKey), amt: uses + fx, confirmed: false, conf: [], estimate: uses + fx};
}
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
  const move = (acct, n) => { vals[acct] = (vals[acct] || 0) + n; };
  let since = 0;
  state.tx.forEach(t => {
    if (t.date > asOf) return;                        // 未来の日付は、その日が来るまで引かない
    const eff = Math.max(isoMs(t.date), t.at || 0);   // 過去の日付で後から入れた分も、残高記録より後に入れていれば反映
    if (eff <= recAt || eff > asOfMs) return;
    move(t.pay, t.cat === INCOME ? t.amt : -t.amt); since++;
  });
  if (recDate) {
    monthsFrom(monthKey(recDate), monthKey(asOf)).forEach(k => {
      state.fixed.forEach(f => { const d = fixedDate(f, k); if (d && d > recDate && d <= asOf) { move(f.method, -f.amt); since++; } });
      const pd = cardPayDate(k);
      if (pd > recDate && pd <= asOf) { const b = cardBill(k); if (!b.confirmed && b.amt) { move(S().cardAccount, -b.amt); since++; } }
    });
  }
  return {vals, total: sum(Object.values(vals)), rec, since};
}
// 明日〜end までの引き落とし予定
function schedule(today, end){
  const items = [];
  monthsFrom(monthKey(today), monthKey(end)).forEach(k => {
    state.fixed.forEach(f => { const d = fixedDate(f, k); if (d && d > today && d <= end) items.push({date: d, name: f.name, amt: f.amt}); });
    const pd = cardPayDate(k);
    if (pd > today && pd <= end) {
      const b = cardBill(k);
      // 確定額のうち今日までの日付で記録した分は、もう残高から引いてある
      const amt = b.confirmed ? sum(b.conf.filter(t => t.date > today), t => t.amt) : b.amt;
      if (amt) items.push({date: pd, name: "カード引き落とし" + (b.confirmed ? "（確定）" : "（見込み）"), amt});
    }
  });
  state.tx.forEach(t => { if (t.date > today && t.date <= end && t.cat !== INCOME && t.cat !== CARD_PAY) items.push({date: t.date, name: t.memo || t.cat, amt: t.amt}); });
  return items.sort((a, b) => a.date.localeCompare(b.date));
}
function freeMoney(){
  const today = todayIso(), est = estimate(today, Date.now());
  const st = S(), save = Number(st.save) || 0;
  const valid = st.nextDate && st.nextDate > today;
  const next = valid ? st.nextDate : addDays(today, 30);
  const afterEnd = addMonth(next);
  const items = schedule(today, addDays(afterEnd, -1));
  const before = items.filter(i => i.date < next), after = items.filter(i => i.date >= next);
  const free = est.total - sum(before, i => i.amt) - save;
  const days = Math.max(1, daysBetween(today, next));
  const afterFree = free + (Number(st.nextAmt) || 0) - sum(after, i => i.amt) - save;
  return {valid, today, next, days, free, perDay: Math.floor(free / days), before, after, afterFree,
    afterPerDay: Math.floor(afterFree / Math.max(1, daysBetween(next, afterEnd))), est};
}
// 月の集計：記録（収入・カード払い以外）＋カードの利用（利用した月）＋固定費＋カード請求のうち利用を記録していない分
function monthStats(key){
  const inc = sum(state.tx.filter(t => t.cat === INCOME && monthKey(t.date) === key), t => t.amt);
  const cats = {};
  const add = (c, n) => { if (n) cats[c] = (cats[c] || 0) + n; };
  state.tx.forEach(t => { if (monthKey(t.date) === key && t.cat !== INCOME && t.cat !== CARD_PAY) add(t.cat, t.amt); });
  state.cardUses.forEach(c => { if (monthKey(c.date) === key) cuParts(c).forEach(p => add(p.cat, p.amt)); });
  const counted = k => k >= startKey() && k <= monthKey(todayIso());
  if (counted(key)) { state.fixed.filter(f => f.method !== CARD_METHOD).forEach(f => add(f.cat, f.amt)); cardFixedPending(key).forEach(f => add(f.cat, f.amt)); }
  const billTx = sum(state.tx.filter(t => t.cat === CARD_PAY && monthKey(t.date) === key), t => t.amt);
  if (billTx) {
    const u = addMonthKey(key, -1);
    const known = sum(state.cardUses.filter(c => monthKey(c.date) === u), c => c.amt) + (counted(u) ? sum(cardFixedPending(u), f => f.amt) : 0);
    add(CARD_OTHER, Math.max(0, billTx - known));
  }
  const list = Object.entries(cats).sort((a, b) => b[1] - a[1]);
  return {inc, exp: sum(list, x => x[1]), cats: list};
}

/* ---------- 共通の表示部品 ---------- */
function chips(el, list, get, set){
  el.innerHTML = "";
  list.forEach(name => {
    const b = document.createElement("button"); b.type = "button"; b.textContent = name;
    b.setAttribute("aria-pressed", String(get() === name));
    b.addEventListener("click", () => { set(name); chips(el, list, get, set); });
    el.appendChild(b);
  });
}
function show(el, ok, text){ el.hidden = false; el.className = "msg " + (ok ? "ok" : "err"); el.textContent = text; }
function moneyInput(el){ el.addEventListener("input", () => { const v = digits(el.value); el.value = v ? Number(v).toLocaleString("ja-JP") : ""; }); }
function el(tag, cls, text){ const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
function tappable(row, fn){
  row.tabIndex = 0; row.setAttribute("role", "button");
  row.addEventListener("click", fn);
  row.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } });
}
function sheet(bg, closeBtn, onClose){
  const close = () => { bg.hidden = true; if (onClose) onClose(); };
  closeBtn.addEventListener("click", close);
  bg.addEventListener("click", e => { if (e.target === bg) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !bg.hidden) close(); });
  return close;
}
const CAT_SLOT = {"食費":1,"住居":2,"保険":3,"通信費":4,[CARD_OTHER]:5,"交通費":6,"日用品":7,"交際費":8};
function catColor(name){ return `var(--s${CAT_SLOT[name] || 0})`; }
const outCats = extra => { const c = S().cats; return extra && !c.includes(extra) ? [...c, extra] : c; };
const pays = extra => { const a = S().accounts; return extra && !a.includes(extra) ? [...a, extra] : a; };

/* ---------- タブ ---------- */
const TABS = [["tAdd","vAdd"],["tFixed","vFixed"],["tHome","vHome"]];
const SUBS = ["vTxAll","vCuAll","vFxAll"];
function showTab(tid){
  TABS.forEach(([t, v]) => { const on = t === tid; $(t).setAttribute("aria-selected", String(on)); $(v).hidden = !on; });
  SUBS.forEach(v => $(v).hidden = true);
  window.scrollTo(0, 0);
}
function openSub(vid){
  TABS.forEach(([t, v]) => { $(t).setAttribute("aria-selected", String(t === "tFixed")); $(v).hidden = true; });
  SUBS.forEach(v => $(v).hidden = v !== vid);
  window.scrollTo(0, 0);
}
TABS.forEach(([t]) => $(t).addEventListener("click", () => showTab(t)));
document.querySelectorAll(".back").forEach(b => b.addEventListener("click", () => showTab("tFixed")));
$("openFx").addEventListener("click", () => openSub("vFxAll"));
$("moreTx").addEventListener("click", () => openSub("vTxAll"));
$("moreCard").addEventListener("click", () => openSub("vCuAll"));

function showChk(which){
  const look = which === "look";
  $("cNow").setAttribute("aria-pressed", String(!look)); $("cLook").setAttribute("aria-pressed", String(look));
  $("pNow").hidden = look; $("pLook").hidden = !look;
}
$("cNow").addEventListener("click", () => showChk("now"));
$("cLook").addEventListener("click", () => showChk("look"));

/* ---------- 確認：使えるお金 ---------- */
function renderHome(){
  const f = freeMoney(), today = f.today;
  $("freeDays").textContent = f.valid ? `あと${f.days}日（${md(f.next)}の収入まで）` : "次の収入日が入っていません";
  $("freeWarn").hidden = f.valid;
  if (!f.valid) { $("freeWarn").textContent = "下の「次の収入・貯金の設定」で次の収入日を入れると、その日まで使えるお金を計算します（いまは30日分で計算しています）。"; }
  $("freeAmt").textContent = fmtYen(f.free); $("freeAmt").classList.toggle("bad", f.free < 0);
  $("freePerDay").textContent = `1日あたり ${fmtYen(f.perDay)}`;
  const st = S();
  if (f.valid && st.nextAmt) {
    $("afterBox").hidden = false;
    $("afterH").textContent = `${md(f.next)}に${fmtYen(st.nextAmt)}が入ったあと、次の1か月`;
    $("afterAmt").textContent = fmtYen(f.afterFree);
    $("afterDay").textContent = `1日あたり ${fmtYen(f.afterPerDay)}`;
  } else $("afterBox").hidden = true;
  if (!$("sDate").dataset.touched) $("sDate").value = st.nextDate || "";
  if (!$("sAmt").dataset.touched) $("sAmt").value = st.nextAmt ? Number(st.nextAmt).toLocaleString("ja-JP") : "";
  if (!$("sSave").dataset.touched) $("sSave").value = st.save ? Number(st.save).toLocaleString("ja-JP") : "";

  const key = monthKey(today), cur = monthStats(key), prev = monthStats(addMonthKey(key, -1));
  $("inc").textContent = fmtYen(cur.inc); $("exp").textContent = fmtYen(cur.exp);
  $("incPrev").textContent = `先月 ${fmtYen(prev.inc)}`; $("expPrev").textContent = `先月 ${fmtYen(prev.exp)}`;
  const bal = cur.inc - cur.exp;
  $("bal").textContent = fmtYen(bal); $("bal").classList.toggle("good", bal >= 0); $("bal").classList.toggle("bad", bal < 0);
  $("balNote").textContent = "固定費を含む";
  $("bank").textContent = fmtYen(f.est.total);
  $("bankNote").textContent = f.est.rec ? `${md(f.est.rec.date)}の記録${f.est.since ? "＋その後の入出金" : ""}` : "残高をまだ記録していません";

  // カードの引き落とし（今日以降の2回分）
  const bills = [];
  for (let k = addMonthKey(key, -1); bills.length < 2 && k <= addMonthKey(key, 2); k = addMonthKey(k, 1)) {
    const b = cardBill(k); if (b.date >= today && b.amt) bills.push(b);
  }
  $("cardBox").hidden = !bills.length;
  $("card1").textContent = bills[0] ? `${md(bills[0].date)} カード引き落とし ${fmtYen(bills[0].amt)}（${bills[0].confirmed ? "確定" : "見込み"}）` : "";
  $("card2").textContent = bills[1] ? `${md(bills[1].date)} カード引き落とし ${fmtYen(bills[1].amt)}（${bills[1].confirmed ? "確定" : "見込み"}）` : "";

  const box = $("cats"); box.innerHTML = "";
  if (!cur.cats.length) box.innerHTML = '<span class="empty">今月の支出はまだありません。</span>';
  const max = Math.max(1, ...cur.cats.map(c => c[1]));
  cur.cats.forEach(([name, n]) => {
    const row = el("div", "cat");
    const a = el("span", "", name);
    const bar = el("div", "bar"), i = el("i"); i.style.width = (n / max * 100).toFixed(1) + "%"; bar.appendChild(i);
    const b = el("span", "num", `${fmtYen(n)}  ${Math.round(n / Math.max(1, cur.exp) * 100)}%`);
    row.append(a, bar, b); box.appendChild(row);
  });

  const sb = $("sched"); sb.innerHTML = "";
  if (!f.before.length && !f.after.length) sb.innerHTML = '<span class="empty">予定されている引き落としはありません。</span>';
  f.before.forEach(i => sb.appendChild(sline(i, false)));
  if (f.after.length && f.valid) { sb.appendChild(el("div", "divider", "── 収入が入ったあと ──")); f.after.forEach(i => sb.appendChild(sline(i, true))); }
}
function sline(i, later){
  const row = el("div", "sline" + (later ? " later" : ""));
  row.append(el("span", "d num", md(i.date)), el("span", "", i.name), el("span", "num", fmtYen(i.amt)));
  return row;
}
["sAmt","sSave","nAmt"].forEach(id => { moneyInput($(id)); $(id).addEventListener("input", e => e.target.dataset.touched = "1"); });
["sDate","nDate"].forEach(id => $(id).addEventListener("input", e => e.target.dataset.touched = "1"));
$("saveSet").addEventListener("click", () => {
  const d = $("sDate").value;
  if (!d) { show($("setMsg"), false, "次の収入日を入れてください。"); return; }
  const a = Number(digits($("sAmt").value)) || 0, s = Number(digits($("sSave").value)) || 0;
  change(st => Object.assign(st.settings, {nextDate: d, nextAmt: a, save: s}));
  ["sDate","sAmt","sSave"].forEach(id => delete $(id).dataset.touched);
  show($("setMsg"), true, `次の収入 ${md(d)} ${fmtYen(a)}、先取り貯金 ${fmtYen(s)} にしました。`);
  renderAll();
});

/* ---------- 確認：振り返り ---------- */
let lookMonth = null, lookOpen = "", calDay = "";
function lookMonths(){ return monthsFrom(startKey(), monthKey(todayIso())); }
function lookDetails(name, key){
  const items = [];
  state.tx.forEach(t => { if (t.cat === name && monthKey(t.date) === key) items.push([t.date, t.memo || name, t.pay, t.amt]); });
  state.cardUses.forEach(c => { if (monthKey(c.date) === key) cuParts(c).forEach(p => { if (p.cat === name) items.push([c.date, p.memo || "カードの利用", c.card, p.amt]); }); });
  if (key >= startKey() && key <= monthKey(todayIso())) [...state.fixed.filter(f => f.method !== CARD_METHOD), ...cardFixedPending(key)].forEach(f => { if (f.cat === name) items.push(["", f.name, "毎月の固定費", f.amt]); });
  return items.sort((a, b) => (b[0] || "9").localeCompare(a[0] || "9"));
}
function renderLook(){
  const months = lookMonths();
  if (!lookMonth || !months.includes(lookMonth)) lookMonth = months[months.length - 1];
  const idx = months.indexOf(lookMonth), m = monthStats(lookMonth);
  $("mH").textContent = `${lookMonth.slice(0, 4)}年${Number(lookMonth.slice(5, 7))}月`;
  $("mPrev").disabled = idx <= 0; $("mNext").disabled = idx >= months.length - 1;
  const bal = m.inc - m.exp;
  $("lInc").textContent = fmtYen(m.inc); $("lExp").textContent = fmtYen(m.exp); $("lBal").textContent = fmtYen(bal);
  $("lBal").classList.toggle("good", bal >= 0); $("lBal").classList.toggle("bad", bal < 0);

  const box = $("lCats"); box.innerHTML = "";
  if (!m.cats.length) box.innerHTML = '<span class="empty">この月の支出はありません。</span>';
  const max = Math.max(1, ...m.cats.map(c => c[1]));
  m.cats.forEach(([name, n]) => {
    const row = el("div", "cat tap"); row.setAttribute("aria-expanded", String(lookOpen === name));
    const a = el("span", "", name); const dot = el("i", "dot"); dot.style.background = catColor(name); a.prepend(dot);
    const bar = el("div", "bar"), i = el("i"); i.style.width = (n / max * 100).toFixed(1) + "%"; bar.appendChild(i);
    row.append(a, bar, el("span", "num", fmtYen(n)));
    tappable(row, () => { lookOpen = lookOpen === name ? "" : name; renderLook(); });
    box.appendChild(row);
    if (lookOpen === name) {
      const det = el("div", "ledger det");
      const items = lookDetails(name, lookMonth);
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
  const data = months.slice(start, start + 12).map(k => { const s = monthStats(k); return {k, inc: s.inc, exp: s.exp}; });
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
  state.tx.forEach(t => { if (t.date === iso && t.cat !== CARD_PAY) items.push([t.cat, t.memo || t.cat, t.pay, t.amt, t.cat === INCOME]); });
  state.cardUses.forEach(c => { if (c.date === iso) cuParts(c).forEach(p => items.push([p.cat, p.memo || "カードの利用", c.card, p.amt, false])); });
  return items;
}
function renderCal(){
  const box = $("lCal"); box.innerHTML = "";
  const [y, m] = lookMonth.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), days = daysIn(y, m);
  "日月火水木金土".split("").forEach(w => box.appendChild(el("span", "wd", w)));
  for (let i = 0; i < first; i++) box.appendChild(document.createElement("span"));
  const sums = [0], incs = [false];
  for (let d = 1; d <= days; d++) { const it = dayItems(isoOf(y, m, d)); sums.push(sum(it.filter(x => !x[4]), x => x[3])); incs.push(it.some(x => x[4])); }
  const max = Math.max(1, ...sums), today = todayIso();
  if (!calDay.startsWith(lookMonth)) calDay = "";
  for (let d = 1; d <= days; d++) {
    const iso = isoOf(y, m, d), n = sums[d];
    const b = el("button"); b.type = "button";
    if (iso === today) b.classList.add("today");
    const hol = holidayName(iso); if (hol || dow(iso) === 0) b.classList.add("hol");
    b.setAttribute("aria-pressed", String(calDay === iso));
    b.setAttribute("aria-label", `${m}月${d}日${hol ? "（" + hol + "）" : ""} 支出 ${fmtYen(n)}` + (incs[d] ? "・収入あり" : ""));
    if (hol) b.title = hol;
    if (n) b.style.background = `color-mix(in srgb, var(--exp) ${Math.round(12 + n / max * 48)}%, var(--bg))`;
    b.append(el("span", incs[d] ? "inc" : "", String(d)), el("span", "a", n ? (n >= 10000 ? manYen(n) : n.toLocaleString("ja-JP")) : ""));
    b.addEventListener("click", () => { calDay = calDay === iso ? "" : iso; renderCal(); });
    box.appendChild(b);
  }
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

/* ---------- 記録する ---------- */
let kind = "out", cat = null, pay = null;
function fillNextDefaults(){
  const base = $("date").value || todayIso();
  if (!$("nDate").dataset.touched) $("nDate").value = addMonth(base);
  if (!$("nAmt").dataset.touched) $("nAmt").value = S().nextAmt ? Number(S().nextAmt).toLocaleString("ja-JP") : "";
}
function setKind(k){
  kind = k;
  $("kindOut").setAttribute("aria-pressed", String(k === "out"));
  $("kindIn").setAttribute("aria-pressed", String(k === "in"));
  $("catWrap").hidden = k === "in"; $("nextWrap").hidden = k !== "in";
  if (k === "in") fillNextDefaults();
  renderAddChips();
  $("memo").placeholder = k === "in" ? "例：給料" : "例：スーパー";
}
function renderAddChips(){
  if (!S().cats.includes(cat)) cat = S().cats[0];
  if (!S().accounts.includes(pay)) pay = S().accounts[S().accounts.length - 1];
  chips($("catChips"), S().cats, () => cat, v => cat = v);
  chips($("payChips"), S().accounts, () => pay, v => pay = v);
}
$("kindOut").addEventListener("click", () => setKind("out"));
$("kindIn").addEventListener("click", () => setKind("in"));
moneyInput($("amt"));
$("date").addEventListener("input", () => { if (kind === "in") fillNextDefaults(); });
$("save").addEventListener("click", () => {
  const amount = Number(digits($("amt").value));
  if (!amount) { show($("saveMsg"), false, "金額を入れてください。"); return; }
  const iso = $("date").value || todayIso();
  const category = kind === "in" ? INCOME : cat;
  const memo = $("memo").value.trim() || category;
  const rec = {id: newId(), date: iso, memo, cat: category, amt: amount, pay, at: Date.now()};
  const nd = kind === "in" ? $("nDate").value : "", na = Number(digits($("nAmt").value)) || Number(S().nextAmt) || 0;
  change(st => {
    if (!st.tx.some(t => t.id === rec.id)) st.tx.push(Object.assign({}, rec));
    if (nd) Object.assign(st.settings, {nextDate: nd, nextAmt: na});
  });
  const extra = nd ? ` 次の収入は ${md(nd)}（${fmtYen(na)}）にしました。` : "";
  show($("saveMsg"), true, `${category} ${fmtYen(amount)}（${pay}）を記録しました。` + extra);
  $("amt").value = ""; $("memo").value = "";
  delete $("nDate").dataset.touched; delete $("nAmt").dataset.touched;
  renderAll();
});

function renderBankInputs(){
  const box = $("bankInputs"), est = estimate(todayIso(), Date.now());
  const keep = {}; box.querySelectorAll("input").forEach(i => keep[i.dataset.acct] = i.value);
  box.innerHTML = "";
  S().accounts.forEach((a, i) => {
    const lab = el("label"); lab.htmlFor = "bank" + i; lab.textContent = a;
    const inp = el("input"); inp.id = "bank" + i; inp.inputMode = "numeric"; inp.dataset.acct = a; inp.autocomplete = "off";
    inp.placeholder = Math.round(est.vals[a] || 0).toLocaleString("ja-JP"); inp.value = keep[a] || "";
    moneyInput(inp); lab.appendChild(inp); box.appendChild(lab);
  });
  $("bankHint").textContent = est.rec
    ? `今の残高（${md(est.rec.date)}の記録${est.since ? "＋その後の入出金" : ""}から推定）が薄く表示されています。変わった口座だけ入れれば、空欄はその金額で記録されます。`
    : "はじめに、いまの口座ごとの残高を入れてください。ここからの入出金で残高を推定します。";
}
$("saveBank").addEventListener("click", () => {
  const inputs = [...$("bankInputs").querySelectorAll("input")];
  if (!inputs.some(i => digits(i.value))) { show($("bankMsg"), false, "残高が変わった口座に金額を入れてください。"); return; }
  const est = estimate(todayIso(), Date.now()), vals = {};
  inputs.forEach(i => { const v = digits(i.value); vals[i.dataset.acct] = v ? Number(v) : Math.round(est.vals[i.dataset.acct] || 0); });
  const rec = {id: newId(), date: todayIso(), at: Date.now(), vals};
  change(st => { if (!st.balances.some(b => b.id === rec.id)) st.balances.push(Object.assign({}, rec)); });
  inputs.forEach(i => i.value = "");
  show($("bankMsg"), true, "残高を記録しました。合計 " + fmtYen(sum(Object.values(vals))));
  renderAll();
});

/* ---------- 最近の記録・修正 ---------- */
let txShow = 50, edit = null;
function sortedTx(){ return state.tx.slice().sort((a, b) => b.date.localeCompare(a.date) || (b.at || 0) - (a.at || 0)); }
function renderTx(){
  const rows = sortedTx();
  [[$("ledger"), 5], [$("ledgerAll"), txShow]].forEach(([box, lim]) => {
    box.innerHTML = "";
    if (!rows.length) { box.innerHTML = '<span class="empty">まだ記録がありません。「記録する」から最初の1件を入れられます。</span>'; return; }
    rows.slice(0, lim).forEach(t => {
      const row = el("div", "line tap"), x = el("span", "t", t.memo);
      x.appendChild(el("span", "c", " " + t.cat + "・" + (t.pay || "")));
      const m = el("span", "num", fmtYen(t.amt)); if (t.cat === INCOME) m.style.color = "var(--good)";
      row.append(el("span", "d num", md(t.date)), x, m);
      tappable(row, () => openEdit(t));
      box.appendChild(row);
    });
  });
  $("moreTx").hidden = rows.length <= 5;
  $("moreTxAll").hidden = rows.length <= txShow;
}
$("moreTxAll").addEventListener("click", () => { txShow += 50; renderTx(); });
function editChips(){
  $("eCatWrap").hidden = edit.kind === "in";
  if (edit.kind === "out") chips($("eCats"), edit.cat === CARD_PAY ? [...outCats(), CARD_PAY] : outCats(edit.cat), () => edit.cat, v => edit.cat = v);
  chips($("ePays"), pays(edit.pay), () => edit.pay, v => edit.pay = v);
  $("eOut").setAttribute("aria-pressed", String(edit.kind === "out"));
  $("eIn").setAttribute("aria-pressed", String(edit.kind === "in"));
}
function openEdit(t){
  edit = {id: t.id, kind: t.cat === INCOME ? "in" : "out", cat: t.cat === INCOME ? S().cats[0] : t.cat, pay: t.pay};
  $("eAmt").value = Number(t.amt).toLocaleString("ja-JP"); $("eMemo").value = t.memo || ""; $("eDate").value = t.date;
  $("eMsg").hidden = true; $("eDelConfirm").hidden = true; $("eDel").hidden = false;
  editChips(); $("editBg").hidden = false;
}
const closeEdit = sheet($("editBg"), $("editClose"), () => { edit = null; });
$("eOut").addEventListener("click", () => { edit.kind = "out"; editChips(); });
$("eIn").addEventListener("click", () => { edit.kind = "in"; editChips(); });
moneyInput($("eAmt"));
$("eSave").addEventListener("click", () => {
  const id = edit.id; if (!state.tx.some(x => x.id === id)) return closeEdit();
  const amount = Number(digits($("eAmt").value)), iso = $("eDate").value;
  if (!amount) { show($("eMsg"), false, "金額を入れてください。"); return; }
  if (!iso) { show($("eMsg"), false, "日付を入れてください。"); return; }
  const category = edit.kind === "in" ? INCOME : edit.cat;
  const upd = {amt: amount, date: iso, cat: category, pay: edit.pay, memo: $("eMemo").value.trim() || category};
  change(st => { const t = st.tx.find(x => x.id === id); if (t) Object.assign(t, upd); });
  renderAll(); closeEdit();
});
$("eDel").addEventListener("click", () => { $("eDel").hidden = true; $("eDelConfirm").hidden = false; });
$("eDelNo").addEventListener("click", () => { $("eDel").hidden = false; $("eDelConfirm").hidden = true; });
$("eDelYes").addEventListener("click", () => { const id = edit.id; change(st => { st.tx = st.tx.filter(x => x.id !== id); }); renderAll(); closeEdit(); });

/* ---------- カードの利用 ---------- */
let cuShow = 50, cu = null;
const NO_CAT = "未設定";
function renderCard(){
  const rows = state.cardUses.slice().sort((a, b) => b.date.localeCompare(a.date));
  [[$("cardList"), 5], [$("cardListAll"), cuShow]].forEach(([box, lim]) => {
    box.innerHTML = "";
    if (!rows.length) { box.innerHTML = '<span class="empty">カードの利用はまだありません。</span>'; return; }
    rows.slice(0, lim).forEach(c => {
      const row = el("div", "line tap"), t = el("span", "t", c.memo || "（内容なし）");
      const parts = cuParts(c), split = parts.length > 1 || (c.splits && c.splits.length);
      const label = split ? `内訳${parts.length}件（${[...new Set(parts.map(p => p.cat))].join("・")}）` : (c.cat || "カテゴリ未設定");
      const cs = el("span", "c", " " + label + "・" + c.card); if (!c.cat && !split) cs.style.color = "var(--accent)";
      t.appendChild(cs);
      row.append(el("span", "d num", md(c.date)), t, el("span", "num", fmtYen(c.amt)));
      tappable(row, () => openCu(c));
      box.appendChild(row);
    });
  });
  $("moreCard").hidden = rows.length <= 5;
  $("moreCardAll").hidden = rows.length <= cuShow;
}
$("moreCardAll").addEventListener("click", () => { cuShow += 50; renderCard(); });
function cuChips(){
  chips($("cuCats"), [NO_CAT, ...outCats(cu.cat)], () => cu.cat || NO_CAT, v => { cu.cat = v === NO_CAT ? "" : v; cuRest(); });
  const cards = S().cards.includes(cu.card) ? S().cards : [...S().cards, cu.card];
  chips($("cuCards"), cards, () => cu.card, v => cu.card = v);
}
/* 内訳：1回のカード払いを複数のカテゴリに分ける */
function cuSplitTotal(){ return sum(cu.splits, x => Number(digits(x.amt)) || 0); }
function cuRest(){
  const has = cu.splits.length > 0;
  $("cuCatLabel").textContent = has ? "残りのカテゴリ（内訳に入れなかった分）" : "カテゴリ";
  $("cuSplitAdd").textContent = has ? "＋ 内訳をもう1つ追加する" : "＋ 内訳に分ける（例：スーパーで食費と日用品）";
  const r = $("cuRest");
  if (!has) { r.hidden = true; return; }
  const total = Number(digits($("cuAmt").value)) || 0, rest = total - cuSplitTotal();
  r.hidden = false; r.className = "sub" + (rest < 0 ? " over" : "");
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
    sel.addEventListener("change", () => { x.cat = sel.value; cuRest(); });
    const amt = el("input"); amt.inputMode = "numeric"; amt.placeholder = "金額"; amt.autocomplete = "off"; amt.className = "num";
    amt.setAttribute("aria-label", `内訳${i + 1}の金額`); amt.value = x.amt;
    moneyInput(amt); amt.addEventListener("input", () => { x.amt = amt.value; cuRest(); });
    const del = el("button", "ghost", "×"); del.type = "button"; del.setAttribute("aria-label", `内訳${i + 1}を消す`);
    del.addEventListener("click", () => { cu.splits.splice(i, 1); renderSplits(); });
    const memo = el("input"); memo.placeholder = "内容（任意）"; memo.autocomplete = "off"; memo.value = x.memo || "";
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
$("cuAmt").addEventListener("input", () => { if (cu) cuRest(); });
function openCu(c){
  cu = {id: c ? c.id : null, card: c ? c.card : S().cards[0], cat: c ? (c.cat || "") : S().cats[0],
    splits: c && Array.isArray(c.splits) ? c.splits.map(x => ({cat: x.cat, amt: Number(x.amt).toLocaleString("ja-JP"), memo: x.memo || ""})) : []};
  $("cuH").textContent = c ? "カードの利用" : "カードの利用を追加する";
  $("cuAmt").value = c ? Number(c.amt).toLocaleString("ja-JP") : "";
  $("cuDate").value = c ? c.date : todayIso();
  $("cuMemo").value = c ? (c.memo || "") : "";
  $("cuSave").textContent = c ? "保存する" : "追加する";
  $("cuDel").hidden = !c; $("cuDelConfirm").hidden = true; $("cuMsg").hidden = true;
  cuChips(); renderSplits(); $("cuBg").hidden = false;
}
const closeCu = sheet($("cuBg"), $("cuClose"), () => { cu = null; });
$("addCard").addEventListener("click", () => openCu(null));
moneyInput($("cuAmt"));
$("cuSave").addEventListener("click", () => {
  const amount = Number(digits($("cuAmt").value)), iso = $("cuDate").value;
  if (!amount) { show($("cuMsg"), false, "金額を入れてください。"); return; }
  if (!iso) { show($("cuMsg"), false, "利用日を入れてください。"); return; }
  const splits = [];
  for (const x of cu.splits) {
    const n = Number(digits(x.amt));
    if (!n) { show($("cuMsg"), false, "内訳の金額を入れてください（いらない内訳は × で消せます）。"); return; }
    splits.push({cat: x.cat, amt: n, memo: (x.memo || "").trim()});
  }
  if (sum(splits, x => x.amt) > amount) { show($("cuMsg"), false, "内訳の合計が金額より多くなっています。"); return; }
  const rec = {date: iso, card: cu.card, amt: amount, cat: cu.cat, memo: $("cuMemo").value.trim(), splits};
  const id = cu.id || newId(), isNew = !cu.id;
  change(st => {
    const c = st.cardUses.find(x => x.id === id);
    if (c) Object.assign(c, rec); else if (isNew) st.cardUses.push({id, ...rec});
    const saved = st.cardUses.find(x => x.id === id); if (saved && !saved.splits.length) delete saved.splits;
  });
  renderAll(); closeCu();
});
$("cuDel").addEventListener("click", () => { $("cuDel").hidden = true; $("cuDelConfirm").hidden = false; });
$("cuDelNo").addEventListener("click", () => { $("cuDel").hidden = false; $("cuDelConfirm").hidden = true; });
$("cuDelYes").addEventListener("click", () => { const id = cu.id; change(st => { st.cardUses = st.cardUses.filter(x => x.id !== id); }); renderAll(); closeCu(); });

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
  const t = state.tx.slice().sort((a, b) => b.date.localeCompare(a.date)).find(x => x.memo === memo && x.cat !== INCOME && x.cat !== CARD_PAY);
  return t ? t.cat : "";
}
function csvItems(){
  const {rows, cols} = csv, out = [];
  csv.skippedMinus = 0;
  const left = {};   // 登録済みの利用（同じ日・同じ金額・同じカード）の数。同じものが2件あれば2件までを登録済みとみなす
  state.cardUses.forEach(c => { if (c.card === csv.card) { const k = c.date + "|" + c.amt; left[k] = (left[k] || 0) + 1; } });
  rows.forEach(r => {
    const date = csvDate(r[cols.dateCol] || ""), amt = csvAmt(r[cols.amtCol] || "");
    if (!date || amt === null || amt === 0) return;
    if (amt < 0) { csv.skippedMinus++; return; }
    const memo = cols.memoCol >= 0 ? (r[cols.memoCol] || "") : "";
    const k = date + "|" + amt, dup = left[k] > 0; if (dup) left[k]--;
    out.push({date, memo, amt, cat: csvCatGuess(memo), dup});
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
  if (!keepChecks) csv.on = items.map(x => !x.dup);
  csv.items = items;
  chips($("csvCards"), S().cards, () => csv.card, v => { csv.card = v; renderCsv(false); });
  const box = $("csvPreview"); box.innerHTML = "";
  if (!items.length) box.innerHTML = '<span class="empty">取り込める行が見つかりませんでした。「読み取る列を変える」で利用日と金額の列を選んでください。</span>';
  items.forEach((x, i) => {
    const row = el("label", "line ck" + (csv.on[i] ? "" : " off"));
    const cb = el("input"); cb.type = "checkbox"; cb.checked = csv.on[i];
    cb.addEventListener("change", () => { csv.on[i] = cb.checked; row.classList.toggle("off", !cb.checked); csvCount(); });
    const t = el("span", "t", x.memo || "（内容なし）");
    t.appendChild(el("span", "c", " " + (x.dup ? "登録済み" : (x.cat || "カテゴリ未設定"))));
    row.append(cb, el("span", "d num", md(x.date)), t, el("span", "num", fmtYen(x.amt)));
    box.appendChild(row);
  });
  const ds = items.map(x => x.date).sort();
  $("csvInfo").textContent = items.length
    ? `${items.length}件を読み取りました（${md(ds[0])}〜${md(ds[ds.length - 1])}、合計 ${fmtYen(sum(items, x => x.amt))}）。` + (csv.skippedMinus ? ` 返品などのマイナス ${csv.skippedMinus}件は取り込みません。` : "")
    : "";
  csvCount();
}
function csvCount(){
  const n = csv.on.filter(Boolean).length;
  $("csvGo").disabled = !n; $("csvGo").textContent = n ? `${n}件を取り込む` : "取り込む行がありません";
}
const closeCsv = sheet($("csvBg"), $("csvClose"), () => { csv = null; });
$("openCsv").addEventListener("click", () => { csv = null; $("csvDone").hidden = true; $("csvPick").textContent = "CSVファイルを選ぶ"; $("csvBody").hidden = true; $("csvMsg").hidden = true; $("csvBg").hidden = false; });
$("csvPick").addEventListener("click", () => $("csvFile").click());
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
  const pick = csv.items.filter((_, i) => csv.on[i]);
  if (!pick.length) return;
  const card = csv.card, recs = pick.map(x => ({id: newId(), date: x.date, card, amt: x.amt, cat: x.cat, memo: x.memo}));
  change(st => { recs.forEach(r => { if (!st.cardUses.some(c => c.id === r.id)) st.cardUses.push(r); }); });
  const noCat = recs.filter(r => !r.cat).length;
  renderAll(); closeCsv();
  showTab("tFixed");
  show($("csvDone"), true, `${card}の利用を${recs.length}件（${fmtYen(sum(recs, r => r.amt))}）取り込みました。` + (noCat ? ` カテゴリ未設定の${noCat}件は、タップするとカテゴリを選べます。` : ""));
});

/* ---------- 固定費 ---------- */
let fx = null;
function renderFixed(){
  const box = $("fixed"); box.innerHTML = "";
  if (!state.fixed.length) { box.innerHTML = '<span class="empty">固定費はまだありません。家賃やスマホ代などを入れておくと、引き落とし日に自動で残高から引かれます。</span>'; return; }
  const groups = [["口座・お財布から払うもの", state.fixed.filter(f => f.method !== CARD_METHOD)], ["カードで払うもの（カードの請求に含まれます）", cardFixed()]];
  groups.forEach(([title, list]) => {
    if (!list.length) return;
    box.appendChild(el("div", "fxH", title));
    list.slice().sort((a, b) => (Number(a.day) || 99) - (Number(b.day) || 99)).forEach(f => {
      const row = el("div", "fx tapfx");
      const when = f.method === CARD_METHOD ? "" : `毎月${f.day}日` + (f.rule === "next" ? "（土日祝は次の平日）" : "");
      row.append(el("span", "", f.name), el("span", "num", fmtYen(f.amt)), el("span", "w", [when, f.method, f.cat].filter(Boolean).join("・")));
      tappable(row, () => openFx(f));
      box.appendChild(row);
    });
  });
  const t = el("div", "total"); t.append(el("span", "", "1か月の合計"), el("span", "num", fmtYen(sum(state.fixed, f => f.amt))));
  box.appendChild(t);
}
function fxChips(){
  chips($("fCats"), outCats(fx.cat), () => fx.cat, v => fx.cat = v);
  chips($("fMethods"), [...pays(fx.method === CARD_METHOD ? null : fx.method), CARD_METHOD], () => fx.method, v => { fx.method = v; fxChips(); });
  const card = fx.method === CARD_METHOD;
  $("fDayWrap").hidden = card; $("fCardNote").hidden = !card;
  $("fKeep").setAttribute("aria-pressed", String(fx.rule !== "next"));
  $("fNext").setAttribute("aria-pressed", String(fx.rule === "next"));
}
function openFx(f){
  fx = {id: f ? f.id : null, cat: f ? f.cat : "住居", method: f ? f.method : S().accounts[0], rule: f ? f.rule : "keep"};
  $("fxEditH").textContent = f ? "固定費を修正する" : "固定費を追加する";
  $("fName").value = f ? f.name : ""; $("fAmt").value = f ? Number(f.amt).toLocaleString("ja-JP") : ""; $("fDay").value = f && f.day ? f.day : "";
  $("fSave").textContent = f ? "修正を保存する" : "追加する";
  $("fDel").hidden = !f; $("fDelConfirm").hidden = true; $("fMsg").hidden = true;
  fxChips(); $("fxBg").hidden = false;
}
const closeFx = sheet($("fxBg"), $("fxClose"), () => { fx = null; });
$("addFx").addEventListener("click", () => openFx(null));
$("fKeep").addEventListener("click", () => { fx.rule = "keep"; fxChips(); });
$("fNext").addEventListener("click", () => { fx.rule = "next"; fxChips(); });
moneyInput($("fAmt"));
$("fDay").addEventListener("input", e => { e.target.value = digits(e.target.value).slice(0, 2); });
$("fSave").addEventListener("click", () => {
  const name = $("fName").value.trim(), amount = Number(digits($("fAmt").value)), card = fx.method === CARD_METHOD, day = Number($("fDay").value);
  if (!name) { show($("fMsg"), false, "項目名を入れてください。"); return; }
  if (!amount) { show($("fMsg"), false, "金額を入れてください。"); return; }
  if (!card && !(day >= 1 && day <= 31)) { show($("fMsg"), false, "引き落とし日（1〜31）を入れてください。"); return; }
  const rec = {cat: fx.cat, name, amt: amount, method: fx.method, day: card ? null : day, rule: card ? "keep" : fx.rule};
  const id = fx.id || newId(), isNew = !fx.id;
  change(st => { const f = st.fixed.find(x => x.id === id); if (f) Object.assign(f, rec); else if (isNew) st.fixed.push({id, ...rec}); });
  renderAll(); closeFx();
});
$("fDel").addEventListener("click", () => { $("fDel").hidden = true; $("fDelConfirm").hidden = false; });
$("fDelNo").addEventListener("click", () => { $("fDel").hidden = false; $("fDelConfirm").hidden = true; });
$("fDelYes").addEventListener("click", () => { const id = fx.id; change(st => { st.fixed = st.fixed.filter(x => x.id !== id); }); renderAll(); closeFx(); });

/* ---------- 設定・データ ---------- */
const splitList = v => [...new Set(String(v || "").split(/[,、，\n]/).map(s => s.trim()).filter(Boolean))];
function openSettings(){
  const st = S();
  $("stAccounts").value = st.accounts.join(", "); $("stCats").value = st.cats.join(", "); $("stCards").value = st.cards.join(", ");
  $("stPayDay").value = st.cardPayDay;
  fillPayAcct(st.accounts, st.cardAccount);
  $("stMsg").hidden = true; $("stWipe").hidden = false; $("stWipeConfirm").hidden = true;
  $("setBg").hidden = false;
}
function fillPayAcct(list, selected){
  const s = $("stPayAcct"); s.innerHTML = "";
  list.forEach(a => { const o = el("option", "", a); o.value = a; if (a === selected) o.selected = true; s.appendChild(o); });
}
$("stAccounts").addEventListener("input", () => fillPayAcct(splitList($("stAccounts").value), $("stPayAcct").value));
const closeSettings = sheet($("setBg"), $("setClose"));
$("openSet").addEventListener("click", openSettings);
$("stSave").addEventListener("click", () => {
  const accounts = splitList($("stAccounts").value), cats = splitList($("stCats").value).filter(c => c !== INCOME && c !== CARD_PAY), cards = splitList($("stCards").value);
  const day = Number(digits($("stPayDay").value));
  if (!accounts.length) { show($("stMsg"), false, "口座・お財布を1つ以上入れてください。"); return; }
  if (!cats.length) { show($("stMsg"), false, "カテゴリを1つ以上入れてください。"); return; }
  if (!cards.length) { show($("stMsg"), false, "カードを1つ以上入れてください（使わなければそのままで大丈夫です）。"); return; }
  if (!(day >= 1 && day <= 31)) { show($("stMsg"), false, "カードの引き落とし日（1〜31）を入れてください。"); return; }
  const upd = {accounts, cats, cards, cardPayDay: day, cardAccount: $("stPayAcct").value || accounts[0]};
  change(st => Object.assign(st.settings, upd));
  renderAll();
  show($("stMsg"), true, "設定を保存しました。");
});
$("stExport").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], {type: "application/json"});
  const a = el("a"); a.href = URL.createObjectURL(blob); a.download = `kakeibo-${todayIso()}.json`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("stImport").addEventListener("click", () => $("stFile").click());
$("stFile").addEventListener("change", async e => {
  const file = e.target.files[0]; e.target.value = "";
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !data.settings || !Array.isArray(data.tx)) throw new Error("形式が違います");
    change(st => replaceState(st, data)); renderAll(); openSettings();
    show($("stMsg"), true, "データを読み込みました。");
  } catch (_) { show($("stMsg"), false, "読み込めませんでした。このアプリで書き出したJSONファイルを選んでください。"); }
});
$("stSample").addEventListener("click", () => { const d = sampleState(); change(st => replaceState(st, d)); renderAll(); closeSettings(); showTab("tHome"); });
$("stWipe").addEventListener("click", () => { $("stWipe").hidden = true; $("stWipeConfirm").hidden = false; });
$("stWipeNo").addEventListener("click", () => { $("stWipe").hidden = false; $("stWipeConfirm").hidden = true; });
$("stWipeYes").addEventListener("click", () => { change(st => replaceState(st, emptyState())); renderAll(); closeSettings(); showTab("tAdd"); });

/* ---------- よく使う記録（最近60日の記録から、多いものを6つ） ---------- */
function renderFav(){
  const since = addDays(todayIso(), -60), count = {};
  state.tx.forEach(t => {
    if (t.date < since || t.cat === CARD_PAY) return;
    const k = [t.cat, t.memo, t.pay, t.amt].join("\u0001");
    count[k] = (count[k] || 0) + 1;
  });
  const favs = Object.entries(count).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k]) => k.split("\u0001"));
  $("favWrap").hidden = !favs.length;
  const box = $("favChips"); box.innerHTML = "";
  favs.forEach(([c, memo, p, amt]) => {
    const b = el("button", "", `${memo} ${fmtYen(Number(amt))}`); b.type = "button";
    b.addEventListener("click", () => {
      setKind(c === INCOME ? "in" : "out");
      if (c !== INCOME) cat = c;
      pay = p; $("amt").value = Number(amt).toLocaleString("ja-JP"); $("memo").value = memo === c ? "" : memo;
      renderAddChips(); $("amt").focus();
      show($("saveMsg"), true, "入力欄に入れました。金額を確かめて「記録する」を押してください。");
    });
    box.appendChild(b);
  });
}

/* ---------- サンプルデータ（すべて架空の金額） ---------- */
function sampleState(){
  let seed = 20261210;
  const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const between = (a, b, step = 10) => Math.round((a + rnd() * (b - a)) / step) * step;
  const s = emptyState();
  const prev = state; state = s;   // 計算関数は state を見るので、作る間だけ差し替える
  s.sample = true;
  Object.assign(s.settings, {accounts: ["メイン銀行", "PayPay", "現金"], cards: ["クレジットカード"], cardPayDay: 27, cardAccount: "メイン銀行", save: 20000});
  const today = todayIso(), first = addMonthKey(monthKey(today), -3) + "-01";
  const at = (iso, h) => isoMs(iso) + h * 3600000;
  s.balances.push({id: newId(), date: first, at: at(first, 7), vals: {"メイン銀行": 42000, "PayPay": 6000, "現金": 20000}});
  s.fixed.push(
    {id: newId(), cat: "住居", name: "家賃", amt: 62000, method: "メイン銀行", day: 27, rule: "next"},
    {id: newId(), cat: "保険", name: "医療保険", amt: 3800, method: "メイン銀行", day: 5, rule: "next"},
    {id: newId(), cat: "光熱費", name: "水道", amt: 2600, method: "メイン銀行", day: 20, rule: "keep"},
    {id: newId(), cat: "光熱費", name: "電気・ガス", amt: 7800, method: CARD_METHOD, day: null, rule: "keep"},
    {id: newId(), cat: "通信費", name: "スマホ", amt: 2980, method: CARD_METHOD, day: null, rule: "keep"},
    {id: newId(), cat: "趣味", name: "動画サブスク", amt: 990, method: CARD_METHOD, day: null, rule: "keep"});
  const tx = (date, memo, c, amt, p, h = 12) => s.tx.push({id: newId(), date, memo, cat: c, amt, pay: p, at: at(date, h + rnd())});
  const cardUse = (date, memo, c, amt) => s.cardUses.push({id: newId(), date, card: "クレジットカード", amt, cat: c, memo});
  for (let d = first; d <= today; d = addDays(d, 1)) {
    const [, , dd] = parts(d), wk = dow(d), weekend = wk === 0 || wk === 6;
    // 月初はPayPayと現金を補充した体で残高を記録し直す（口座ごとの残高がマイナスにならないように）
    if (dd === 1 && d !== first) {
      const e = estimate(addDays(d, -1), at(d, 6));
      const vals = Object.assign({}, e.vals), pp = 15000 + between(0, 4000, 100), cash = 20000;
      vals["メイン銀行"] -= (pp - vals["PayPay"]) + (cash - vals["現金"]); vals["PayPay"] = pp; vals["現金"] = cash;
      Object.keys(vals).forEach(k => vals[k] = Math.round(vals[k]));
      s.balances.push({id: newId(), date: d, at: at(d, 7), vals});
    }
    if (dd === 25) tx(d, "給料", INCOME, 178000, "メイン銀行", 9);
    if (rnd() < 0.6) tx(d, "コンビニ", "食費", between(280, 900), "PayPay");
    if (rnd() < 0.3) tx(d, "スーパー", "食費", between(1200, 3600), rnd() < 0.3 ? "現金" : "PayPay", 18);
    if (rnd() < 0.08) tx(d, "ドラッグストア", "日用品", between(600, 2500), "PayPay", 19);
    if (rnd() < 0.1) tx(d, "電車", "交通費", between(200, 800), "PayPay", 8);
    if (weekend && rnd() < 0.3) tx(d, "友だちとごはん", "交際費", between(2000, 5000, 100), "現金", 20);
    if (rnd() < 0.05) tx(d, "本", "趣味", between(800, 2500), "現金", 15);
    if (rnd() < 0.12) {
      const r = rnd();
      if (r < 0.35) cardUse(d, "ネット通販", "日用品", between(1500, 6000));
      else if (r < 0.55) cardUse(d, "洋服", "衣服", between(3000, 9000, 100));
      else if (r < 0.75) cardUse(d, "ランチ", "食費", between(900, 1500));
      else if (r < 0.9) cardUse(d, "美容院", "美容", between(4000, 6000, 100));
      else cardUse(d, "", "", between(1500, 4000));
    }
  }
  // 内訳の例：各月はじめのネット通販を「日用品」と「趣味」に分ける
  const seen = {};
  s.cardUses.forEach(c => {
    const k = monthKey(c.date);
    if (c.memo !== "ネット通販" || seen[k] || c.amt < 2500) return;
    seen[k] = true; c.splits = [{cat: "趣味", amt: Math.round(c.amt * 0.4 / 10) * 10, memo: "本"}];
  });
  const [y, m] = parts(today), pay25 = isoOf(y, m, 25);
  Object.assign(s.settings, {nextDate: pay25 > today ? pay25 : addMonth(pay25), nextAmt: 178000});
  state = prev;
  return s;
}

/* ---------- 起動 ---------- */
function renderAll(){
  $("sampleBar").hidden = !state.sample;
  renderFav(); renderAddChips(); renderBankInputs(); renderTx(); renderCard(); renderFixed(); renderHome(); renderLook();
}
function start(first){
  $("welcome").hidden = !first;
  $("date").value = todayIso();
  setKind("out");
  renderAll();
}
$("wSample").addEventListener("click", () => { const d = sampleState(); change(st => replaceState(st, d)); $("welcome").hidden = true; renderAll(); showTab("tHome"); });
$("wEmpty").addEventListener("click", () => { change(() => {}); $("welcome").hidden = true; renderAll(); });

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
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

state = load();
const firstVisit = !state;
if (!state) state = emptyState();
start(firstVisit);
