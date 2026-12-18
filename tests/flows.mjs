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
ok(await p.textContent("#suTitle") === "今の残高" && await p.textContent("#suStep") === "1 / 4", "はじめの設定は残高から（4つの手順）");
await p.locator("#suBank input").nth(0).fill("100000"); await p.click("#suNext");
await p.click("#suIncDay .pickBtn"); await p.click("#suIncDay .pickPanel button:has-text('月末')");
await p.fill("#suIncAmt", "250000"); await p.click("#suNext");
ok(await p.textContent("#suTitle") === "毎月の引き落とし", "3つ目は毎月の引き落とし");
await p.click("#suFxPre button:has-text('家賃')"); await p.click("#suNext");
ok(await p.isVisible("#suMsg") && /金額/.test(await p.textContent("#suMsg")), "金額のない引き落としは知らせる");
await p.locator("#suFx input.num").nth(0).fill("60000"); await p.click("#suNext");
ok(await ev(() => state.fixed.length === 1 && state.fixed[0].name === "家賃" && state.fixed[0].amt === 60000 && state.fixed[0].cat === "住居" && state.fixed[0].day === 27), "はじめの設定で引き落とし（固定費）が入る");
ok(await p.getAttribute("#suCardNo", "aria-pressed") === "true" && await p.isHidden("#suCardWrap"), "カードは最初「使っていない」で、入力欄は閉じている");
await p.click("#suNext");
ok(await ev(() => state.incomes[0] && state.incomes[0].day === 31 && state.incomes[0].amt === 250000), "はじめの設定で収入が入る");
ok(await p.isHidden("#setupBg") && await p.isVisible("#pNow") && await ev(() => !S().cards.length), "終えたらすぐ使えるお金を見せる（カードなし）");
await ev(() => { change(st => st.fixed = []); renderAll(); });   // この先の固定費の確認のため、はじめの設定で入れた分は外す

// 3. 記録する：記録・取り消し・移動・新しく作る
await p.click("#tAdd"); await p.fill("#amt", "500"); await p.click("#save");
ok(await ev(() => state.tx.length === 1), "支出の記録");
await p.click("#toast button.undo"); ok(await ev(() => state.tx.length === 0), "取り消す");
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
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="fxSec"]'); await p.click("#addFx2");
await p.fill("#fName", "家賃"); await p.fill("#fAmt", "60000");
await p.click("#fDay .pickBtn"); await p.click("#fDay .pickPanel button:has-text('月末')");
ok(await ev(() => pickVal("fFrom") === monthKey(todayIso())), "いつからの初期値は今月");
await p.click("#fTo .pickBtn"); ok(await p.locator("#fTo .pickPanel button:disabled").count() > 0, "いつまでは、いつからより前を選べない");
await p.click("#fTo .pickNav button[aria-label='次の年']"); await p.click("#fTo .pickPanel button:has-text('3月')");
await p.click("#fSave");
ok(await ev(() => state.fixed.length === 1 && state.fixed[0].day === 31 && state.fixed[0].to), "固定費の保存");

// 5. 設定：全画面・確認してから・× の確認・週のはじまり
await p.click("#openSet"); await p.waitForTimeout(200);
ok(await p.isVisible("#stSample") && (await p.locator("#stSample").boundingBox()).height >= 44, "自分のデータの設定では「サンプルを見る」を出す");
await p.click('.setItem[data-page="pgView"]'); await p.waitForTimeout(150);
await p.click("#wsMon"); ok(await ev(() => document.querySelector("#pCal .wd").textContent === "月"), "週のはじまり");
await p.click("#pgView .setBack"); await p.waitForTimeout(100);
await p.click('.setItem[data-page="pgData"]'); await p.waitForTimeout(150);
await p.click("#stSetup"); ok(await p.isHidden("#setupBg") && await p.locator("#pgData .delAsk:visible").count() === 1, "はじめの設定のやり直しは確認してから");
await p.click("#stWipe"); ok(await p.isDisabled("#wipeYes"), "すべて消すは「消す」と入力するまで押せない"); await p.click("#wipeNo");
await p.click("#pgData .setBack"); await p.waitForTimeout(100);
await p.click('.setItem[data-page="pgAcc"]'); await p.waitForTimeout(150);
await p.locator("#stAcc .edRow").first().locator("button[aria-label$='を消す']").click();
ok(await p.locator("#stAcc .delAsk").count() === 1, "使っている口座を消すときは確認");
await ev(() => { prepSettings(); closeSetPages(); });
await p.click("#setClose");

// 6. サンプルは別ページで、自分のデータに触れない
const before = await ev(() => localStorage.getItem("kakeibo-v1"));
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await p.click("#tAdd"); await p.fill("#amt", "999"); await p.click("#save");
ok(await ev(() => state.sample) && (await ev(() => localStorage.getItem("kakeibo-v1"))) === before, "サンプルは自分のデータに触れない");
await ev(() => openSettings()); await p.waitForTimeout(150);
ok(await ev(() => $("stSample").hidden), "サンプルのページでは「サンプルを見る」を出さない");
await ev(() => closeSettings(true));

// 7. 予定・修正のカレンダー：日付をタップすると、その日の記録が出て修正できる
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.locator("#pCal button").nth(0).click();
ok(await p.locator("#pCalDay .line.tap").count() > 0, "カレンダーの日付から記録を開ける");

ok((await p.textContent("#tFixed")).includes("履歴・予定"), "タブ名は「履歴・予定」");
// 8. 消えたはずのメッセージが残らない
await p.waitForTimeout(6500);
ok(await ev(() => !document.getElementById("toast") || getComputedStyle($("toast")).visibility === "hidden"), "メッセージが消える");

