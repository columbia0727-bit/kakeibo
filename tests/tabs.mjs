// 項目ボタン・切り替えボタンを全部押して、押したものに色が付くか確かめる
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const W = Number(process.argv[2] || 390);
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const p = await (await b.newContext({viewport: {width: W, height: 844}})).newPage(); const errs = [], bad = [];
p.on("pageerror", e => errs.push(e.message));
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
const accent = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
const bg = sel => p.evaluate(s => getComputedStyle(document.querySelector(s)).backgroundColor, sel);
const accentRgb = await p.evaluate(a => { const d = document.createElement("div"); d.style.color = a; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; }, accent);
const check = async (label, sel) => { const c = await bg(sel); if (c !== accentRgb) bad.push(`${label}: ${c}`); };
// main tabs
for (const t of ["tAdd", "tFixed", "tHome"]) { await p.click("#" + t); await p.waitForTimeout(150); await check("main " + t, "#" + t); }
// segs
await p.click("#tAdd");
for (const id of ["kindIn", "kindMove", "kindOut"]) { await p.click("#" + id); await check("seg " + id, "#" + id); }
await p.click("#tHome"); for (const id of ["cLook", "cNow"]) { await p.click("#" + id); await check("seg " + id, "#" + id); }
// fxNav
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]');
const nav = async (navSel, label, extra) => {
  const n = await p.locator(navSel + " button[data-go]").count();
  for (let i = 0; i < n; i++) {
    const btn = p.locator(navSel + " button[data-go]").nth(i), name = await btn.textContent(), go = await btn.getAttribute("data-go");
    await btn.click(); await p.waitForTimeout(1000);
    const on = await btn.evaluate(x => x.classList.contains("on"));
    const head = await p.evaluate(g => { const t = document.getElementById(g); const h = t.matches("h2,h3") ? t : t.querySelector("h2,h3"); return h && h.classList.contains("navOn"); }, go);
    if (!on) bad.push(`${label} ${name}: ボタンに色なし`);
    if (!head) bad.push(`${label} ${name}: 項目名に色なし`);
  }
};
await nav("#fxNav", "予定・修正");
// 項目ボタンは切り替え：押した項目だけが出る（12/18）
for (const go of ["recSec", "calSec"]) {
  await p.click(`#fxNav button[data-go="${go}"]`); await p.waitForTimeout(150);
  if (await p.evaluate(g => [...document.querySelectorAll("#fxNav button[data-go]")].some(b => (b.dataset.go === g) === document.getElementById(b.dataset.go).hidden), go)) bad.push(`履歴・予定 ${go}: 押した項目だけが出ない`);
}
// 説明はデータがあるときは「？」で開く。最近の記録は今日まで
await p.click('#fxNav button[data-go="recSec"]');
if (!(await p.isHidden("#recSec p.secHelp")) || !(await p.isVisible("#recSec .helpBtn"))) bad.push("最近の記録: データがあるのに説明が出ている／？がない");
await p.click("#recSec .helpBtn"); if (!(await p.isVisible("#recSec p.secHelp"))) bad.push("？で説明が開かない");
await p.click("#recSec .helpBtn");
if (await p.evaluate(() => [...document.querySelectorAll("#ledger .line")].some(l => l.dataset.date && l.dataset.date > todayIso()))) bad.push("最近の記録に今日より後の記録が出ている");
await p.click('#fxNav button[data-go="calSec"]');
await p.click("#openSet"); await p.waitForTimeout(300);
// 設定のトップは項目の一覧。押すとその項目の専用ページが開き、「戻る」でトップに戻る（12/11 項目が多くなり、1ページが長くなったため）
for (const pg of await p.evaluate(() => [...document.querySelectorAll("#setBg .setItem")].map(b => b.dataset.page))) {
  await p.click(`.setItem[data-page="${pg}"]`); await p.waitForTimeout(150);
  if (!(await p.isVisible("#" + pg))) bad.push(`設定 ${pg}: 専用ページが開かない`);
  await p.click(`#${pg} .setBack`); await p.waitForTimeout(150);
  if (!(await p.isVisible("#setBg"))) bad.push(`設定 ${pg}: 戻るで設定のトップに戻らない`);
}
await p.click('.setItem[data-page="pgView"]'); await p.waitForTimeout(150);
await p.click("#wsMon"); await check("seg wsMon", "#wsMon"); await p.click("#wsSun"); await check("seg wsSun", "#wsSun");
await p.click("#pgView .setBack"); await p.waitForTimeout(150);
await p.click("#setClose");
// fixed sheet segs & chips
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="fxSec"]'); await p.click("#addFx2"); await p.waitForTimeout(200);
for (const id of ["fPrev", "fNext", "fKeep"]) { await p.click("#" + id); await check("seg " + id, "#" + id); }
const chipOn = async (box, v) => { await p.locator(`${box} button[data-v="${v}"]`).click(); const ok = await p.locator(`${box} button[data-v="${v}"]`).getAttribute("aria-pressed"); if (ok !== "true") bad.push(`chip ${box} ${v}`); };
await chipOn("#fMethods", "PayPay"); await chipOn("#fMethods", "ブラックカード"); await chipOn("#fMethods", "金庫の現金"); await chipOn("#fCats", "投資");
await p.click("#fxClose");
await p.click('#fxNav [data-go="incSec"]'); await p.click("#addInc"); for (const id of ["iOnce", "iMonthly"]) { await p.click("#" + id); await check("seg " + id, "#" + id); } await chipOn("#iAccts", "PayPay"); await p.click("#incClose");
// 記録する：［カテゴリ］などを押すと候補が下から出て、選ぶと閉じて表示が変わる
const pick = async (btn, box, v, textId) => {
  await p.click(btn); await p.waitForTimeout(100);
  if (!(await p.isVisible("#choiceBg"))) bad.push(`${btn}: 候補が出ない`);
  await chipOn(box, v);
  await check(`chip ${box} ${v}`, `${box} button[data-v="${v}"]`);
  if (await p.isVisible("#choiceBg")) bad.push(`${btn}: 選んでも閉じない`);
  if ((await p.textContent(textId)) !== v) bad.push(`${btn}: 表示が「${v}」にならない`);
};
await p.click("#tAdd");
await pick("#pcCat", "#catChips", "日用品", "#pcCatText"); await pick("#pcPay", "#payChips", "ブラックカード", "#pcPayText"); await pick("#pcPay", "#payChips", "金庫の現金", "#pcPayText");
await p.click("#kindMove"); await pick("#pcPay", "#payChips", "PayPay", "#pcPayText"); await pick("#pcTo", "#toChips", "金庫の現金", "#pcToText");
await p.click("#kindOut");
// 記録ボタンが最初の画面に入っている（スマホ幅）
await p.evaluate(() => window.scrollTo(0, 0));
const sb = await p.evaluate(() => $("save").getBoundingClientRect().bottom);
if (W < 600 && sb > 844) bad.push(`記録ボタンが最初の画面に入らない（${Math.round(sb)}px）`);
// 項目ボタンは横にはみ出さず、全部が画面に入っている（はみ出して見えない項目があった）
await p.evaluate(() => { if (!$("setBg").hidden) closeSettings(); }); await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.waitForTimeout(150);
if (await p.evaluate(() => [...document.querySelectorAll("#fxNav button")].some(b => b.getBoundingClientRect().right > innerWidth + 1))) bad.push("履歴・予定の項目ボタンが画面からはみ出す");
await p.evaluate(() => openSettings()); await p.waitForTimeout(150);
if (await p.evaluate(() => [...document.querySelectorAll("#setBg .setItem")].some(b => b.getBoundingClientRect().right > innerWidth + 1))) bad.push("設定の項目の一覧が画面からはみ出す");
// 押す所は小さすぎない（高さ40px以上）。文字は12px以上（文字・ボタンを大きくした, 12/10）
const SMALL = () => [...document.querySelectorAll("button, select, input:not([type=checkbox]):not([type=date])")].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && r.height < 40 && !e.closest(".cal, p, .hint"); }).map(e => e.id || e.className || e.tagName);
const TINY = () => [...document.querySelectorAll("body *")].filter(e => e.offsetParent && e.childNodes.length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !e.closest(".cal, svg") && parseFloat(getComputedStyle(e).fontSize) < 12).map(e => e.className || e.tagName);
await p.evaluate(() => closeSettings(true));
for (const tab of ["#tAdd", "#tFixed", "#tHome"]) {
  await p.click(tab); await p.waitForTimeout(150);
  const small = await p.evaluate(SMALL);
  const tiny = await p.evaluate(TINY);
  if (small.length) bad.push(`${tab} の押す所が小さい：${small.slice(0, 5).join(", ")}`);
  if (tiny.length) bad.push(`${tab} に12px未満の文字：${tiny.slice(0, 5).join(", ")}`);
}
// 大きな金額（サンプルはIT投資家社長で億単位）でも、文字が枠や画面からはみ出さない（12/17 振り返りの予算の行がはみ出した）
const OUT = () => [...document.querySelectorAll("body *")].filter(e => e.offsetParent && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !e.closest(".cal, svg") && getComputedStyle(e).textOverflow !== "ellipsis").filter(e => {
  const rg = document.createRange(); rg.selectNodeContents(e);   // 要素の箱ではなく、文字そのものの右端で比べる（nowrap で箱から出る文字も拾う）
  const r = rg.getBoundingClientRect(), box = e.closest("section"), lim = Math.min(innerWidth, box ? box.getBoundingClientRect().right - parseFloat(getComputedStyle(box).paddingRight) : innerWidth);
  return r.width && r.right > lim + 1;
}).map(e => (e.className || e.tagName) + "「" + e.textContent.trim().slice(0, 20) + "」");
for (const [label, f] of [["使えるお金", () => { showTab("tHome"); showChk("now"); }], ["振り返り", () => { showTab("tHome"); showChk("look"); }], ["記録する", () => showTab("tAdd")], ["履歴・予定", () => showTab("tFixed")]]) {
  await p.evaluate(f); await p.waitForTimeout(200);
  const out = await p.evaluate(OUT);
  if (out.length) bad.push(`${label} で文字がはみ出す：${out.slice(0, 5).join(", ")}`);
}
// 「これ買って大丈夫？」に億単位の金額を入れても、はみ出さない
await p.evaluate(() => { showTab("tHome"); showChk("now"); openBuy(); }); await p.waitForTimeout(200);
await p.fill("#buyAmt", "300000000"); await p.keyboard.press("Enter"); await p.waitForTimeout(200);
if (await p.isVisible("#buyBigYes")) { await p.click("#buyBigYes"); await p.waitForTimeout(300); }
{ const out = await p.evaluate(OUT); if (out.length) bad.push(`これ買って大丈夫？ で文字がはみ出す：${out.slice(0, 5).join(", ")}`); }
await p.click("#buyClose"); await p.waitForTimeout(200);
// 予定（仮）の入力（支出・収入）も同じように確かめる
for (const k of ["tmpKOut", "tmpKIn"]) {
  await p.evaluate(k => { showTab("tFixed"); openTemp(state.temps[0]); $(k).click(); }, k); await p.waitForTimeout(150);
  const small = await p.evaluate(SMALL), tiny = await p.evaluate(TINY), out = await p.evaluate(OUT);
  if (small.length) bad.push(`予定（仮）${k} の押す所が小さい：${small.slice(0, 5).join(", ")}`);
  if (tiny.length) bad.push(`予定（仮）${k} に12px未満の文字：${tiny.slice(0, 5).join(", ")}`);
  if (out.length) bad.push(`予定（仮）${k} で文字がはみ出す：${out.slice(0, 5).join(", ")}`);
  await p.keyboard.press("Escape"); await p.waitForTimeout(150);
}
// 履歴・予定の項目ボタンは、横に送らなくても全部見える（12/18 「予定」を足したとき、スマホ幅で「固定費」が切れた）
await p.evaluate(() => showTab("tFixed")); await p.waitForTimeout(150);
if (await p.evaluate(() => { const n = $("fxNav"); return n.scrollWidth > n.clientWidth + 1 || [...n.querySelectorAll("button")].some(b => b.getBoundingClientRect().height > 48); })) bad.push("履歴・予定の項目ボタンが1行に収まらない");
// 設定のトップと専用ページも同じように確かめる
for (const pg of ["setBg", "pgAcc", "pgCard", "pgCat", "pgBudget", "pgInc", "pgFx", "pgLock", "pgData"]) {
  await p.evaluate(pg => { closeSetPages(); if (pg === "setBg") openSettings(); else openSetPage(pg); }, pg); await p.waitForTimeout(150);
  const small = await p.evaluate(SMALL), tiny = await p.evaluate(TINY);
  if (small.length) bad.push(`${pg} の押す所が小さい：${small.slice(0, 5).join(", ")}`);
  if (tiny.length) bad.push(`${pg} に12px未満の文字：${tiny.slice(0, 5).join(", ")}`);
  const out = await p.evaluate(OUT); if (out.length) bad.push(`${pg} で文字がはみ出す：${out.slice(0, 5).join(", ")}`);
  await p.evaluate(() => { closeSetPages(); if (!$("setBg").hidden) closeSettings(true); });
}
// 使えるお金の画面がごちゃつかないこと（12/18 見直し）
await p.evaluate(() => { closeSetPages(); showTab("tHome"); showChk("now"); window.scrollTo(0, 0); }); await p.waitForTimeout(200);
{
  const r = await p.evaluate(() => {
    const out = [], eye = $("hideTop").getBoundingClientRect();
    if (document.querySelectorAll("button[id^=hide]").length !== 1) out.push("金額を隠すボタンが右上の1つだけになっていない");
    if (eye.width < 40 || eye.height < 40) out.push(`金額を隠すボタンが小さい ${eye.width}x${eye.height}`);
    [...document.querySelectorAll(".heroMenu > button, .heroMenu summary")].forEach(x => { if (x.offsetParent && x.getBoundingClientRect().height < 44) out.push("一覧の行が低い：" + x.textContent); });
    if (/出ていく予定 ¥0/.test($("accBars").textContent)) out.push("口座ごとのお金に「出ていく予定 ¥0」が出ている");
    const later = [...document.querySelectorAll("#sched .line.later")], shown = later.filter(x => !x.hidden).length, more = document.querySelector("#sched .schedMore");
    if (later.length > 4 && (shown > 3 + later.filter(x => x.querySelector(".c.bad")).length || !more)) out.push(`収入のあとの予定が全部出ている（${shown}/${later.length}）`);
    return out;
  });
  bad.push(...r);
  if (await p.locator("#sched .schedMore").count()) {
    await p.click("#sched .schedMore"); await p.waitForTimeout(150);
    if (await p.evaluate(() => [...document.querySelectorAll("#sched .line.later")].some(x => x.hidden))) bad.push("「すべて見る」で全部出ない");
    await p.click("#sched .schedMore"); await p.waitForTimeout(150);
    if (!(await p.evaluate(() => [...document.querySelectorAll("#sched .line.later")].some(x => x.hidden)))) bad.push("「閉じる」で短く戻らない");
  }
}
console.log("tabs " + W + "px:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
