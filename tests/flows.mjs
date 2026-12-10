// 主な操作を一通り動かして、結果が正しいかを確かめる（node tests/flows.mjs）
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const ctx = await b.newContext({viewport: {width: 390, height: 844}});
const p = await ctx.newPage(); const errs = [], bad = [];
p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
const ok = (c, label) => { if (!c) bad.push(label); };
const ev = f => p.evaluate(f);

// 1. 旧データ（version 2）が消えずに引き継がれ、元データも保管される
await p.goto(BASE);
const v2 = {version: 2, settings: {accounts: ["銀行A", "PayPay"], cats: ["食費", "住居"], cards: [], cardInfo: {}, save: 10000, nextDate: "2099-12-25", nextAmt: 200000, lastExport: Date.now()},
  tx: [{id: "a", date: "2026-12-01", memo: "x", cat: "食費", amt: 1000, pay: "PayPay", at: 1}], cardUses: [], fixed: [], balances: [{id: "b", date: "2026-12-01", at: 2, vals: {"銀行A": 300000, "PayPay": 5000}}]};
await p.evaluate(d => { localStorage.clear(); localStorage.setItem("kakeibo-v1", JSON.stringify(d)); }, v2);
await p.reload(); await p.waitForTimeout(300);
ok(await ev(() => state.tx.length === 1 && state.incomes.length === 1 && !state.settings.nextDate), "旧データの引き継ぎ");
ok(await ev(() => JSON.parse(JSON.parse(localStorage.getItem("kakeibo-backup")).raw).version === 2), "旧データの保管");

// 2. はじめから：はじめの設定
await p.evaluate(() => localStorage.clear()); await p.reload(); await p.click("#wEmpty"); await p.waitForTimeout(200);
await p.click("#suNext"); await p.locator("#suBank input").nth(0).fill("100000"); await p.click("#suNext");
await p.click("#suIncDay .pickBtn"); await p.click("#suIncDay .pickPanel button:has-text('月末')");
await p.fill("#suIncAmt", "250000"); await p.click("#suNext"); await p.click("#suCardNo"); await p.click("#suNext"); await p.click("#suNext");
ok(await ev(() => state.incomes[0] && state.incomes[0].day === 31 && state.incomes[0].amt === 250000), "はじめの設定で収入が入る");

// 3. 記録する：記録・取り消し・移動・新しく作る
await p.click("#tAdd"); await p.fill("#amt", "500"); await p.click("#save");
ok(await ev(() => state.tx.length === 1), "支出の記録");
await p.click("#toast button"); ok(await ev(() => state.tx.length === 0), "取り消す");
await p.click("#kindMove"); ok(await p.isHidden("#memoWrap"), "移動では内容欄を出さない");
await p.fill("#amt", "3000"); await p.click("#save");
ok(await ev(() => state.tx[0].cat === "移動" && state.tx[0].to), "移動の記録");
await p.click("#kindOut");
await p.click("#pcPay"); await p.locator("#payChips .addNew").click(); await p.locator("#payChips .newPay .seg button").nth(1).click();
await p.locator("#payChips .newPay input").fill("テストカード"); await p.locator("#payChips .newPay .btn.primary").click();
ok(await ev(() => state.settings.cards.includes("テストカード") && pay === "テストカード"), "その場でカードを作る");
ok(await p.isHidden("#choiceBg") && (await p.textContent("#pcPayText")) === "テストカード", "作ったら閉じて表示が変わる");
await p.click("#pcCat"); await p.locator("#catChips .addNew").click(); await p.locator("#catChips .newPay input").fill("ペット"); await p.locator("#catChips .newPay .btn.primary").click();
ok(await ev(() => state.settings.cats.includes("ペット") && cat === "ペット"), "その場でカテゴリを作る");

// 4. 固定費：日付・期間の選択、月ごとの金額
await p.click("#tFixed"); await p.click("#addFx2");
await p.fill("#fName", "家賃"); await p.fill("#fAmt", "60000");
await p.click("#fDay .pickBtn"); await p.click("#fDay .pickPanel button:has-text('月末')");
ok(await ev(() => pickVal("fFrom") === monthKey(todayIso())), "いつからの初期値は今月");
await p.click("#fTo .pickBtn"); ok(await p.locator("#fTo .pickPanel button:disabled").count() > 0, "いつまでは、いつからより前を選べない");
await p.click("#fTo .pickNav button[aria-label='次の年']"); await p.click("#fTo .pickPanel button:has-text('3月')");
await p.click("#fSave");
ok(await ev(() => state.fixed.length === 1 && state.fixed[0].day === 31 && state.fixed[0].to), "固定費の保存");

