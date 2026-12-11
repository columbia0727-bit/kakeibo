// 口座ごとのお金（3色のバー）と移動プランの確かめ（node tests/move.mjs 390 / 1280）
// 日付を 2026-12-11（金）10:00 に固定し、架空の数字で手計算と一致するかを見る
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const W = Number(process.argv[2] || 390);
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const ctx = await b.newContext({viewport: {width: W, height: 844}});
const p = await ctx.newPage(); const errs = [], bad = [];
p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
const ok = (c, label) => { if (!c) bad.push(label); };
const ev = (f, a) => p.evaluate(f, a);
await p.clock.setFixedTime(new Date(2026, 11, 11, 10, 0, 0));
// 銀行 ¥10,000・財布 ¥(wallet)・貯金 ¥(saving)。12/21(月) 家賃 ¥60,000 を銀行から（12/20 は日曜なので次の平日）。給料は 12/25
const load = async o => {
  await p.goto(BASE);
  await ev(o => {
    const s = emptyState(), at = (iso, h) => isoMs(iso) + h * 3600000;
    s.settings.accounts = ["銀行", "財布", "貯金"]; s.settings.savings = o.saving != null ? ["貯金"] : []; s.settings.lastExport = Date.now();
    s.balances.push({id: "b1", date: "2026-12-10", at: at("2026-12-10", 23), vals: {"銀行": 10000, "財布": o.wallet, "貯金": o.saving || 0}});
    s.incomes.push({id: "i1", name: "給料", amt: 200000, day: 25, rule: "prev", account: "銀行", from: "", to: ""});
    s.fixed.push({id: "f1", cat: "住居", name: "家賃", amt: 60000, method: "銀行", day: 20, rule: "next", from: "", to: ""});
    if (o.hide) s.settings.hideFree = true;
    localStorage.setItem("kakeibo-v1", JSON.stringify(s));
  }, o);
  await p.reload(); await p.waitForTimeout(250);
  await p.click("#tHome"); await p.waitForTimeout(150);
};
const plan = () => ev(() => movePlan(freeMoney()).map(m => m.none ? `なし:${m.to}:${m.amt}:${m.by}` : `${m.from}>${m.to}:${m.amt}:${m.by}`).join(" | "));
const barOf = a => ev(a => { const r = document.querySelector(`#accBars .accRow[data-acct="${a}"]`); return r ? [...r.querySelectorAll(".accBar i")].map(i => i.className + ":" + Math.round(parseFloat(i.style.width))).join(",") + " / " + r.querySelector(".accNote").textContent : ""; }, a);

// 1. 財布から足りる
await load({wallet: 80000});
ok(await p.isVisible("#shortWarn") && await p.isVisible("#accSec"), "不足のお知らせと口座ごとのお金が出る");
ok(await plan() === "財布>銀行:50000:2026-12-20", "移動プラン：前日までに財布から ¥50,000：" + await plan());
ok(/seg_keep:17,seg_lack:83/.test(await barOf("銀行")) && /不足 ¥50,000/.test(await barOf("銀行")), "銀行のバー：予定 ¥10,000 分と不足 ¥50,000（赤）：" + await barOf("銀行"));
ok(/seg_rest:100/.test(await barOf("財布")) && /残り ¥80,000/.test(await barOf("財布")), "財布のバー：全部が残り（黄色）：" + await barOf("財布"));
ok(/12\/20までに、財布 → 銀行へ ¥50,000/.test(await p.textContent("#movePlan")), "移動プランの文");
await p.click("#shortMove"); await p.waitForTimeout(500);
ok(await ev(() => { const r = $("movePlan").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), "「移動プランを見る」で移動プランまで動く");
await p.click('#movePlan button:has-text("この移動を予定に入れる")'); await p.waitForTimeout(250);
ok(await ev(() => state.tx.some(t => t.cat === "移動" && t.date === "2026-12-20" && t.amt === 50000 && t.pay === "財布" && t.to === "銀行")), "予定に入れると、12/20 の移動として記録する");
ok(await ev(() => freeMoney().shorts.length === 0) && await p.isHidden("#shortWarn") && await p.isHidden("#movePlan"), "移動を予定に入れて計算し直すと、不足が消える");
ok(await ev(() => estimate(todayIso(), Date.now()).vals["財布"]) === 80000, "未来の日付の移動は、その日まで今の残高を変えない");

// 2. 千円単位に切り上げ・足りない分
await load({wallet: 20500});
ok(await plan() === "財布>銀行:20500:2026-12-20 | なし:銀行:29500:2026-12-20", "どこにも余裕がないとき、移せる分と足りない分：" + await plan());
ok(/ほかの口座にも余裕がありません/.test(await p.textContent("#movePlan")) && await p.isVisible('#movePlan button:has-text("自分で移動を記録する")'), "足りないときは自分で記録するボタン");
await load({wallet: 70000});
ok(await plan() === "財布>銀行:50000:2026-12-20", "ちょうどの額は切り上げない：" + await plan());

// 3. 貯金用は最後に使う
await load({wallet: 30000, saving: 100000});
ok(await plan() === "財布>銀行:30000:2026-12-20 | 貯金>銀行:20000:2026-12-20", "貯金用の口座はほかで足りないときだけ使う：" + await plan());
ok(/貯金（貯金用） → 銀行/.test(await p.textContent("#movePlan")), "貯金用から移すときはそう書く");

// 4. 金額を隠す
await load({wallet: 80000, hide: true});
ok(!/¥\s?[0-9]/.test(await p.textContent("#accSec")), "金額を隠すと、口座ごとのお金の金額も隠す");

// 5. 不足がないとき
await ev(() => { change(st => { st.settings.hideFree = false; st.balances[0].vals["銀行"] = 100000; }); renderAll(); });
ok(await p.isHidden("#movePlan") && /残り ¥40,000/.test(await barOf("銀行")), "不足がなければ移動プランは出さない");

console.log(`move ${W}px:`, bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