// 9. 使えるお金の内訳・マイナス入力・選択肢の色・収入の確認通知・CSVの要確認（レビューで見つかった点）
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await p.click("#tHome"); ok(await p.isVisible("#freeBd"), "計算の内訳がある");
ok(await ev(() => /期間/.test($("freeBdBody").textContent) && /＝ 使えるお金/.test($("freeBdBody").textContent)), "内訳に期間と結果");
ok(await ev(() => { showChk("look"); renderLook(); const t = $("lNote").textContent; showChk("now"); return /まだ引き落とされていない固定費/.test(t); }), "振り返りで、これからの固定費を入れたかどうかを分けて表示");
await p.click("#tAdd"); await p.fill("#amt", ""); await p.type("#amt", "-500");
ok(await p.locator(".minusWarn").count() === 1, "マイナスを入れたら知らせる");
ok(await ev(() => getComputedStyle(document.querySelector("#catChips button[aria-pressed=true]")).backgroundColor) === await ev(() => getComputedStyle($("save")).backgroundColor), "選んでいるカテゴリは緑");
ok(await ev(() => {
  const t = todayIso(), key = monthKey(t), d = Number(t.slice(8));
  state.incomes = [{id: "g", name: "給料", amt: 200000, day: d, rule: "keep", account: "プライベートバンク", from: "", to: ""}, {id: "s", name: "副業", amt: 20000, day: d, rule: "keep", account: "プライベートバンク", from: "", to: ""}];
  state.plans = []; state.tx = state.tx.filter(x => x.cat !== "収入");
  state.tx.push({id: "z", date: t, memo: "副業", cat: "収入", amt: 20000, pay: "プライベートバンク", at: Date.now()});
  const m = missedIncomes(); return m.length === 1 && m[0].name === "給料";
}), "同じ口座の別の入金では、給料の確認が消えない");
ok(await ev(() => {
  csv = {rows: [["2026-12-01", "店B", "500"], ["2026-12-01", "店A", "500"]], cols: {dateCol: 0, memoCol: 1, amtCol: 2}, card: "ブラックカード"};
  state.cardUses.push({id: "q", date: "2026-12-01", card: "ブラックカード", amt: 500, cat: "食費", memo: "店A", at: 1});
  const it = csvItems(); return it[0].maybe && !it[0].dup && it[1].dup;
}), "CSV：内容が違えば要確認、同じなら登録済み");
ok(await ev(() => {
  // 手で 12/10 に記録した ¥1,980 と、明細の 12/12 の ¥1,980（2日ずれ）。12/15 の ¥1,980（5日ずれ）と ¥2,000 は別の利用
  csv = {rows: [["2026-12-12", "書店", "1980"], ["2026-12-15", "書店", "1980"], ["2026-12-11", "店C", "2000"]], cols: {dateCol: 0, memoCol: 1, amtCol: 2}, card: "ブラックカード"};
  state.cardUses.push({id: "n1", date: "2026-12-10", card: "ブラックカード", amt: 1980, cat: "趣味", memo: "本", at: 1});
  const it = csvItems(); state.cardUses = state.cardUses.filter(c => c.id !== "n1");
  return it[0].near && /12\/10に同じ金額の「本」が登録済み（2日ずれ）/.test(it[0].maybe) && !it[1].maybe && !it[2].maybe;
}), "CSV：前後3日以内で同じ金額の利用は要確認（1つの記録は1行だけに当てる）");
ok(await ev(() => {
  // 同じ日の一致を、近い日の行に先に取られない
  csv = {rows: [["2026-12-09", "店D", "700"], ["2026-12-10", "店D", "700"]], cols: {dateCol: 0, memoCol: 1, amtCol: 2}, card: "ブラックカード"};
  state.cardUses.push({id: "n2", date: "2026-12-10", card: "ブラックカード", amt: 700, cat: "食費", memo: "店D", at: 1});
  const it = csvItems(); state.cardUses = state.cardUses.filter(c => c.id !== "n2");
  return !it[0].maybe && it[1].dup;
}), "CSV：同じ日の一致を優先する");

// 10. 2回目のレビューで見つかった点：口座の不足・残高記録後の過去日付・カード固定費のひも付け・月をまたぐ休日・初回表示
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
ok(await p.isVisible("#vHome") && await p.isVisible("#freeAmt"), "サンプルは「使えるお金」から開く");
ok(await p.isHidden("#bankForm"), "残高の入力欄はふだん閉じている");
await p.click("#tAdd"); await p.click("#bankOpen"); ok(await p.isVisible("#bankInputs input"), "「残高を更新する」で開く");
// 合計は足りていても、引き落とし口座が0円なら不足を出す
ok(await ev(() => {
  const t = todayIso(), tm = addDays(t, 1);
  state.fixed.push({id: "t1", cat: "その他", name: "テスト引き落とし", amt: 5000, method: "プライベートバンク", day: Number(tm.slice(8)), rule: "keep", from: "", to: ""});
  state.balances.push({id: "bb", date: t, at: Date.now() - 1000, vals: {"プライベートバンク": 0, "資産運用口座": 0, "PayPay": 0, "金庫の現金": 200000000}});
  renderAll(); const f = freeMoney();
  return f.free > 0 && f.shorts.some(i => i.name === "テスト引き落とし" && i.short === 5000);
}), "使えるお金がプラスでも、引き落とし口座の不足を見つける");
await p.click("#tHome");
ok(await p.isVisible("#shortWarn") && /プライベートバンク/.test(await p.textContent("#shortWarn")), "不足の注意を出す");
ok(await p.locator("#sched .c.warn", {hasText: "不足"}).count() > 0, "引き落とし一覧にも不足を出す");
await p.click("#shortMove"); await p.waitForTimeout(300);
ok(await p.isVisible("#movePlan") && /今日、金庫の現金 → プライベートバンクへ ¥[0-9,]+/.test(await p.textContent("#movePlan")), "不足の口座への移動プランを出す");
await p.click("#tAdd");
// 残高を記録したあとに、それより前の日付の支出を入れる
await p.click("#kindOut");
const tot0 = await ev(() => estimate(todayIso(), Date.now()).total);
await p.fill("#date", await ev(() => addDays(todayIso(), -1))); await p.fill("#amt", "1000"); await p.click("#save");
ok(await p.isVisible("#balAsk"), "残高の記録より前の日付なら、反映済みかを聞く");
await p.click("#balAskYes");
ok(await ev(() => state.tx[state.tx.length - 1].inBal === true), "反映済みの印が付く");
ok(await ev(() => estimate(todayIso(), Date.now()).total) === tot0, "反映済みなら残高は変わらない");
await p.fill("#date", await ev(() => addDays(todayIso(), -1))); await p.fill("#amt", "1000"); await p.click("#save"); await p.click("#balAskNo");
ok(await ev(() => estimate(todayIso(), Date.now()).total) === tot0 - 1000, "まだなら残高から引く");
await p.fill("#date", await ev(() => todayIso())); await p.fill("#amt", "300"); await p.click("#save");
ok(await p.isHidden("#balAsk") && await ev(() => estimate(todayIso(), Date.now()).total) === tot0 - 1300, "今日記録した残高のあとの今日の支出は、聞かずに引く");
ok(await ev(() => { state.balances.push({id: "b2", date: addDays(todayIso(), -2), at: Date.now() + 5, vals: {"プライベートバンク": 0, "資産運用口座": 0, "PayPay": 0, "金庫の現金": 100}}); return true; }), "");
await p.fill("#date", await ev(() => addDays(todayIso(), -2))); await p.fill("#amt", "300"); await p.click("#save");
ok(await p.isVisible("#balAsk"), "残高を記録した日（今日以外）と同じ日付なら聞く");
await p.click("#balAskNo"); await ev(() => { state.balances = state.balances.filter(b => b.id !== "b2"); });
// カード払いの固定費は、同じ金額の別の買い物では消えない。ひも付けたときだけ消える
ok(await ev(() => {
  const key = monthKey(todayIso()), c = "ブラックカード";
  state.cardUses = state.cardUses.filter(u => u.amt !== 2980);
  state.cardUses.push({id: "u1", date: todayIso(), card: c, amt: 2980, cat: "食費", memo: "関係ない買い物", at: 1});
  const a = cardFixedPending(c, key).some(f => f.name === "スマホ");
  state.cardUses.find(u => u.id === "u1").fx = state.fixed.find(f => f.name === "スマホ").id;
  const b2 = !cardFixedPending(c, key).some(f => f.name === "スマホ");
  return a && b2;
}), "カード固定費：同じ金額の別の利用では消えず、ひも付けたら消える");
await p.click("#kindOut"); await p.fill("#date", await ev(() => todayIso()));
await ev(() => { state.cardUses = state.cardUses.filter(u => u.id !== "u1"); pay = "ブラックカード"; renderAddChips(); });
await p.fill("#amt", "2980");
ok(await p.isVisible("#fxLink"), "記録画面：同じ金額のカード固定費があれば、ひも付けるか選べる");
// 休日の「次の平日」は月をまたいでも次の平日
ok(await ev(() => adjustWeekday("2026-12-31", "next") === "2027-01-04" && adjustWeekday("2027-05-01", "prev") === "2027-04-30"), "次の平日・前の平日は月をまたぐ");
ok(await ev(() => { state.fixed.push({id: "t31", cat: "その他", name: "月末払い", amt: 100, method: "プライベートバンク", day: 31, rule: "next", from: "", to: ""}); return plannedOn("2027-01-04").some(x => x.name === "月末払い") && !plannedOn("2026-12-30").some(x => x.name === "月末払い"); }), "月をまたいだ予定がカレンダーに出る");
// よく使う記録：金額がまちまちなら「前回の金額を使う」
await p.click("#kindOut");
const varFav = p.locator("#favChips .fav").filter({has: p.locator(".fTop .num:text-is('')")}).first();
await p.fill("#amt", "777");
if (await varFav.count()) { await varFav.click(); ok((await p.inputValue("#amt")) === "777", "よく使う記録を押しても、入れていた金額は消えない"); await p.click("#clearAdd"); await varFav.click(); ok(await p.isVisible("#lastAmt"), "前回の金額を使うボタン"); await p.click("#lastAmt"); ok((await p.inputValue("#amt")) !== "", "押すと前回の金額が入る"); }
await p.fill("#date", await ev(() => addDays(todayIso(), 1))); await p.fill("#amt", "100"); await p.click("#save");
ok(await p.locator("#toast button", {hasText: "使えるお金を見る"}).count() === 1, "記録したあと、使えるお金を見に行ける");