// 5. 設定：全画面・確認してから・× の確認・週のはじまり
await p.click("#openSet"); await p.waitForTimeout(200);
await p.click("#stSetup"); ok(await p.isHidden("#setupBg") && await p.locator("#setBg .delAsk").count() === 1, "はじめの設定のやり直しは確認してから");
await p.click("#wsMon"); ok(await ev(() => document.querySelector("#pCal .wd").textContent === "月"), "週のはじまり");
await p.locator("#stAcc .edRow").first().locator("button[aria-label$='を消す']").click();
ok(await p.locator("#stAcc .delAsk").count() === 1, "使っている口座を消すときは確認");
await p.click("#stWipe"); ok(await p.isDisabled("#wipeYes"), "すべて消すは「消す」と入力するまで押せない"); await p.click("#wipeNo");
await p.click("#setClose");

// 6. サンプルは別ページで、自分のデータに触れない
const before = await ev(() => localStorage.getItem("kakeibo-v1"));
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await p.click("#tAdd"); await p.fill("#amt", "999"); await p.click("#save");
ok(await ev(() => state.sample) && (await ev(() => localStorage.getItem("kakeibo-v1"))) === before, "サンプルは自分のデータに触れない");

// 7. 予定・修正のカレンダー：日付をタップすると、その日の記録が出て修正できる
await p.click("#tFixed"); await p.locator("#pCal button").nth(0).click();
ok(await p.locator("#pCalDay .line.tap").count() > 0, "カレンダーの日付から記録を開ける");

ok((await p.textContent("#tFixed")).includes("履歴・予定"), "タブ名は「履歴・予定」");
// 8. 消えたはずのメッセージが残らない
await p.waitForTimeout(6500);
ok(await ev(() => !document.getElementById("toast") || getComputedStyle($("toast")).visibility === "hidden"), "メッセージが消える");

// 9. 使えるお金の内訳・マイナス入力・選択肢の色・収入の確認通知・CSVの要確認（レビューで見つかった点）
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await p.click("#tHome"); ok(await p.isVisible("#freeBd"), "計算の内訳がある");
ok(await ev(() => /期間/.test($("freeBdBody").textContent) && /＝ 使えるお金/.test($("freeBdBody").textContent)), "内訳に期間と結果");
ok(await ev(() => /これからの固定費/.test($("expPrev").textContent)), "今月の支出に、これからの固定費を分けて表示");
await p.click("#tAdd"); await p.fill("#amt", ""); await p.type("#amt", "-500");
ok(await p.locator(".minusWarn").count() === 1, "マイナスを入れたら知らせる");
ok(await ev(() => getComputedStyle(document.querySelector("#catChips button[aria-pressed=true]")).backgroundColor) === await ev(() => getComputedStyle($("save")).backgroundColor), "選んでいるカテゴリは緑");
ok(await ev(() => {
  const t = todayIso(), key = monthKey(t), d = Number(t.slice(8));
  state.incomes = [{id: "g", name: "給料", amt: 200000, day: d, rule: "keep", account: "メイン銀行", from: "", to: ""}, {id: "s", name: "副業", amt: 20000, day: d, rule: "keep", account: "メイン銀行", from: "", to: ""}];
  state.plans = []; state.tx = state.tx.filter(x => x.cat !== "収入");
  state.tx.push({id: "z", date: t, memo: "副業", cat: "収入", amt: 20000, pay: "メイン銀行", at: Date.now()});
  const m = missedIncomes(); return m.length === 1 && m[0].name === "給料";
}), "同じ口座の別の入金では、給料の確認が消えない");
ok(await ev(() => {
  csv = {rows: [["2026-12-01", "店B", "500"], ["2026-12-01", "店A", "500"]], cols: {dateCol: 0, memoCol: 1, amtCol: 2}, card: "クレジットカード"};
  state.cardUses.push({id: "q", date: "2026-12-01", card: "クレジットカード", amt: 500, cat: "食費", memo: "店A", at: 1});
  const it = csvItems(); return it[0].maybe && !it[0].dup && it[1].dup;
}), "CSV：内容が違えば要確認、同じなら登録済み");

console.log("flows:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
