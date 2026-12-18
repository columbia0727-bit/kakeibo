// 12/18 4つのレビューの反映（第1・第2段階）と、タブを下に置く試作・予定（仮）の伝え方（node tests/review1218.mjs 390）
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const W = Number(process.argv[2] || 390);
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const bad = [], errs = [];
const ok = (c, m) => { if (!c) bad.push(m); };
const page = async (touch) => { const p = await (await b.newContext({viewport: {width: W, height: 844}, hasTouch: !!touch, isMobile: !!touch})).newPage(); p.on("pageerror", e => errs.push(e.message)); await p.goto(BASE + "?sample"); await p.waitForTimeout(400); return p; };
const txt = (p, s) => p.evaluate(s => document.querySelector(s).innerText, s);

let p = await page();
// タブ名
ok((await p.textContent("#tHome")).trim() === "お金の状況", "タブ名が「お金の状況」");
// 1. 移動を予定に入れたら、口座のバーにも反映して「不足」を消す
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="tmpSec"]'); await p.click("#addTempOut"); await p.waitForTimeout(150);
await p.fill("#tmpName", "大きな買い物"); await p.fill("#tmpAmt", "250000");
await p.evaluate(() => { $("tmpDate").value = addDays(todayIso(), 2); });
await p.locator('#tmpPays button[data-v="PayPay"]').click(); await p.click("#tmpSave"); await p.waitForTimeout(300);
await p.click("#tHome"); await p.click("#cNow"); await p.waitForTimeout(200);
const before = await p.evaluate(() => document.querySelector('#accBars [data-acct="PayPay"]').innerText);
ok(/不足/.test(before), "PayPay が足りない状態を作れる");
await p.locator("#movePlan button", {hasText: "この移動を予定に入れる"}).first().click(); await p.waitForTimeout(300);
const after = await p.evaluate(() => document.querySelector('#accBars [data-acct="PayPay"]').innerText);
ok(!/不足/.test(after) && /移動の予定 ＋/.test(after), "移動を予定に入れると、バーの不足が消えて「移動の予定」が出る：" + after.replace(/\s+/g, " "));
await p.close();

// 2. 金額を隠すと、履歴・予定と振り返りの金額も隠れる（上の目のボタンでも同じ）
p = await page();
await p.click("#hideTop"); await p.waitForTimeout(200);
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.waitForTimeout(300);
ok(!(await p.evaluate(() => /¥\s?[0-9]/.test($("vFixed").textContent))), "隠すと履歴・予定の ¥ の金額が出ない");
ok(!(await p.evaluate(() => [...document.querySelectorAll("#vFixed .cal .a")].some(a => /[0-9]/.test(a.textContent)))), "隠すとカレンダーの金額も出ない");
await p.locator("#pCal button:not(:disabled)").nth(3).click().catch(() => {}); await p.waitForTimeout(200);
ok(!(await p.evaluate(() => /¥\s?[0-9]/.test($("vFixed").textContent))), "隠したまま日付を押しても金額が出ない");
await p.click("#tHome"); await p.click("#cLook"); await p.waitForTimeout(200);
ok(!(await p.evaluate(() => /¥\s?[0-9]|[0-9]万/.test($("pLook").innerText))), "隠すと振り返りの金額も出ない");
await p.click("#hideTop"); await p.waitForTimeout(200);
ok(await p.evaluate(() => /¥[0-9]/.test($("pLook").innerText)), "表示に戻すと振り返りの金額が出る");
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.waitForTimeout(200);
ok(await p.evaluate(() => /¥[0-9]/.test($("vFixed").innerText)), "表示に戻すと履歴・予定の金額が出る");

// 3. 支出→移動→支出で支払方法が変わらない
await p.click("#tAdd"); await p.click("#kindOut"); await p.click("#pcPay"); await p.waitForTimeout(150);
await p.locator('#choiceBg button[data-v="PayPay"]').first().click(); await p.waitForTimeout(150);
await p.click("#kindMove"); await p.click("#kindOut");
ok((await p.textContent("#pcPayText")).trim() === "PayPay", "支出→移動→支出でも支払方法は PayPay のまま");
// 支払方法は横幅いっぱい（名前が切れない）
ok(await p.evaluate(() => { const b = $("pcPayText"); return b.scrollWidth <= b.clientWidth; }), "支払方法の名前が切れない");