// 11. version 3 のデータ：同じ金額の利用はひも付けとして残し、カードの確定額に請求月を付ける
await p.goto(BASE);
const v3 = {version: 3, settings: {accounts: ["銀行A"], cats: ["食費", "通信費"], cards: ["カードA"], cardInfo: {"カードA": {close: 0, lag: 1, pay: 27, account: "銀行A"}}, save: 0, lastExport: Date.now()},
  tx: [{id: "p", date: "2026-11-27", memo: "請求", cat: "カード払い", card: "カードA", amt: 5000, pay: "銀行A", at: 1}],
  cardUses: [{id: "c1", date: "2026-11-05", card: "カードA", amt: 1980, cat: "", memo: "", at: 1}],
  fixed: [{id: "f1", cat: "通信費", name: "スマホ", amt: 1980, method: "カード", card: "カードA", day: null, rule: "keep", from: "", to: ""}], balances: [], incomes: [], plans: []};
await p.evaluate(d => { localStorage.clear(); localStorage.setItem("kakeibo-v1", JSON.stringify(d)); }, v3);
await p.reload(); await p.waitForTimeout(300);
ok(await ev(() => state.cardUses[0].fx === "f1" && state.tx[0].billKey === "2026-11" && state.version === VERSION), "version 3 からの引き継ぎ");

