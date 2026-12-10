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
await p.click("#tFixed");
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
// scroll back up and check the first again
await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(300);
if (!(await p.locator("#fxNav button").first().evaluate(x => x.classList.contains("on")))) bad.push("予定・修正: 上に戻るとカレンダーに色なし");
await p.click("#openSet"); await p.waitForTimeout(300);
await nav("#setBg .setNav", "設定");
await p.click("#wsMon"); await check("seg wsMon", "#wsMon"); await p.click("#wsSun"); await check("seg wsSun", "#wsSun");
await p.click("#setClose");
// fixed sheet segs & chips
await p.click("#tFixed"); await p.click("#addFx2"); await p.waitForTimeout(200);
for (const id of ["fPrev", "fNext", "fKeep"]) { await p.click("#" + id); await check("seg " + id, "#" + id); }
const chipOn = async (box, v) => { await p.locator(`${box} button[data-v="${v}"]`).click(); const ok = await p.locator(`${box} button[data-v="${v}"]`).getAttribute("aria-pressed"); if (ok !== "true") bad.push(`chip ${box} ${v}`); };
await chipOn("#fMethods", "PayPay"); await chipOn("#fMethods", "クレジットカード"); await chipOn("#fMethods", "現金"); await chipOn("#fCats", "趣味");
await p.click("#fxClose");
await p.click("#addInc"); for (const id of ["iOnce", "iMonthly"]) { await p.click("#" + id); await check("seg " + id, "#" + id); } await chipOn("#iAccts", "PayPay"); await p.click("#incClose");
await p.click("#tAdd"); await chipOn("#catChips", "日用品"); await chipOn("#payChips", "クレジットカード"); await chipOn("#payChips", "現金");
await p.click("#kindMove"); await chipOn("#payChips", "PayPay"); await chipOn("#toChips", "現金");
console.log("tabs " + W + "px:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
