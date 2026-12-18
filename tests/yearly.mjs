// 年1回の固定費と月割りの確かめ（node tests/yearly.mjs）。日付は 2026-12-11（金）10:00 に固定
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const p = await (await b.newContext({viewport: {width: 390, height: 844}})).newPage(); const errs = [], bad = [];
p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
const ok = (c, label) => { if (!c) bad.push(label); };
const ev = (f, a) => p.evaluate(f, a);
await p.clock.setFixedTime(new Date(2026, 11, 11, 10, 0, 0));
const load = async yearly => {
  await p.goto(BASE);
  await ev(y => {
    const s = emptyState(), at = (iso, h) => isoMs(iso) + h * 3600000;
    s.settings.accounts = ["銀行"]; s.settings.lastExport = Date.now();
    s.balances.push({id: "b1", date: "2026-12-10", at: at("2026-12-10", 23), vals: {"銀行": 100000}});
    s.incomes.push({id: "i1", name: "給料", amt: 200000, day: 25, rule: "prev", account: "銀行", from: "", to: ""});
    y.forEach((x, i) => s.fixed.push(Object.assign({id: "y" + i, cat: "税金", method: "銀行", rule: "next", from: "", to: "", over: {}}, x)));
    localStorage.setItem("kakeibo-v1", JSON.stringify(s));
  }, yearly);
  await p.reload(); await p.waitForTimeout(250);
};
const fm = () => ev(() => { const f = freeMoney(); return {free: f.free, after: f.afterFree, ys: f.yearSave, before: f.before.map(i => i.name + i.amt).join()}; });
// 1. 5月の自動車税 ¥36,000 → 毎月 ¥3,000 を取り分ける
await load([{name: "自動車税", amt: 36000, month: 5, day: 31}]);
let r = await fm();
ok(r.free === 97000 && r.ys === 3000, "引き落としの月でなければ、使えるお金から1/12を引く：" + JSON.stringify(r));
ok(r.after === 294000, "収入のあとの見込みからも1か月分を引く：" + r.after);
await p.click("#tHome"); await p.click("#freeBd summary");
ok(/年1回の出費の月割り/.test(await p.textContent("#freeBdBody")) && /自動車税（毎年5月 ¥36,000）÷12/.test(await p.textContent("#freeBdBody")), "計算の内訳に月割りを出す");
ok(await ev(() => monthStats("2026-12").exp) === 0 && await ev(() => monthStats("2027-05").planned + monthStats("2027-05").exp) >= 0, "年1回の固定費は、その月以外の支出に入れない");
// 2. 引き落としの月：12/20（日）→ 12/21（月）に全額。月割りは引かない
await load([{name: "保険（年払い）", amt: 24000, month: 12, day: 20}]);
r = await fm();
ok(r.free === 76000 && r.ys === 0 && /保険（年払い）24000/.test(r.before), "引き落としの月は全額を引き、月割りは引かない：" + JSON.stringify(r));
ok(r.after === 274000, "引き落としが済んだあとの見込みは、次の年の分の月割り ¥2,000 を引く：" + r.after);
ok(await ev(() => monthStats("2026-12").exp) === 24000 && await ev(() => monthStats("2027-01").exp) === 0, "振り返りは引き落としの月だけに入る");
// 3. 画面で年1回を登録する
await load([]);
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="fxSec"]'); await p.click("#addFx2"); await p.waitForTimeout(150);
ok(await p.isHidden("#fMonthWrap"), "最初は毎月");
await p.fill("#fName", "車検"); await p.fill("#fAmt", "120000");
await p.click("#fYearly");
ok(await p.isVisible("#fMonthWrap") && /1回分/.test(await p.textContent("#fAmtLabel")) && await p.isHidden("#fOverBox"), "年1回にすると何月を選べる");
await p.click("#fSave"); ok(/何月/.test(await p.textContent("#fMsg")), "何月を選ばないと保存しない");
await p.click("#fMonth .pickBtn"); await p.click('#fMonth .pickPanel button:has-text("3月")');
await p.click("#fDay .pickBtn"); await p.click('#fDay .pickPanel .pickGrid button:has-text("10")');
ok(/3\/10/.test(await p.textContent("#fNextDate")), "次の引き落とし日を出す：" + await p.textContent("#fNextDate"));
await p.click("#fSave"); await p.waitForTimeout(150);
ok(await ev(() => state.fixed.some(f => f.name === "車検" && f.month === 3 && f.day === 10 && f.amt === 120000)), "年1回の固定費を保存する");
ok(/毎年3月10日/.test(await p.textContent("#fixed")) && /月割り ¥10,000/.test(await p.textContent("#fixed")), "一覧に毎年◯月と月割りを出す");
await ev(() => openFx(state.fixed.find(f => f.name === "車検"))); await p.waitForTimeout(150);
ok(await p.getAttribute("#fYearly", "aria-pressed") === "true" && /3月/.test(await p.textContent("#fMonth .pickBtn")), "開き直すと年1回のまま");
await p.click("#fMonthly"); await p.click("#fSave"); await p.waitForTimeout(150);
ok(await ev(() => !("month" in state.fixed.find(f => f.name === "車検"))), "毎月に戻せる");
console.log("yearly:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