// 12. 新しい版のお知らせ：同じ版なら出ない（版の文字を読み違えて、更新しても出続けたことがある）
await p.goto(BASE); await p.waitForTimeout(300);
await ev(() => checkUpdate(false)); await p.waitForTimeout(500);
ok(await p.isHidden("#updBar"), "同じ版なら「新しい版があります」を出さない");
ok(await ev(async () => { const t = await (await fetch("index.html", {cache: "no-store"})).text(); const vs = [...t.matchAll(/\?v=([^"'&]+)/g)].map(x => x[1]); return vs.length === 2 && vs[0] === vs[1] && /^[0-9]{12}$/.test(vs[0]) && vs[0] === MY_VER; }), "index.html の版は style/app で同じ12桁の数字");
await p.goto(BASE + "?sample"); await p.waitForTimeout(300); await ev(() => checkUpdate(false)); await p.waitForTimeout(500);
ok(await p.isHidden("#updBar"), "サンプルでも出さない");

// 13. 使えるお金の金額を隠す：表示が隠れ、設定が保存され、開き直しても隠れたまま。ほかに金額が出る所も隠す
await p.goto(BASE); await p.evaluate(() => localStorage.clear()); await p.reload(); await p.click("#wEmpty"); await p.waitForTimeout(200);
await p.locator("#suBank input").nth(0).fill("100000"); await p.click("#suNext");
await p.fill("#suIncAmt", "250000"); await p.click("#suNext"); await p.click("#suNext"); await p.click("#suNext");
await p.click("#tHome");
ok(/[0-9]/.test(await p.textContent("#freeAmt")), "はじめは金額を表示");
await p.click("#hideTop");
ok(!/[0-9]/.test(await p.textContent("#freeAmt")) && !/¥[0-9]/.test(await p.textContent("#freePerDay")), "押すと金額が隠れる");
ok(await ev(() => JSON.parse(localStorage.getItem("kakeibo-v1")).settings.hideFree === true), "隠した設定を保存する");
ok(await ev(() => !/¥[0-9]/.test(document.querySelector("#freeBdBody .bdRow.total").textContent)), "計算の内訳の結果も隠す");
await p.reload(); await p.waitForTimeout(300); await p.click("#tHome");
ok(!/[0-9]/.test(await p.textContent("#freeAmt")) && (await p.getAttribute("#hideTop", "aria-pressed")) === "true", "開き直しても隠れたまま");
await p.click("#tAdd"); await p.fill("#amt", "100"); await p.click("#save");
ok(!/使えるお金は残り/.test(await p.textContent("#toast")), "隠しているときは記録後のメッセージにも金額を出さない");
await p.click("#tHome"); await p.click("#hideTop");
ok(/[0-9]/.test(await p.textContent("#freeAmt")) && await ev(() => JSON.parse(localStorage.getItem("kakeibo-v1")).settings.hideFree === false), "もう一度押すと表示に戻り、保存される");

// 14. 3回目のレビュー：請求の見た目・カレンダーの金額・使い道の合計・隠す範囲・収入の予定・CSVの除外行・上のタブ・設定の項目
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
ok(await ev(() => { const s = monthStats(monthKey(todayIso())); return sum(s.cats, c => c[1]) === s.exp; }), "使い道の合計＝今月の支出");
await p.click("#hideTop");
ok(await ev(() => !/¥\s?[0-9]/.test($("pNow").innerText)), "隠すと使えるお金の画面の金額がすべて隠れる");
await p.click("#hideTop");
ok(await ev(() => /¥[0-9]/.test($("bank").textContent)), "表示に戻すと金額が出る");
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]');
ok(await ev(() => ![...document.querySelectorAll("#pCal .a")].some(e => /万/.test(e.textContent) && !/^[0-9]{2,}万$|億/.test(e.textContent))), "カレンダーの金額は10万円未満なら丸めない（10万円からは「27万」）");
ok(await ev(() => calYen(99999) === "99,999" && calYen(273130) === "27万" && calYen(1862030) === "186万"), "カレンダーの金額の短い書き方");
ok(await ev(() => [...document.querySelectorAll("#pCal .a")].filter(e => e.textContent).every(e => parseFloat(getComputedStyle(e).fontSize) >= 12)), "カレンダーの金額は12px以上");
ok(await ev(() => { const r = allRecords().find(x => x.r.cat === "カード払い"); if (!r) return true; const l = recordLine(r); return l.classList.contains("billLine") && /請求/.test(l.textContent) && /支出の合計には入りません/.test(l.textContent); }), "カードの請求は支出と見た目を分ける");
ok(await ev(() => { const t = state.tx.find(x => x.cat === "カード払い"); if (!t) return true; PCALS[0].d = t.date; PCALS[0].m = monthKey(t.date); renderPlanCal(); return $("pCalDay").textContent.split(t.card + "の").length - 1 === 1; }), "確定した請求を記録と予定に重ねて出さない");
ok(await ev(() => getComputedStyle($("tAdd").parentElement).backgroundColor.startsWith("rgb(") && getComputedStyle($("fxNav")).backgroundColor.startsWith("rgb(")), "上のタブ・項目ボタンの背景は不透明");
// 収入を予定と違う金額で記録したら、予定を合わせるか聞く
await p.click("#tAdd"); await p.click("#kindIn");
await ev(() => { const inc = state.incomes[0]; const t = todayIso(); inc.day = Number(t.slice(8)); inc.rule = "keep"; pay = inc.account; renderAddChips(); });
await p.fill("#amt", await ev(() => String(state.incomes[0].amt - 3000))); await p.fill("#memo", await ev(() => state.incomes[0].name)); await p.click("#save");
if (await p.isVisible("#bigAsk")) await p.click("#bigYes");   // サンプルの収入は100万円以上なので、桁の確認が出る
if (await p.isVisible("#balAsk")) await p.click("#balAskNo");
const upd = p.locator("#toast button", {hasText: "予定を"});
ok(await upd.count() === 1, "予定と違う金額の収入なら、予定を合わせるボタン");
if (await upd.count()) { const want = await ev(() => state.incomes[0].amt - 3000); await upd.click(); ok(await ev(() => state.incomes[0].amt) === want, "押すと毎月の予定が変わる"); }
// CSV：マイナスの行も理由つきで見える
ok(await ev(() => { csv = {rows: [["2026-12-01", "店A", "500"], ["2026-12-02", "返品", "-300"]], cols: {dateCol: 0, memoCol: 1, amtCol: 2}, card: "ブラックカード", on: []}; renderCsv(false); return /返品/.test($("csvPreview").textContent) && /取り込みません/.test($("csvPreview").textContent); }), "CSV：取り込まない行も理由つきで出す");
ok(await ev(() => !!$("csvSample")), "CSVの見本がある");
// 設定：項目の一覧がスマホ幅でも全部見える・ホーム画面の案内は Android まで書いてある
await ev(() => { csv = null; openSettings(); }); await p.waitForTimeout(200);
ok(await ev(() => { const fb = $("openFb"), sm = $("stSample"), a = $("secApp"); return $("setBg").contains(sm) && fb.compareDocumentPosition(sm) & 4 && sm.compareDocumentPosition(a) & 4; }), "サンプルを見るは設定の「不具合・改善案」と「ホーム画面に追加」の間");
ok(await ev(() => [...document.querySelectorAll("#setBg .setItem")].length === 9 && [...document.querySelectorAll("#setBg .setItem")].every(b => b.getBoundingClientRect().right <= innerWidth && b.getBoundingClientRect().height >= 44)), "設定の項目の一覧が全部画面に入る");
ok(await ev(() => /Android：Chrome/.test($("installHint").textContent) && /消えにくく/.test($("installHint").textContent)), "ホーム画面の案内は最後まで・理由つき");

// 15. iPhone実機テストの指摘：残高の欄・記録する画面の金額を隠す・未来の日付の移動
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await p.click("#tAdd"); await p.click("#bankOpen"); await p.waitForTimeout(400);
ok(await ev(() => !document.activeElement || !document.activeElement.closest("#bankInputs")), "「残高を更新する」で入力欄に勝手に入らない（キーボードで隠れない）");
ok(await ev(() => Math.abs($("bankSec").getBoundingClientRect().top) < 150 || Math.ceil(scrollY + innerHeight) >= document.documentElement.scrollHeight - 2), "「残高を更新する」で残高の欄まで動く");
await p.click("#hideTop");
ok(await ev(() => !/¥\s?[0-9]/.test($("vAdd").innerText) && ![...document.querySelectorAll("#bankInputs input")].some(i => /[0-9]/.test(i.placeholder))), "記録する画面の金額を隠す（残高・薄い数字・よく使う記録）");
ok(await ev(() => !/¥\s?[0-9]/.test($("pNow").innerText)), "記録する画面で隠すと、使えるお金の画面も隠れる（同じ設定）");
for (const k of ["kindIn", "kindMove", "kindOut"]) { await p.click("#" + k); ok(await ev(() => !/¥\s?[0-9]/.test($("vAdd").innerText)), "支出・収入・移動のどれでも隠れたまま：" + k); }
await p.fill("#amt", "700"); await p.click("#save"); if (await p.isVisible("#balAsk")) await p.click("#balAskNo");
ok(await ev(() => !/¥\s?[0-9]/.test($("toast").textContent)), "隠しているときは記録後のメッセージの金額も隠す");
await p.click("#hideTop");
// 未来の日付の移動：今の残高は変えず、その日に動かす。貯金用への移動は先取り貯金と二重に引かない。不足の口座へ移す予定は不足の計算に入る
ok(await ev(() => {
  const f0 = freeMoney(), d = addDays(todayIso(), 2), e0 = estimate(todayIso(), Date.now()).total;
  if (d >= f0.next) return true;
  state.tx.push({id: "fm1", date: d, memo: "x", cat: "移動", amt: 40000, pay: "プライベートバンク", to: "資産運用口座", at: Date.now()});
  const f1 = freeMoney();
  const ok1 = estimate(todayIso(), Date.now()).total === e0 && f1.free === f0.free - Math.max(0, 40000 - f0.saveLeft);
  state.tx = state.tx.filter(t => t.id !== "fm1");
  state.tx.push({id: "fm2", date: d, memo: "x", cat: "移動", amt: 10000, pay: "プライベートバンク", to: "PayPay", at: Date.now()});
  const ok2 = freeMoney().free === f0.free;
  state.tx = state.tx.filter(t => t.id !== "fm2");
  return ok1 && ok2;
}), "未来の日付の移動：残高はその日まで変えず、貯金への移動を二重に引かない");
ok(await ev(() => {
  const t = todayIso(), tm = addDays(t, 3);
  state.fixed.push({id: "fmx", cat: "その他", name: "不足テスト", amt: 5000, method: "プライベートバンク", day: Number(tm.slice(8)), rule: "keep", from: "", to: ""});
  state.balances.push({id: "fmb", date: t, at: Date.now() - 1000, vals: {"プライベートバンク": 0, "資産運用口座": 0, "PayPay": 0, "金庫の現金": 200000000}});
  const a = freeMoney().shorts.some(i => i.name === "不足テスト");
  state.tx.push({id: "fm3", date: addDays(t, 1), memo: "x", cat: "移動", amt: 5000000, pay: "金庫の現金", to: "プライベートバンク", at: Date.now()});
  const b2 = !freeMoney().shorts.some(i => i.name === "不足テスト");
  return a && b2 ? true : JSON.stringify([a, freeMoney().shorts.map(i => i.date + i.name + i.short), estimate(t, Date.now()).vals, state.tx.filter(x => x.date > t).map(x => x.date + x.cat + x.amt + x.pay)]);
}) === true, "未来の日付で不足の口座へ移す予定を入れると、不足の表示が消える");

// 16. 実機テスト2回目：隠すボタンは今の残高の枠の中・使い方のページ・日付を直したときも聞く・CSVの固定費は選んだときだけ
await p.goto(BASE + "?sample"); await p.waitForTimeout(300); await p.click("#tAdd");
ok(await ev(() => !$("hideAdd") && !$("hideFree") && !!$("hideTop")), "金額を隠すボタンは右上の1つだけ");
await ev(() => openSettings()); await p.click("#openGuide"); await p.waitForTimeout(200);
ok(await p.isVisible("#guideBg") && /ホーム画面に追加/.test(await p.textContent("#guideBg")) && /書き出す/.test(await p.textContent("#guideBg")), "設定から使い方と注意のページを開ける");
ok(/Android の Chrome/.test(await p.textContent("#guideBg")) && /iPhone・iPad/.test(await p.textContent("#guideBg")), "使い方のページにブラウザごとの違い");
ok(/復旧コード/.test(await p.textContent("#guideBg")) && /両方がわからないと、データは二度と開けません/.test(await p.textContent("#guideBg")) && /暗号化する/.test(await p.textContent("#guideBg")) && /これ買って大丈夫？/.test(await p.textContent("#guideBg")) && /年1回/.test(await p.textContent("#guideBg")), "使い方のページに、ロック・復旧コード・暗号化した書き出し・新しい機能の説明");
await p.click("#guideClose"); ok(await p.isHidden("#guideBg") && await p.isVisible("#setBg"), "戻ると設定に戻る");
await ev(() => closeSettings());
ok(await ev(() => {
  state.balances.push({id: "eb", date: todayIso(), at: Date.now() - 1000, vals: {"プライベートバンク": 100000, "資産運用口座": 0, "PayPay": 0, "金庫の現金": 0}});
  state.tx.push({id: "et", date: todayIso(), memo: "あと", cat: "食費", amt: 1000, pay: "プライベートバンク", at: Date.now()});
  openEdit(state.tx.find(x => x.id === "et")); return true;
}), "");
const e0 = await ev(() => estimate(todayIso(), Date.now()).total);
await p.fill("#eDate", await ev(() => addDays(todayIso(), -2))); await p.click("#eSave");
ok(await p.isVisible("#eBalAsk"), "記録の日付を残高の記録より前に直したら、反映済みかを聞く");
await p.click("#eBalYes");
ok(await ev(() => state.tx.find(x => x.id === "et").inBal === true) && (await ev(() => estimate(todayIso(), Date.now()).total)) === e0 + 1000, "反映済みなら残高から引かない");
ok(await ev(() => {
  const c = "ブラックカード", f = state.fixed.find(x => x.name === "スマホ");
  csv = {rows: [[todayIso(), "どこかの店", String(f.amt)]], cols: {dateCol: 0, memoCol: 1, amtCol: 2}, card: c, on: []};
  renderCsv(false); return !!document.querySelector("#csvPreview .fxAsk") && csv.fxOn[0] === false;
}), "CSV：固定費と同じ金額の行は、自動ではひも付けずに選ばせる");

// 17. 4回目のレビュー：読み込み前の確認と戻す・保存の失敗・金額の入力・記録後の入力欄・口座の削除・設定の未保存・はじめの設定・検索・CSVの取り消し
await p.goto(BASE); await ev(() => localStorage.clear()); await p.reload(); await p.click("#wEmpty"); await p.waitForTimeout(200);
ok(await p.textContent("#suStep") === "1 / 4" && /4つの手順/.test(await p.textContent("#suLead")), "はじめの設定に手順の数と所要時間");
await p.click("#suClose");
ok(await ev(() => !!state.settings.setupLater), "「あとで」を覚える");
await p.reload(); await p.waitForTimeout(300);
ok(await p.isHidden("#setupBg") && await p.isVisible("#setupBar"), "「あとで」のあとは勝手に開かず、続きの案内を出す");
await p.click("#setupResume");
await p.locator("#suBank input").nth(0).type("-5000");
ok((await p.locator("#suBank input").nth(0).inputValue()) === "-5,000", "はじめの設定の残高はマイナスも入れられる");
await p.locator("#suBank input").nth(0).fill(""); await p.locator("#suBank input").nth(0).type("200000");
await p.click("#suAccAdd"); await p.locator("#suNewAcc input").nth(1).fill("3000"); await p.click("#suNext");
ok(/名前/.test(await p.textContent("#suMsg")), "足した口座の名前がないときは知らせる");
await p.locator("#suNewAcc input").nth(0).fill("へそくり"); await p.click("#suNext");
ok(await ev(() => S().accounts.includes("へそくり") && state.balances[0].vals["へそくり"] === 3000 && state.balances[0].vals[S().accounts[0]] === 200000), "はじめの設定で口座を足して残高を入れられる");
await p.fill("#suIncAmt", "250000"); await p.click("#suNext"); await p.click("#suNext"); await p.click("#suNext");
ok(await ev(() => !state.settings.setupLater && state.balances.length === 1), "設定を終えたら「あとで」の印は消える");
// 金額の入力
await p.click("#tAdd"); await p.fill("#amt", ""); await p.type("#amt", "１２３");
ok((await p.inputValue("#amt")) === "123", "全角の数字も入る");
await p.fill("#amt", ""); await p.type("#amt", "100.5");
ok(await ev(() => Number(digits($("amt").value))) === 100 && /小数点/.test(await p.textContent(".minusWarn")), "小数点は切り捨てて知らせる（100.5 が 1005 にならない）");
// 残高のマイナス
await ev(() => bankForm(true)); await p.locator("#bankInputs input").nth(0).type("-3000"); await p.click("#saveBank");
ok(await ev(() => state.balances[state.balances.length - 1].vals["メイン銀行"] === -3000), "残高のマイナスはマイナスのまま記録する");
// 大きな金額は確かめる
await p.fill("#amt", "1500000"); await p.click("#save");
ok(await p.isVisible("#bigAsk") && await ev(() => state.tx.length === 0), "100万円以上は記録する前に桁を確かめる");
await p.click("#bigYes"); ok(await ev(() => state.tx.length === 1 && state.tx[0].amt === 1500000), "確かめたら記録する");
await p.waitForTimeout(400); await ev(() => document.querySelector("#toast button.undo").click());
// 記録したあと、日付は今日に戻る。取り消しても入力中の内容は消さない
await p.fill("#date", await ev(() => addDays(todayIso(), -1))); await p.fill("#amt", "500"); await p.click("#save");
if (await p.isVisible("#balAsk")) await p.click("#balAskNo");
ok((await p.inputValue("#date")) === await ev(() => todayIso()), "記録したら日付は今日に戻る");
await p.fill("#amt", "300"); await p.waitForTimeout(400); await ev(() => document.querySelector("#toast button.undo").click());
ok((await p.inputValue("#amt")) === "300" && await ev(() => !state.tx.some(x => x.amt === 500)), "取り消しても、入力中の金額は消さない");
await p.click("#clearAdd");
// 支払方法は種類ごとに覚える
await p.click("#kindIn"); await ev(() => { pay = "PayPay"; renderAddChips(); }); await p.fill("#amt", "1000"); await p.click("#save");
await p.click("#kindOut"); await p.click("#kindIn");
ok(await ev(() => pay === "PayPay"), "収入の入金先は前回のものを覚えている");
// 保存に失敗したら入力を残す
await ev(() => { window._set = Storage.prototype.setItem; Storage.prototype.setItem = function(){ throw new Error("full"); }; });
await p.click("#kindOut"); const n0 = await ev(() => state.tx.length);
await p.fill("#amt", "700"); await p.click("#save");
ok((await p.inputValue("#amt")) === "700" && await p.isVisible("#saveMsg") && /保存できません/.test(await p.textContent("#saveMsg")) && await ev(() => state.tx.length) === n0, "保存できなかったら、入力を残して知らせる");
await ev(() => { Storage.prototype.setItem = window._set; }); await p.click("#clearAdd");
// 読み込み：先に確認、置き換える前のデータに戻せる
const fileData = {version: 4, settings: {accounts: ["銀行X"], cats: ["食費"], cards: [], cardInfo: {}}, tx: [{id: "f1", date: "2026-01-05", memo: "x", cat: "食費", amt: 100, pay: "銀行X", at: 1}], cardUses: [], fixed: [], balances: [], incomes: [], plans: []};
const buf = Buffer.from(JSON.stringify(fileData));
await ev(() => openSetPage("pgData")); const nBefore = await ev(() => state.tx.length);
await ev(() => { fileMode = "check"; }); await p.setInputFiles("#stFile", {name: "kakeibo-x.json", mimeType: "application/json", buffer: buf});
await p.waitForFunction(() => /ファイルの中身/.test($("dataMsg").textContent), null, {timeout: 3000}).catch(() => {});
ok(/ファイルの中身：記録 1件/.test(await p.textContent("#dataMsg")) && await ev(() => state.tx.length) === nBefore, "書き出したファイルの中身を、読み込まずに確かめられる");
await ev(() => { fileMode = "import"; }); await p.setInputFiles("#stFile", {name: "kakeibo-x.json", mimeType: "application/json", buffer: buf});
ok(await p.isVisible("#impAsk") && /今のデータ：記録/.test(await p.textContent("#impText")) && await ev(() => state.tx.length) === nBefore, "読み込む前に、今のデータとファイルの中身を見せて確かめる");
await p.click("#impYes");
ok(await ev(() => state.tx.length === 1 && state.settings.accounts[0] === "銀行X") && await p.isVisible("#impUndo") && await p.isVisible("#dataMsg"), "読み込んだら結果をボタンの近くに出す");
await p.click("#impUndo");
ok(await ev(() => state.tx.length) === nBefore, "読み込む前のデータに戻せる");
await ev(() => openSetPage("pgData")); await ev(() => { fileMode = "import"; });
await p.setInputFiles("#stFile", {name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}")});
await p.waitForTimeout(300);
ok(await p.isVisible("#dataMsg") && /読めませんでした/.test(await p.textContent("#dataMsg")) && !/JSON/.test(await p.textContent("#dataMsg")), "読めないファイルは近くに、わかる言葉で知らせる");
// 口座を消すときの説明
await ev(() => { closeSetPages(); openSetPage("pgAcc"); }); await p.waitForTimeout(100);
await p.locator("#stAcc .edRow").first().locator("button[aria-label$='を消す']").click();
ok(/今の残高/.test(await p.textContent("#stAcc")) && /合計/.test(await p.textContent("#stAcc")), "残高のある口座を消すときは、合計から外れることを説明する");
await p.locator("#stAcc .delAsk button:has-text('やめる')").click();
// 保存していない変更
await p.locator("#stAcc input").first().fill("名前を変えた");
await p.click("#pgAcc .setBack");
ok(await p.isVisible("#pgAcc") && await p.isVisible("#unsavedAsk"), "保存していない変更があれば、戻る前に聞く");
await p.click("#unsavedAsk button:has-text('保存しないで戻る')");
ok(await p.isHidden("#pgAcc") && await ev(() => !state.settings.accounts.includes("名前を変えた")), "保存しないで戻れる");
await ev(() => openSetPage("pgAcc")); await p.locator("#stAcc input").first().fill("名前を変えた"); await p.keyboard.press("Escape"); await p.waitForTimeout(100);
await p.click("#unsavedAsk button:has-text('保存して戻る')"); await p.waitForTimeout(100);
ok(await p.isHidden("#pgAcc") && await ev(() => state.settings.accounts[0] === "名前を変えた"), "保存して戻れる");
// 専用ページは設定以外からも開ける（固定費・収入の「すべて見る」、残高・カード・カテゴリ選び）
await ev(() => { closeSetPages(); if (!$("setBg").hidden) closeSettings(true); showTab("tFixed"); });
for (const [btn, pg] of [["#openFx", "pgFx"], ['#incSec [data-page="pgInc"]', "pgInc"], ['#billSec [data-page="pgCard"]', "pgCard"]]) {
  await p.evaluate(b => fxShow(document.querySelector(b).closest("section").id), btn); await p.click(btn); await p.waitForTimeout(120);
  ok(await p.isVisible("#" + pg) && await p.isHidden("#setBg"), `${btn} から専用ページ ${pg} を開く`);
  await p.click(`#${pg} .setBack`); await p.waitForTimeout(120);
  ok(await p.isVisible("#vFixed"), `${pg} の「戻る」で元の画面に戻る`);
}
await ev(() => showTab("tAdd")); await p.click('#bankSec [data-page="pgAcc"]'); await p.waitForTimeout(120);
ok(await p.isVisible("#pgAcc"), "今の残高から口座のページを開く"); await p.click("#pgAcc .setBack");
await p.click("#pcCat"); await p.click('#catWrap [data-page="pgCat"]'); await p.waitForTimeout(120);
ok(await p.isVisible("#pgCat") && await p.isHidden("#choiceBg"), "カテゴリを選ぶ画面からカテゴリのページを開く"); await p.click("#pgCat .setBack");
ok(await ev(() => /固定費を追加/.test($("pgFx").textContent) && !document.getElementById("vFxAll")), "固定費の一覧は1つのページだけ（設定と履歴・予定で同じ）");
// 今月の収支の表示（振り返りは最初「今日まで」）
ok(await ev(() => lookMode === "today"), "今月の収支は最初「今日まで」の分");
// 検索：金額・ひらがな・カテゴリ未設定
await ev(() => { state.tx.push({id: "s1", date: todayIso(), memo: "コンビニ", cat: "食費", amt: 1234, pay: "現金", at: Date.now()}); renderAll(); });
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="recSec"]'); await p.click("#moreTx");
await p.fill("#txQ", "こんびに"); ok(/コンビニ/.test(await p.textContent("#ledgerAll")), "ひらがなでもカタカナの記録が見つかる");
await p.fill("#txQ", "1234"); ok(/コンビニ/.test(await p.textContent("#ledgerAll")), "金額でも探せる");
await p.fill("#txQ", "1,234"); ok(/コンビニ/.test(await p.textContent("#ledgerAll")), "カンマつきの金額でも探せる");
// サンプルでは書き出し・読み込みができないことを書く
await p.goto(BASE + "?sample"); await p.waitForTimeout(300); await ev(() => openSetPage("pgData"));
ok(await p.isVisible("#sampleDataNote") && await p.isHidden("#stCheck"), "サンプルでは書き出し・読み込みができないと説明する");
// CSV取り込みの取り消し
ok(await ev(() => {
  const c = state.settings.cards[0], n = state.cardUses.length;
  csv = {rows: [["2026-12-03", "テスト店A", "1111"], ["2026-12-04", "テスト店B", "2222"]], cols: {dateCol: 0, memoCol: 1, amtCol: 2}, card: c, on: []};
  renderCsv(false); csv.on = csv.on.map(() => true); $("csvGo").click();
  const added = state.cardUses.length - n;
  document.querySelector("#toast button.undo").click();
  return added === 2 && state.cardUses.length === n;
}), "CSVで取り込んだ分を、まとめて取り消せる");

// 18. 丸いアイコンは文字ではなく図形で描き、行の上下の中央にそろえる（端末のフォントで下にずれた, 12/10）
await ev(() => { openSettings(); $("openGuide").click(); }); await p.waitForTimeout(300);
ok(await ev(() => [...document.querySelectorAll(".gIco")].every(x => x.querySelector("svg") && !x.textContent.trim())), "使い方ページのアイコンは文字（絵文字）ではなく図形");
ok(await ev(() => [...document.querySelectorAll(".gList li")].every(li => getComputedStyle(li, "::before").content === '""')), "「!」の丸は文字ではなく図形");
ok(await ev(() => [...document.querySelectorAll(".gList li, .gSteps li")].every(li => { const r = li.getBoundingClientRect(), t = li.firstElementChild.getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - (t.top + t.bottom) / 2) <= 1.5 && getComputedStyle(li).alignItems === "center"; })), "「!」と番号の丸は行の上下の中央");
ok(await ev(() => !document.querySelector(".wipeIcon").textContent.trim() && !!document.querySelector(".wipeIcon svg")), "全部消す画面の「!」も図形");
await ev(() => { $("guideBg").hidden = true; closeSettings(true); });

// 19. 締め日が29日・30日のカード（その日がない月は月末で締める）
ok(await ev(() => {
  state.settings.cards.push("締め30"); state.settings.cardInfo["締め30"] = {close: 30, lag: 1, pay: 27, account: state.settings.accounts[0]};
  const a = billKeyOfUse("締め30", "2027-02-28") === "2027-03" && billKeyOfUse("締め30", "2027-03-30") === "2027-04" && billKeyOfUse("締め30", "2027-03-31") === "2027-05" && billKeyOfUse("締め30", "2027-04-30") === "2027-05";
  state.settings.cardInfo["締め30"].close = 29;
  const b2 = billKeyOfUse("締め30", "2028-02-29") === "2028-03" && billKeyOfUse("締め30", "2027-01-30") === "2027-03";
  return a && b2 && CLOSE_OPTS.some(o => o[0] === 30) && CLOSE_OPTS.some(o => o[0] === 29);
}), "締め日29日・30日を選べて、短い月は月末で締める");

// 20. どの画面でも、カテゴリの金額と明細の合計が合う（確定した請求が利用の記録より多い分も明細に出す, 12/10）
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
ok(await ev(() => {
  const t = state.tx.find(x => x.cat === "カード払い"); t.amt += 5000;
  state.cardUses.push({id: "zz", date: todayIso(), card: S().cards[0], amt: 1234, cat: "", memo: "", at: Date.now()});
  return lookMonths().every(k => monthStats(k).cats.every(([name, n]) => sum(lookDetails(name, k), x => x[3]) === n));
}), "振り返りの各カテゴリの明細の合計がカテゴリの金額と合う");
// 内訳のあるカードの利用は、探したカテゴリの分だけを合計する
ok(await ev(() => {
  const c = state.cardUses.find(x => x.splits && x.splits.length); const k = monthKey(c.date), cat = c.splits[0].cat;
  showTab("tFixed"); openSub("vTxAll"); $("txMonth").value = ""; $("txQ").value = cat; renderTxAll(); $("txMonth").value = k; renderTxAll();
  const want = sum(lookDetails(cat, k), x => x[3]) - sum(lookDetails(cat, k).filter(x => !x[0]), x => x[3]);
  return $("txCount").textContent.includes(fmtYen(want));
}), "検索の支出の合計は、内訳のうち探したカテゴリの分だけ");
// 今月の振り返りは、まだ引き落とされていない固定費が入っていることを書く（使えるお金の画面と同じ数え方）
await ev(() => { showTab("tHome"); showChk("look"); });
ok(await ev(() => !$("lNote").hidden && $("lNote").textContent.includes(fmtYen(monthStats(monthKey(todayIso())).planned))), "今月の振り返りに、これからの固定費が入っていると書く");

// 左上のアプリ名で「記録する」の「支出」へ。設定・使い方はページ全体のスクロール（iPhone の上を押して最上部へが効く）、ページ名を押すと最上部へ（12/11）
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click("#tAdd"); await p.click("#kindIn"); await p.click("#tHome"); await p.click("#brand");
ok(await ev(() => !$("vAdd").hidden && kind === "out" && $("kindOut").getAttribute("aria-pressed") === "true"), "アプリ名を押すと「記録する」の「支出」");
await p.click("#openSet"); await p.waitForTimeout(200);
ok(await ev(() => getComputedStyle($("setBg")).position === "static" && document.documentElement.scrollHeight > innerHeight), "設定はページ全体でスクロールする");
await ev(() => openSetPage("pgFx")); await p.waitForTimeout(150);
ok(await ev(() => getComputedStyle($("pgFx")).position === "static" && getComputedStyle($("setBg")).display === "none"), "専用ページもページ全体でスクロールする");
await p.keyboard.press("Escape"); await p.waitForTimeout(150);
ok(await ev(() => $("pgFx").hidden && getComputedStyle($("setBg")).display === "block"), "専用ページを閉じると設定のトップに戻る");
// 専用ページの上に出した画面（書き出し）を Escape で閉じても、下のページまで閉じない
await ev(() => { openSetPage("pgData"); openExport(); }); await p.waitForTimeout(100);
await p.keyboard.press("Escape"); await p.waitForTimeout(100);
ok(await ev(() => $("expBg").hidden && !$("pgData").hidden && $("pgData").classList.contains("pageOn")), "Escape 1回で閉じるのは上の1枚だけ");
await ev(() => closeSetPages()); await p.waitForTimeout(100);
await p.evaluate(() => scrollTo(0, 600)); await p.waitForTimeout(100);
ok(await ev(() => $("setH").getBoundingClientRect().top >= -1), "スクロールしても設定の見出しは上に残る");
await p.click("#setH"); await p.waitForTimeout(900); ok(await ev(() => scrollY) === 0, "「設定」を押すと最上部へ");
await p.click("#openGuide"); await p.waitForTimeout(200);
ok(await ev(() => getComputedStyle($("guideBg")).position === "static" && getComputedStyle($("setBg")).display === "none"), "使い方もページ全体でスクロールする");
await p.keyboard.press("Escape"); await p.waitForTimeout(200);
ok(await ev(() => $("guideBg").hidden && getComputedStyle($("setBg")).display === "block"), "使い方を閉じると設定に戻る（設定まで閉じない）");
await p.click("#setClose"); await p.waitForTimeout(200);
ok(await ev(() => !document.body.classList.contains("pageOpen") && getComputedStyle(document.querySelector(".wrap")).display !== "none"), "設定を閉じると元の画面");

// カレンダーの表示：専用ページに「履歴・予定」と同じカレンダー。週のはじまりを切り替えるとすぐ変わり、同じ操作ができる（12/11）
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await p.click("#openSet"); await p.click('.setItem[data-page="pgView"]'); await p.waitForTimeout(150);
const ym = await ev(() => { const t = todayIso(); return `${t.slice(0, 4)}年${Number(t.slice(5, 7))}月`; });
ok(await p.isVisible("#vCal") && (await p.textContent("#vcalM")) === ym, "カレンダーの表示のページに今月のカレンダー");
ok(await ev(() => $("vCalDay").textContent.includes("この日の記録を追加")), "今日の記録と予定が出る");
await p.click("#wsMon"); await p.waitForTimeout(100);
ok(await ev(() => $("vCal").querySelector(".wd").textContent === "月" && S().weekStart === 1 && $("pCal").querySelector(".wd").textContent === "月"), "月曜はじまりにするとすぐ変わる（履歴・予定も）");
await p.click("#wsSun"); await p.waitForTimeout(100);
ok(await ev(() => $("vCal").querySelector(".wd").textContent === "日"), "日曜はじまりに戻せる");
await p.click("#vcalPrev"); ok((await p.textContent("#vcalM")) !== ym && (await p.textContent("#pcalM")) === ym, "前の月へ（履歴・予定の月は変わらない）");
await p.click("#vcalNext");
// 記録のある日を押して、記録をタップすると直す画面
const recDay = await ev(() => { const k = monthKey(todayIso()); const t = state.tx.filter(x => x.date.startsWith(k) && x.date <= todayIso()).sort((a, b) => a.date < b.date ? 1 : -1)[0]; return t && t.date; });
if (recDay) {
  await p.click(`#vCal button[aria-label^="${Number(recDay.slice(5, 7))}月${Number(recDay.slice(8))}日"]`);
  const ln = p.locator("#vCalDay .ledger .line").first(); ok(await ln.count() > 0, "記録のある日を押すと記録が出る");
  await ln.click(); await p.waitForTimeout(150);
  ok(await ev(() => [...document.querySelectorAll(".sheetBg:not(.page)")].some(x => !x.hidden)), "記録をタップすると直す画面が出る");
  await p.keyboard.press("Escape"); await p.waitForTimeout(100);
  ok(await ev(() => !$("pgView").hidden), "直す画面を閉じてもカレンダーのページに残る");
} else ok(false, "サンプルに今月の記録がない");
await p.locator("#vCalDay button:has-text('この日の記録を追加')").click(); await p.waitForTimeout(200);
ok(await ev(() => $("pgView").hidden && $("setBg").hidden && !$("vAdd").hidden && $("date").value), "「この日の記録を追加」で設定を閉じて記録する画面へ");
// 履歴・予定・振り返りのカレンダーから、カレンダーの表示のページへ
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#calSec [data-page="pgView"]'); await p.waitForTimeout(150);
ok(await ev(() => !$("pgView").hidden && $("setBg").hidden), "履歴・予定のカレンダーから開ける");
await p.click("#pgView .setBack"); await p.waitForTimeout(150);
ok(await ev(() => $("pgView").hidden && !$("vFixed").hidden && !document.body.classList.contains("pageOpen")), "戻ると履歴・予定へ");

console.log("flows:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
