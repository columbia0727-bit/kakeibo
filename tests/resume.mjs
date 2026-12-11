// ざっくり残高合わせ・今日から再開の確かめ（node tests/resume.mjs）
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const p = await (await b.newContext({viewport: {width: 390, height: 844}})).newPage(); const errs = [], bad = [];
p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
const ok = (c, label) => { if (!c) bad.push(label); };
const ev = (f, a) => p.evaluate(f, a);
const DAY = 86400000;
const load = async ago => {
  await p.goto(BASE);
  await ev(ago => {
    const s = emptyState(), t0 = Date.now() - ago * 86400000 - 3600000, d0 = new Date(t0 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    s.settings.accounts = ["銀行", "財布"]; s.settings.lastExport = Date.now();
    s.balances.push({id: "b1", date: d0, at: t0, vals: {"銀行": 100000, "財布": 10000}});
    s.tx.push({id: "t1", date: d0, memo: "昼", cat: "食費", amt: 1000, pay: "財布", at: t0 + 1000});
    localStorage.setItem("kakeibo-v1", JSON.stringify(s));
  }, ago);
  await p.reload(); await p.waitForTimeout(250);
};
// 1. しばらく記録していないと「今日から再開」を出す
await load(10);
ok(await p.isVisible("#resumeBar") && /10日/.test(await p.textContent("#resumeText")), "10日記録がないと「今日から再開」を出す");
await load(3);
ok(await p.isHidden("#resumeBar"), "3日なら出さない");
await load(10);
await p.click("#resumeLater"); await p.waitForTimeout(100);
ok(await p.isHidden("#resumeBar") && await ev(() => S().resumeSnooze > Date.now()), "「あとで」で3日出さない");
await ev(() => { change(st => st.settings.resumeSnooze = 0); renderAll(); });
await p.click("#resumeGo"); await p.waitForTimeout(300);
ok(await p.isVisible("#bankForm"), "「残高を入れて再開する」で残高の入力を開く");
// 2. 残高を合わせると差を見せる（財布の推定 ¥9,000 → 実際 ¥6,000）
await p.fill('#bankInputs input[data-acct="財布"]', "6000"); await p.click("#saveBank"); await p.waitForTimeout(200);
ok(/推定との差：財布 −¥3,000/.test(await p.textContent("#bankMsg")) && /数えていません/.test(await p.textContent("#bankMsg")), "推定との差を見せる：" + await p.textContent("#bankMsg"));
ok(await p.isHidden("#resumeBar"), "残高を入れたら「今日から再開」は消える");
const exp0 = await ev(() => monthStats(monthKey(todayIso())).exp);
ok(await ev(() => estimate(todayIso(), Date.now()).vals["財布"]) === 6000, "残高は入れた金額に合う");
ok(await p.isVisible("#bankGap") && /¥3,000/.test(await p.textContent("#bankGap")), "差を使途不明の支出にするか選べる");
await p.click("#bankGap"); await p.waitForTimeout(200);
ok(await ev(() => state.tx.some(t => t.memo === "使途不明（残高合わせ）" && t.amt === 3000 && t.cat === "その他" && t.pay === "財布")), "使途不明の支出として記録する");
ok(await ev(() => estimate(todayIso(), Date.now()).vals["財布"]) === 6000, "使途不明を入れても残高はもう一度減らない");
ok(await ev(() => monthStats(monthKey(todayIso())).exp) === exp0 + 3000, "振り返りの支出には入る");
// 3. 推定より多いときはボタンを出さない
await p.click("#bankOpen"); await p.fill('#bankInputs input[data-acct="銀行"]', "105000"); await p.click("#saveBank"); await p.waitForTimeout(200);
ok(/銀行 \+¥5,000/.test(await p.textContent("#bankMsg")) && await p.isHidden("#bankGap"), "推定より多いときは差だけ見せる");
// 4. サンプルでは出さない
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
ok(await p.isHidden("#resumeBar"), "サンプルでは出さない");
console.log("resume:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
