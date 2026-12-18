// 12/18 2回目のレビューで見つかった「数字や答えが間違って見える」不具合の確認：node tests/review1218b.mjs 390
const { chromium } = await import(process.env.PW || "playwright");
const W = Number(process.argv[2] || 390);
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const errs = [], bad = [];
const ok = (c, label) => { if (!c) bad.push(label); };
const p = await (await b.newContext({viewport: {width: W, height: 844}})).newPage();
p.on("pageerror", e => errs.push(e.message));
const ev = (f, a) => p.evaluate(f, a);
const txt = s => p.textContent(s);

// 1. 使い始め（残高8万・給料20万・家賃5万、記録なし）の「これ買って大丈夫？」
await p.goto(BASE); await ev(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(300);
await p.click("#wEmpty"); await p.waitForTimeout(200);
await p.locator("#suBank input").nth(0).fill("80000"); await p.click("#suNext");
await p.fill("#suIncAmt", "200000"); await p.click("#suNext");
await p.click("#suFxPre button:has-text('家賃')"); await p.locator("#suFx input.num").nth(0).fill("50000"); await ev(() => { su.fx[0].day = 21; });
await p.click("#suNext"); await p.click("#suNext"); await p.waitForTimeout(200);
ok(/準備ができました/.test(await txt("#toast")), "はじめの設定のあと、次の一歩を知らせる");
await p.click("#tAdd");
ok(await p.isHidden("#bankForm"), "はじめの設定で残高を入れたら、記録する画面の残高の欄は閉じている");
const free = await ev(() => freeMoney().free);
await ev(() => openBuy()); await p.fill("#buyAmt", "500"); await p.waitForTimeout(4500);
const ans = await txt("#buyAns");
ok(ans.includes(`残り ¥${(free - 500).toLocaleString("ja-JP")}`) && /生活費はまだ入っていません/.test(ans), "記録が少なくても、まず残りの金額を出す：" + ans);
ok(await p.isVisible("#buyLiv"), "「1日の生活費を仮に入れる」を出す");
ok(await p.isHidden("#buyWhenOk"), "払える方法があるときは「足りる見込みの日が見つかりません」を一番上に出さない");
await p.click('#buyPays button:has-text("PayPay")'); await p.waitForTimeout(400);
const ans2 = await txt("#buyAns");
ok(/^PayPayだと足りません（.+）。/.test(ans2) && !/ほかの払い方でも足りません/.test(ans2) && /メイン銀行なら払えますが、注意があります/.test(ans2), "ほかが「注意」なら「ほかでも足りません」と言わない：" + ans2);
ok(await p.isVisible("#buyTry") && (await txt("#buyTry")) === "メイン銀行で試す", "答えの下に、ほかの払い方で試すボタン");
await p.click("#buyTry"); await p.waitForTimeout(300);
ok(await ev(() => buy.pay === "メイン銀行" && document.querySelector("#buyList details").dataset.method === "メイン銀行"), "ボタン1回でその払い方に切り替わる");
ok(/PayPay.*お金が入る予定がありません/.test(await ev(() => document.querySelector('#buyList details[data-method="PayPay"] .buyEarly').textContent)), "お金が入る予定のない口座は、その理由を出す");
await p.click("#buyClose");
// 比べた結果と一文が食い違わない（どの払い方を選んでも）
ok(await ev(() => { const base = simulate(null), live = dailyLiving(); const all = buyMethods().map(m => judgeBuy(m, 8000, todayIso(), base, live));
  return all.every(sel => { const a = buyAnswer(sel, all.filter(r => r !== sel)); const others = all.filter(r => r !== sel);
    return !(/ほかの払い方でも足りません/.test(a) && others.some(r => r.level !== "short")); }); }), "「ほかの払い方でも足りません」は、ほかが全部「足りない」ときだけ");

// 2. 振り返り：今日までは今日までの日付だけ・月末の見込みに予定の収入
await p.goto(BASE + "?sample"); await p.waitForTimeout(400);
await p.click("#tHome"); await p.click("#cLook"); await p.waitForTimeout(150);
const e0 = await ev(() => digits($("lExp").textContent));
await ev(() => { state.tx.push({id: "fut", date: addDays(todayIso(), 3), cat: "会食", memo: "未来", amt: 9876, pay: "PayPay", at: Date.now()}); renderAll(); renderLook(); });
ok(await ev(() => digits($("lExp").textContent)) === e0, "今日より後の日付の記録は「今日まで」に入れない");
ok(/明日からの日付の記録1件/.test(await txt("#lNote")), "入れていないことを書く：" + await txt("#lNote"));
const pInc = await ev(() => sum(pendingIncomes(monthKey(todayIso())), e => e.amt));
ok(pInc > 0, "サンプルには月末までの予定の収入がある");
const i0 = await ev(() => digits($("lInc").textContent));
await p.click("#lEnd"); await p.waitForTimeout(100);
ok(Number(await ev(() => digits($("lInc").textContent))) === Number(i0) + pInc, "月末の見込みには予定の収入も足す");
ok(/まだの収入 ＋¥/.test(await txt("#lNote")) && /予定（仮）は入れていません/.test(await txt("#lNote")), "何を足したかを書く：" + await txt("#lNote"));
ok(await ev(() => { const k = monthKey(todayIso()), t = document.querySelector("#lTrend svg"); return !!t; }), "月ごとのグラフも描ける");
await p.click("#lToday");

// 3. 「収入のあと」の予定（仮）の件数は、計算の期間に入るものだけ
await p.click("#cNow");
const far = await ev(() => { const f = freeMoney(); const card = S().cards[0]; let d = addDays(f.next, 1), w;
  for (let i = 0; i < 40; i++) { w = tempWhen({kind: "out", pay: card, date: d}); if (w.date >= f.afterEnd) break; d = addDays(d, 1); }
  return {d, card, w: w.date, end: f.afterEnd}; });
const n0 = await ev(() => (/(\d+)件は「収入のあと」/.exec($("tempNoteText").textContent) || [0, "0"])[1]);
const f0 = await ev(() => Number((/より先の(\d+)件/.exec($("tempNoteText").textContent) || [0, "0"])[1]));
await ev(t => { state.temps.push({id: "farT", kind: "out", name: "遠いカード払い", amt: 10000, date: t.d, pay: t.card}); renderAll(); }, far);
const note = await txt("#tempNoteText");
ok((/(\d+)件は「収入のあと」/.exec(note) || [0, "0"])[1] === n0 && note.includes(`より先の${f0 + 1}件は、まだ計算に入れていません`), `期間より先のカード払いは「収入のあと」に数えない（${far.w}）：` + note);

// 4. 履歴・予定の説明：カード・固定費も「？」、固定費は今月の一覧
await p.click("#tFixed");
for (const s of ["billSec", "fxSec"]) {
  await p.click(`#fxNav [data-go="${s}"]`);
  ok(await p.isVisible(`#${s} .helpBtn`) && await p.isHidden(`#${s} p.secHelp`), `${s}：データがあれば説明は「？」で開く`);
}
ok(await ev(() => document.querySelectorAll("#fxMonth .line").length) > 0, "固定費は今月の分を一覧で出す");

console.log(`review1218b ${W}px:`, bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
process.exit(bad.length || errs.length ? 1 : 0);
