// 選んでいるものの色（aria-pressed）が、同じ選択の中で2つ以上付かないかを全画面で確かめる（node tests/pressed.mjs）
// 12/11「今日」と「日付を選ぶ」の両方に色が付いた・日付の表で「月初（1日）」と「1」の両方に色が付いた
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const p = await (await b.newContext({viewport:{width:390,height:844}})).newPage();
const errs=[]; p.on("pageerror", e=>errs.push(e.message));
await p.goto(BASE + "?sample"); await p.waitForTimeout(400);
const found = new Set();
const scan = async (where) => { const r = await p.evaluate(() => {
  const out = [];
  document.querySelectorAll("[role=group], .seg, .chips, .pickPanel, .cal, .pickGrid, .pickQuick").forEach(g => {
    if (!g.offsetParent) return;
    const on = [...g.querySelectorAll("button[aria-pressed=true]")].filter(x => x.offsetParent && !x.matches(".saveTog,.eyeBtn") && (x.closest("[role=group], .seg, .chips, .pickPanel, .cal") === g || g.matches(".pickPanel")));
    if (on.length > 1) out.push((g.id || g.className) + ": " + on.map(x => x.textContent.trim().slice(0, 12)).join(" / "));
  });
  return out; }); r.forEach(x => found.add(where + " → " + x)); };
// 押せる選択ボタンを全部押していく
const clickAll = async (root, where) => {
  const n = await p.locator(`${root} button[aria-pressed]:visible`).count();
  for (let i = 0; i < n; i++) {
    const loc = p.locator(`${root} button[aria-pressed]:visible`).nth(i);
    if (!(await loc.count())) break;
    const cls = await loc.getAttribute("class") || "";
    if (/saveTog|eyeBtn/.test(cls)) continue;
    try { await loc.click({timeout: 1500}); } catch (_) { continue; }
    await p.waitForTimeout(80); await scan(where);
  }
};
const openPickers = async (root, where) => {
  const n = await p.locator(`${root} .pickBtn:visible`).count();
  for (let i = 0; i < n; i++) { const pb = p.locator(`${root} .pickBtn:visible`).nth(i); try { await pb.click({timeout:1500}); await p.waitForTimeout(80); await clickAll(`${root} .pickPanel`, where + " picker" + i);
    // reopen and click again on another value
    await pb.click({timeout:1500}); await scan(where + " picker" + i + " reopened"); await pb.click({timeout:1500}); } catch (_) {} }
};
const esc = async () => { for (let i = 0; i < 3; i++) { await p.keyboard.press("Escape"); await p.waitForTimeout(60); } await p.evaluate(() => { closeSetPages(); if (!$("setBg").hidden) closeSettings(true); }); };
const sec = async (name, fn) => { try { await fn(); } catch (e) { found.add("（点検できず）" + name + ": " + e.message.split("\n")[0]); } await esc(); };
for (const t of ["tAdd","tFixed","tHome"]) await sec(t, async () => { await p.click("#"+t); await clickAll(`#${t==="tAdd"?"vAdd":t==="tFixed"?"vFixed":"vHome"}`, t); });
for (const o of ["#pcCat","#pcPay"]) await sec("choice"+o, async () => { await p.click("#tAdd"); await p.click("#kindOut"); await p.click(o); await clickAll("#choiceBg", "choice "+o); });
await sec("固定費", async () => { await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="fxSec"]'); await p.click("#addFx2"); await clickAll("#fxBg", "固定費"); await openPickers("#fxBg", "固定費"); });
await sec("収入", async () => { await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="incSec"]'); await p.click("#addInc"); await clickAll("#incBg", "収入"); await openPickers("#incBg", "収入"); await p.click("#iOnce"); await clickAll("#incBg", "収入1回"); });
await sec("予定（仮）", async () => { await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="tmpSec"]'); await p.click("#addTempOut"); await clickAll("#tmpBg", "予定（仮）"); await p.click("#tmpKIn"); await clickAll("#tmpBg", "予定（仮）収入"); });
await sec("予定カレンダー", async () => { await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); for (let i = 3; i < 12; i += 4) { await p.locator("#pCal button").nth(i).click(); await scan("予定カレンダー"); } });
await sec("修正", async () => { await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.evaluate(() => openEdit(state.tx.find(t => t.cat === "美食"))); await clickAll("#editBg", "修正"); });
await sec("修正移動", async () => { await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.evaluate(() => openEdit(state.tx.find(t => t.cat === "移動"))); await clickAll("#editBg", "修正移動"); });
await sec("カード利用", async () => { await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.evaluate(() => openCu(state.cardUses[0])); await clickAll("#cuBg", "カード利用"); await openPickers("#cuBg", "カード利用"); });
await sec("振り返り", async () => { await p.click("#tHome"); await p.click("#cLook"); await clickAll("#pLook", "振り返り"); for (let i = 3; i < 12; i += 4) { await p.locator("#pLook .cal button").nth(i).click(); await scan("振り返りカレンダー"); } await p.click("#cNow"); });
await sec("buy", async () => { await p.click("#tHome"); await p.click("#buyOpen"); await p.fill("#buyAmt","30000"); await p.press("#buyAmt","Enter"); await p.waitForTimeout(300);
  for (const id of ["buyPick","buyToday","buyPick","buyTomorrow","buyPick"]) { await p.click("#"+id); await scan("buy "+id); } });
await sec("設定", async () => { await p.click("#openSet"); await p.waitForTimeout(200); await clickAll("#setBg", "設定"); await openPickers("#setBg", "設定"); });
for (const pg of ["pgAcc", "pgCard", "pgCat", "pgBudget", "pgInc", "pgFx", "pgLock", "pgData", "pgView"]) await sec("設定 " + pg, async () => { await p.evaluate(pg => openSetPage(pg), pg); await p.waitForTimeout(150); await clickAll("#" + pg, pg); await openPickers("#" + pg, pg); });
await sec("はじめの設定", async () => { await p.goto(BASE); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.click("#wEmpty"); await p.waitForTimeout(200);
  for (let i = 0; i < 4; i++) { if (i === 2) { await p.click("#suFxPre button >> nth=0"); } await clickAll("#setupBg", "はじめの設定" + i); await openPickers("#setupBg", "はじめの設定" + i); if (await p.isVisible("#suNext")) await p.click("#suNext"); } });
await sec("書き出し", async () => { await p.evaluate(() => openExport()); await clickAll("#expBg", "書き出し"); await p.click("#expClose"); });
await sec("報告", async () => { await p.goto(BASE + "?sample"); await p.waitForTimeout(300); await p.evaluate(() => { Object.assign(FEEDBACK, {url: "https://forms.example.test/formResponse", kind: "entry.1", text: "entry.2"}); openFeedback("fbBug"); }); await clickAll("#fbBg", "報告"); });
await sec("ロック", async () => { await p.evaluate(async () => { await lkEnable("1234", newRecovery(), null); }); await p.evaluate(() => openSetPage("pgLock")); await p.waitForTimeout(200);
  await clickAll("#lockBox", "ロック"); await p.waitForTimeout(300); await scan("ロック"); });
console.log("pressed:", found.size ? "NG\n" + [...found].join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (found.size || errs.length) process.exit(1);