// 5. ありえない日付は保存しない（記録・予定）
await p.fill("#amt", "500"); await p.evaluate(() => { $("date").value = "2999-01-01"; });
await p.click("#save"); await p.waitForTimeout(200);
ok(/日付を確かめて/.test(await txt(p, "#saveMsg")), "記録：2999年の日付は止める");
await p.evaluate(() => { $("date").value = todayIso(); }); await p.click("#clearAdd");
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="tmpSec"]'); await p.click("#addTempOut"); await p.waitForTimeout(150);
await p.fill("#tmpName", "x"); await p.fill("#tmpAmt", "1000"); await p.evaluate(() => { $("tmpDate").value = "2999-01-01"; });
await p.click("#tmpSave"); await p.waitForTimeout(200);
ok(await p.isVisible("#tmpBg") && /日付を確かめて/.test(await txt(p, "#tmpMsg")), "予定（仮）：2999年の日付は止める");
await p.click("#tmpClose"); await p.waitForTimeout(150);

// 6. 固定費の件数は、登録数と今月の数を両方書く（年1回の固定費があるとき）
const fxS = await txt(p, "#fxSummary");
const counts = await p.evaluate(() => [state.fixed.length, state.fixed.filter(f => fixedActive(f, monthKey(todayIso()))).length]);
ok(counts[0] === counts[1] ? fxS.startsWith(counts[0] + "件") : fxS.includes(`登録${counts[0]}件（今月は${counts[1]}件）`), "履歴の固定費の件数：" + fxS);

// 4. 予定（仮）：次の収入日より後の予定は、件数にも金額にも入れず、通知で「収入のあと」が変わると伝える
await p.click("#tHome"); await p.click("#cNow"); await p.waitForTimeout(150);
const note0 = await txt(p, "#tempNoteText"), later0 = Number(((await p.textContent("#freeBdBody")).match(/より後の予定（仮）([0-9]+)件/) || [0, 0])[1]);
ok(/^予定（仮）\d+件（支出 −¥[0-9,]+・収入 ＋¥[0-9,]+）を入れた金額です ›$/.test(note0), "使えるお金に、仮の支出と収入も入れた金額だと1行で書く：" + note0);
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="tmpSec"]'); await p.click("#addTempOut"); await p.waitForTimeout(150);
await p.fill("#tmpName", "飲み会"); await p.fill("#tmpAmt", "4000");
await p.evaluate(() => { $("tmpDate").value = addDays(freeMoney().next, 5); });
await p.click("#tmpSave"); await p.waitForTimeout(300);
const tst = await p.evaluate(() => document.querySelector(".toast").innerText);
ok(/収入のあとに使えるお金が¥4,000減ります。次の収入までの金額は変わりません/.test(tst), "次の収入より後の予定は「収入のあと」が変わると伝える：" + tst.replace(/\s+/g, " "));
await p.click("#tHome"); await p.click("#cNow"); await p.waitForTimeout(150);
const note1 = await p.textContent("#freeBdBody");
ok(new RegExp(`より後の予定（仮）${later0 + 1}件は`).test(note1), "次の収入より後の予定は、別に数える：" + note1);
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="tmpSec"]'); await p.click("#addTempOut"); await p.waitForTimeout(150);
await p.fill("#tmpName", "本"); await p.fill("#tmpAmt", "2000");
await p.evaluate(() => { $("tmpDate").value = addDays(todayIso(), 1); });
await p.locator('#tmpPays button[data-v="PayPay"]').click(); await p.click("#tmpSave"); await p.waitForTimeout(300);
ok(/次の収入まで使えるお金は ¥[0-9,]+ → ¥[0-9,]+ です/.test(await p.evaluate(() => document.querySelector(".toast").innerText)), "次の収入までの予定は、使えるお金の前後を出す");

// 「記録する」から予定（仮）を入れる：入れかけた内容のままシートが開き、入れたら記録の欄は空になる
await p.click("#tAdd"); await p.click("#kindOut");
await p.fill("#amt", "6000"); await p.fill("#memo", "忘年会");
await p.click("#addToTemp"); await p.waitForTimeout(200);
ok(await p.isVisible("#tmpBg"), "記録するから予定（仮）のシートが開く");
ok((await p.inputValue("#tmpAmt")) === "6,000" && (await p.inputValue("#tmpName")) === "忘年会", "入れかけた金額と内容が入っている");
await p.evaluate(() => { $("tmpDate").value = addDays(todayIso(), 3); });
const nT = await p.evaluate(() => state.temps.length);
await p.click("#tmpSave"); await p.waitForTimeout(300);
ok(await p.evaluate(n => state.temps.length === n + 1 && state.temps.some(t => t.name === "忘年会" && t.amt === 6000), nT), "予定（仮）に入った");
ok((await p.inputValue("#amt")) === "" && (await p.inputValue("#memo")) === "", "記録の欄は空になる（記録はしていない）");
await p.click("#kindMove"); ok(!(await p.isVisible("#addToTemp")), "移動のときは予定（仮）のボタンを出さない"); await p.click("#kindOut");

