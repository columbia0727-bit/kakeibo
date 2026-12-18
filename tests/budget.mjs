// 予算（カテゴリごとの月の上限）の確かめ（node tests/budget.mjs 390 / 1280）。日付は 2026-12-11（金）10:00 に固定
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const W = Number(process.argv[2] || 390);
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const p = await (await b.newContext({viewport: {width: W, height: 844}})).newPage(); const errs = [], bad = [];
p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
const ok = (c, label) => { if (!c) bad.push(label); };
const ev = (f, a) => p.evaluate(f, a);
await p.clock.setFixedTime(new Date(2026, 11, 11, 10, 0, 0));
// 食費 ¥20,000 使用（記録 ¥15,000＋カード ¥5,000）、日用品 ¥1,000、住居（固定費）¥60,000（今月の予定込み）
const load = async (budgets, version) => {
  await p.goto(BASE);
  await ev(([bg, ver]) => {
    const s = emptyState(), at = (iso, h) => isoMs(iso) + h * 3600000;
    s.settings.accounts = ["銀行", "財布"]; s.settings.cards = ["カードA"]; s.settings.lastExport = Date.now();
    s.settings.cardInfo = {"カードA": {close: 0, lag: 1, pay: 27, account: "銀行"}};
    s.balances.push({id: "b1", date: "2026-12-01", at: at("2026-12-01", 7), vals: {"銀行": 200000, "財布": 30000}});
    s.incomes.push({id: "i1", name: "給料", amt: 200000, day: 25, rule: "prev", account: "銀行", from: "", to: ""});
    s.fixed.push({id: "f1", cat: "住居", name: "家賃", amt: 60000, method: "銀行", day: 27, rule: "next", from: "", to: ""});
    s.tx.push({id: "t1", date: "2026-12-05", memo: "スーパー", cat: "食費", amt: 15000, pay: "財布", at: at("2026-12-05", 12)});
    s.tx.push({id: "t2", date: "2026-12-06", memo: "", cat: "日用品", amt: 1000, pay: "財布", at: at("2026-12-06", 12)});
    s.tx.push({id: "t3", date: "2026-11-20", memo: "", cat: "食費", amt: 40000, pay: "財布", at: at("2026-11-20", 12)});
    s.cardUses.push({id: "c1", date: "2026-12-07", card: "カードA", amt: 5000, cat: "食費", memo: "", at: at("2026-12-07", 12)});
    if (bg) s.settings.budgets = bg;
    if (ver) { s.version = ver; delete s.settings.budgets; }
    localStorage.setItem("kakeibo-v1", JSON.stringify(s)); localStorage.removeItem("kakeibo-backup");
  }, [budgets, version]);
  await p.reload(); await p.waitForTimeout(250);
};
// 1. 古いデータ（version 5、予算なし）はそのまま読めて、予算は空
await load(null, 5);
ok(await ev(() => JSON.stringify(S().budgets)) === "{}" && await ev(() => state.version === VERSION && VERSION >= 6), "version 5 のデータは予算なしで読み込む");
ok(await ev(() => !!localStorage.getItem("kakeibo-backup")), "形が変わるときは元のデータを保管する");
await p.click("#tHome");
ok(await p.isHidden("#budSec"), "予算がなければ予算の注意は出さない");
// 2. 設定で予算を入れる（カテゴリを指定して開くとその欄に入れられる）
await ev(() => openBudget("食費")); await p.waitForTimeout(700);
ok(await p.isVisible("#pgBudget") && await ev(() => document.activeElement && document.activeElement.closest("label") && document.activeElement.closest("label").dataset.cat) === "食費", "カテゴリを押すと予算のページが開き、そのカテゴリに入れられる");
await p.locator('#stBudget label[data-cat="食費"] input').fill("25000"); await p.keyboard.press("Enter"); await p.waitForTimeout(100);
await p.locator('#stBudget label[data-cat="日用品"] input').fill("10000"); await p.locator('#stBudget label[data-cat="日用品"] input').blur(); await p.waitForTimeout(100);
await p.locator('#stBudget label[data-cat="住居"] input').fill("50000"); await p.locator('#stBudget label[data-cat="住居"] input').blur(); await p.waitForTimeout(100);
ok(await ev(() => JSON.stringify(S().budgets)) === JSON.stringify({"食費": 25000, "日用品": 10000, "住居": 50000}), "予算をすぐに保存する：" + await ev(() => JSON.stringify(S().budgets)));
ok(/住居の予算を月¥50,000/.test(await p.textContent("#budgetMsg")), "保存したことを知らせる");
ok(await ev(() => JSON.parse(localStorage.getItem("kakeibo-v1")).settings.budgets["食費"]) === 25000, "端末に保存される");
await p.click("#pgBudget .setBack"); await p.waitForTimeout(100);
ok(await p.isVisible("#vHome"), "予算のページの「戻る」で元の画面に戻る");
// 3. 使えるお金の画面の予算は注意だけ：住居 超え（多い順）、食費 80%（注意）。日用品 10% は出さない
const rows = await ev(() => [...document.querySelectorAll("#budgets .bRow")].map(r => [r.dataset.cat, r.className.replace("bRow ", ""), r.querySelector(".bLeft").textContent]));
ok(JSON.stringify(rows) === JSON.stringify([["住居", "over", "¥10,000 超え／予算 ¥50,000"], ["食費", "warn", "残り ¥5,000／予算 ¥25,000"]]), "使えるお金の画面は超えそうな予算だけ（カードの利用・今月の固定費も入れて数える）：" + JSON.stringify(rows));
const cssColor = v => ev(v => { const d = document.createElement("i"); d.style.color = `var(${v})`; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; }, v);
const gauge = sel => ev(sel => getComputedStyle(document.querySelector(sel)).backgroundColor, sel);
ok(await gauge("#budgets .bRow.over .bGauge i") === await cssColor("--bad") && await gauge("#budgets .bRow.warn .bGauge i") === await cssColor("--accent"), "80%以上は黄色、超えたら赤");
ok(/予算の80%/.test(await p.textContent('#budgets .bRow.warn')) && /予算を超えています/.test(await p.textContent('#budgets .bRow.over')), "注意・超えたことを文字でも出す");
// 振り返りでは全部の予算を、バー1本と「残り（%）」の文字で。超えたカテゴリが一番上
await p.click("#budgetGo"); await p.waitForTimeout(200);
ok(await p.isVisible("#pLook"), "「予算をすべて見る」で振り返りへ");
await p.click("#lEnd"); await p.waitForTimeout(100);
const lc = await ev(() => [...document.querySelectorAll("#lCats .cat.hasBud")].map(r => r.dataset.cat));
ok(lc[0] === "住居" && lc.length === 3, "振り返りは予算を超えたカテゴリが一番上：" + lc);
ok(await ev(() => [...document.querySelectorAll("#lCats .cat.hasBud")].every(r => r.querySelectorAll(".bGauge").length === 1 && !r.querySelector(".bar")) && !document.querySelector("#lCats .lBud .bGauge")), "予算のあるカテゴリのバーは1本");
ok(/残り ¥9,000（予算の10%）/.test(await p.textContent("#lCats")) && await ev(() => !!document.querySelector("#lCats .lBud.over svg.budMark") && !!document.querySelector("#lCats .lBud.warn svg.budMark") && !document.querySelector("#lCats .lBud.ok svg.budMark")), "残りと%を文字で、注意・超えは「!」の印も");
ok(await gauge("#lCats .cat.ok .bGauge i") === await cssColor("--good"), "予算内は緑");
await p.click("#lToday"); await p.click("#cNow");
// 4. 記録すると、予算の何%になったかを知らせる
await p.click("#tAdd"); await ev(() => { cat = "日用品"; pay = "財布"; payHint(); });
await p.fill("#amt", "7500"); await p.click("#save"); await p.waitForTimeout(150);
ok(/12月の日用品が予算の85%になりました（残り¥1,500）/.test(await p.textContent("#toast")), "80%を超えたら知らせる：" + await p.textContent("#toast"));
await ev(() => { cat = "食費"; pay = "カードA"; payHint(); });
await p.fill("#amt", "6000"); await p.click("#save"); await p.waitForTimeout(150);
ok(/12月の食費は予算を¥1,000超えました/.test(await p.textContent("#toast")), "カードの利用でも超えたら知らせる：" + await p.textContent("#toast"));
await ev(() => { cat = "交通費"; pay = "財布"; payHint(); });
await p.fill("#amt", "500"); await p.click("#save"); await p.waitForTimeout(150);
ok(!/予算/.test(await p.textContent("#toast")), "予算のないカテゴリでは何も言わない");
// 5. これ買って大丈夫？：予算のあるカテゴリごとに、使うと超えるかを出す
await p.click("#tHome"); await p.click("#buyOpen"); await p.fill("#buyAmt", "1000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(250);
const bb = await ev(() => [...document.querySelectorAll("#buyBudget .buyBud")].map(r => [r.dataset.cat, r.className.replace("buyBud ", ""), r.querySelector(".v").textContent]));
ok(JSON.stringify(bb) === JSON.stringify([["食費", "over", "すでに予算を¥1,000超えています"], ["日用品", "warn", "残り ¥1,500 → ¥500"], ["住居", "over", "すでに予算を¥10,000超えています"]]), "買う前判定に予算の残りを出す：" + JSON.stringify(bb));
await p.fill("#buyAmt", "2000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(250);
ok(/残り ¥1,500 → 予算を¥500超えます/.test(await p.textContent('#buyBudget .buyBud[data-cat="日用品"]')), "使うと超えるなら超える額を出す");
const before = await ev(() => localStorage.getItem("kakeibo-v1"));
await p.click("#buyClose"); ok(await ev(() => localStorage.getItem("kakeibo-v1")) === before, "買う前判定は何も保存しない");
// 6. 振り返り：過去の月も今の予算と比べる
await p.click("#cLook"); await p.click("#mPrev"); await p.waitForTimeout(150);
ok(/食費.*¥40,000予算を ¥15,000 超え（160%）/.test(await p.textContent("#lCats")), "振り返りでも予算と比べる：" + await p.textContent("#lCats"));
ok(await p.isHidden("#lMode"), "過去の月は「今日まで／月末の見込み」の切り替えを出さない");
// 7. 金額を隠すと予算の金額も隠す
await p.click("#cNow"); await p.click("#hideFree"); await p.waitForTimeout(100);
ok(!/[0-9],[0-9]{3}/.test(await p.textContent("#budgets")), "金額を隠すと予算の金額も伏せる");
await p.click("#hideFree");
// 8. カテゴリの名前を変えると予算もついていく。消すと予算もなくなる
await ev(() => openSetPage("pgCat")); await p.waitForTimeout(150);
await ev(() => { const r = stCats.find(x => x.name === "食費"); r.name = "食料品"; stCats = stCats.filter(x => x.name !== "住居" || (x.orig === "住居" && false)); drawCats(); });
await p.click("#stSave"); await p.waitForTimeout(150);
ok(await ev(() => JSON.stringify(Object.entries(S().budgets).sort())) === JSON.stringify([["日用品", 10000], ["食料品", 25000]]), "名前の変更に予算がついていき、消したカテゴリの予算はなくなる：" + await ev(() => JSON.stringify(S().budgets)));
await ev(() => { closeSetPages(); openSetPage("pgBudget"); }); await p.waitForTimeout(100);
ok(await p.locator('#stBudget label[data-cat="食料品"] input').inputValue() === "25,000", "予算の欄も新しい名前で出る");
// 9. 空にすると予算なし
await p.locator('#stBudget label[data-cat="日用品"] input').fill(""); await p.locator('#stBudget label[data-cat="日用品"] input').blur(); await p.waitForTimeout(100);
ok(await ev(() => !("日用品" in S().budgets)) && /日用品の予算をなくしました/.test(await p.textContent("#budgetMsg")), "空にすると予算をなくす");
// 10. 書き出し→読み込みで予算も戻る（normalize を通る）
ok(await ev(() => normalize(JSON.parse(JSON.stringify(state))).settings.budgets["食料品"]) === 25000, "書き出したデータを読み込んでも予算が残る");
ok(await ev(() => JSON.stringify(normalize({settings: {cats: ["食費"], budgets: {"食費": "abc", "ない": 100, "食費2": -5}}}).settings.budgets)) === "{}", "おかしな予算の値は読み込まない");
// 11. サンプルには予算が入っていて、自分のデータには触れない
const mine = await ev(() => localStorage.getItem("kakeibo-v1"));
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
ok(await ev(() => { showChk("look"); renderLook(); return document.querySelectorAll("#lCats .cat.hasBud").length; }) >= 2, "サンプルで予算を見られる");
ok(await ev(() => localStorage.getItem("kakeibo-v1")) === mine, "サンプルは自分のデータに触れない");
console.log(`budget ${W}px:`, bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