// 第2段階：「これ買って大丈夫？」のボタン文字は 4.5:1 以上
await p.click("#tHome"); await p.click("#cNow");
const cr = await p.evaluate(() => {
  const L = c => { const m = c.match(/[\d.]+/g).map(Number).slice(0, 3).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * m[0] + .7152 * m[1] + .0722 * m[2]; };
  const s = getComputedStyle($("buyOpen")), a = L(s.color), c = L(s.backgroundColor);
  return (Math.max(a, c) + .05) / (Math.min(a, c) + .05);
});
ok(cr >= 4.5, "これ買って大丈夫？の文字のコントラスト " + cr.toFixed(2));
await p.close();

// タブを下に置く（お試し）：スマホの幅で画面の下に固定。左右のスワイプでタブを移る。入力中は隠す
p = await page(true);
await p.click("#openSet"); await p.click("#tpBottom"); await p.click("#setClose"); await p.waitForTimeout(200);
const r = await p.evaluate(() => { const t = document.querySelector(".tabs").getBoundingClientRect(); return {bottom: Math.round(t.bottom), h: window.innerHeight, top: Math.round(t.top)}; });
if (W < 900) {
  ok(Math.abs(r.bottom - r.h) <= 1, `下のタブが画面の下端にある（${r.top}〜${r.bottom} / ${r.h}）`);
  const swipe = async (x0, x1) => { await p.evaluate(([x0, x1]) => {
    const el = document.querySelector(".view:not([hidden]) section h2") || document.querySelector(".view:not([hidden])");
    const mk = x => new Touch({identifier: 1, target: el, clientX: x, clientY: 400});
    el.dispatchEvent(new TouchEvent("touchstart", {touches: [mk(x0)], changedTouches: [mk(x0)], bubbles: true}));
    el.dispatchEvent(new TouchEvent("touchend", {touches: [], changedTouches: [mk(x1)], bubbles: true}));
  }, [x0, x1]); await p.waitForTimeout(150); };
  await p.click("#tAdd");
  await swipe(300, 120); ok((await p.getAttribute("#tFixed", "aria-selected")) === "true", "左へスワイプで次のタブ（履歴・予定）");
  await swipe(300, 120); ok((await p.getAttribute("#tHome", "aria-selected")) === "true", "もう一度で お金の状況");
  await swipe(120, 300); ok((await p.getAttribute("#tFixed", "aria-selected")) === "true", "右へスワイプで前のタブ");
  await swipe(5, 300); ok((await p.getAttribute("#tFixed", "aria-selected")) === "true", "画面の端から始めたスワイプでは移らない（iPhone の戻る操作）");
  await p.click("#tAdd"); await p.focus("#amt"); await p.waitForTimeout(100);
  ok(await p.isVisible(".tabs"), "キーボードが出ていない（画面が縮まない）ときはタブを隠さない");
  const vs = p.viewportSize(); await p.setViewportSize({width: vs.width, height: vs.height - 300}); await p.waitForTimeout(150);
  ok(!(await p.isVisible(".tabs")), "入力中にキーボードで画面が縮んだら下のタブを隠す");
  await p.locator("#amt").blur(); await p.setViewportSize(vs); await p.waitForTimeout(150);
  ok(await p.isVisible(".tabs"), "入力が終わるとタブが戻る");
  // 下のタブで本文の最後が隠れない
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(200);
  ok(await p.evaluate(() => { const f = document.querySelector(".foot") || [...document.querySelectorAll(".wrap > *")].filter(x => x.offsetParent).pop(); return f.getBoundingClientRect().bottom <= document.querySelector(".tabs").getBoundingClientRect().top + 1; }), "一番下までスクロールしても、最後の行がタブに隠れない");
} else {
  ok(r.top < 300, "PC の幅ではタブは上のまま");
}
await p.click("#openSet"); await p.click("#tpTop"); await p.click("#setClose"); await p.waitForTimeout(150);
ok((await p.evaluate(() => document.querySelector(".tabs").getBoundingClientRect().top)) < 300, "「画面の上」に戻せる");
await p.close();

await b.close();
if (errs.length) bad.push("ページのエラー: " + errs.join(" / "));
console.log(bad.length ? `review1218 ${W}: NG\n` + bad.join("\n") : `review1218 ${W}: OK`);
process.exit(bad.length ? 1 : 0);
