// 予定の支出・収入（仮）の確かめ（node tests/temps.mjs 390 / 1280）。日付は 2026-12-11（金）10:00 に固定
// 仕様：docs/specs/temps.md
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const W = Number(process.argv[2]) || 390;
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const p = await (await b.newContext({viewport: {width: W, height: 844}})).newPage(); const errs = [], bad = [];
p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
const ok = (c, label) => { if (!c) bad.push(label); };
const ev = (f, a) => p.evaluate(f, a);
await p.clock.setFixedTime(new Date(2026, 11, 11, 10, 0, 0));
// 銀行 ¥100,000（12/10 の記録）、給料 ¥200,000 は毎月25日 → 次の収入は 12/25。固定費なし → 使えるお金 ¥100,000
const load = async (temps, more) => {
  await p.goto(BASE);
  await ev(([t, m]) => {
    const s = emptyState(), at = (iso, h) => isoMs(iso) + h * 3600000;
    s.settings.accounts = ["銀行", "財布", "貯金"]; s.settings.savings = ["貯金"]; s.settings.lastExport = Date.now();
    s.settings.cards = ["カード"]; s.settings.cardInfo = {"カード": {close: 0, lag: 1, pay: 10, account: "銀行"}};
    s.balances.push({id: "b1", date: "2026-12-10", at: at("2026-12-10", 23), vals: {"銀行": 100000, "財布": 0, "貯金": 50000}});
    s.incomes.push({id: "i1", name: "給料", amt: 200000, day: 25, rule: "prev", account: "銀行", from: "", to: ""});
    s.temps = t;
    if (m) Object.assign(s, m);
    localStorage.setItem("kakeibo-v1", JSON.stringify(s));
  }, [temps, more || null]);
  await p.reload(); await p.waitForTimeout(250);
};
const fm = () => ev(() => { const f = freeMoney(); return {free: f.free, after: f.afterFree, next: f.next, before: f.before.map(i => i.name + i.amt + "@" + i.date).join(), after2: f.after.map(i => i.name + i.amt + "@" + i.date).join()}; });
const T = (id, kind, name, amt, date, pay) => ({id, kind, name, amt, date, pay});

// 1. 予定なし → ¥100,000
await load([]);
let r = await fm();
ok(r.free === 100000 && r.next === "2026-12-25", "予定なしは ¥100,000：" + JSON.stringify(r));
ok(await p.isHidden("#tempNote") && await p.isHidden("#tempPast"), "予定がないときは注記を出さない");

// 2. 次の収入日より前の予定の支出・収入は、使えるお金に入る。収入（仮）でも次の収入日は変わらない
await load([T("a", "out", "飲み会", 5000, "2026-12-20", "銀行"), T("b", "in", "立て替えた分", 3000, "2026-12-15", "財布")]);
r = await fm();
ok(r.free === 98000, "支出（仮）を引き、収入（仮）を足す：" + JSON.stringify(r));
ok(r.next === "2026-12-25", "収入（仮）で次の収入日を変えない：" + r.next);
ok(/飲み会（仮）5000@2026-12-20/.test(r.before), "これからの引き落としに支出（仮）が入る：" + r.before);
await p.click("#tHome"); await p.click("#freeBd summary");
const bd = await p.textContent("#freeBdBody");
ok(/予定（仮）の支出/.test(bd) && /12\/20 飲み会/.test(bd) && /予定（仮）の収入/.test(bd) && /12\/15 立て替えた分/.test(bd), "計算の内訳に予定（仮）を出す：" + bd);
ok(/予定（仮）2件（支出 −¥5,000・収入 ＋¥3,000）を入れた金額です/.test(await p.textContent("#tempNote")) && /予定（仮）を入れないと ¥100,000/.test(await p.textContent("#freeBdBody")), "入れなかった場合の金額は計算の内訳に出す：" + await p.textContent("#tempNote"));
ok(/飲み会（仮）/.test(await p.textContent("#sched")) && /予定（仮）/.test(await p.textContent("#sched")), "これからの引き落としの一覧に出す");
await p.click('#sched .line.tap:has-text("飲み会")'); await p.waitForTimeout(150);
ok(await p.isVisible("#tmpBg") && await p.inputValue("#tmpName") === "飲み会", "一覧の予定（仮）を押すと直せる");
await p.keyboard.press("Escape"); await p.waitForTimeout(100);
// 金額を隠しているときは、注記の金額も隠す
await p.click("#hideTop"); await p.waitForTimeout(100);
ok(!/¥[0-9]/.test(await p.textContent("#tempNote")), "金額を隠すと注記の金額も隠す：" + await p.textContent("#tempNote"));
await p.click("#hideTop"); await p.waitForTimeout(100);

// 3. 次の収入日より後の予定は、収入のあとの見込みに入る
await load([T("c", "out", "旅行", 30000, "2027-01-10", "銀行"), T("d", "in", "お祝い", 10000, "2027-01-05", "銀行")]);
r = await fm();
ok(r.free === 100000 && r.after === 280000, "収入日より後の予定は、収入のあとの見込みに入る：" + JSON.stringify(r));

// 4. 今日の予定は入れる。日付を過ぎた予定は入れずに知らせる
await load([T("e", "out", "ランチ", 1500, "2026-12-11", "財布"), T("f", "out", "忘年会", 6000, "2026-12-09", "銀行")]);
r = await fm();
ok(r.free === 98500, "今日の予定は入れ、過ぎた予定は入れない：" + JSON.stringify(r));
await p.click("#tHome");
ok(await p.isVisible("#tempPast") && /12\/9 忘年会/.test(await p.textContent("#tempPast")), "日付を過ぎた予定を知らせる：" + await p.textContent("#tempPast"));
await p.click("#tempPastGo"); await p.waitForTimeout(300);
ok(await p.isVisible("#tmpSec") && /日付を過ぎています/.test(await p.textContent("#temps")), "知らせから予定の一覧へ行ける");

// 5. カードで払う予定は、そのカードの引き落とし日に引き落とし口座から。貯金用の口座の予定は使えるお金に入れない
await load([T("g", "out", "服", 10000, "2026-12-15", "カード"), T("h", "in", "臨時", 20000, "2026-12-14", "貯金")]);
r = await fm();
ok(r.free === 100000 && /服（仮）10000@2027-01-12/.test(r.after2) && r.after === 290000, "カードの予定は引き落とし日（1/11 は祝日なので 1/12）に、貯金用の口座の予定は使えるお金に入れない：" + JSON.stringify(r));

// 6. 画面で追加する（過去の日付は入れられない・取り消せる）
await load([]);
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#fxNav [data-go="tmpSec"]'); await p.click("#addTempOut"); await p.waitForTimeout(150);
ok(await p.isVisible("#tmpBg") && await p.getAttribute("#tmpKOut", "aria-pressed") === "true" && await p.isHidden("#tmpRec") && await p.isHidden("#tmpDel"), "支出（仮）の追加を開く");
await p.fill("#tmpName", "飲み会"); await p.fill("#tmpAmt", "4500");
await p.click("#tmpSave"); ok(/日を入れて/.test(await p.textContent("#tmpMsg")), "日付がないと保存しない");
await p.fill("#tmpDate", "2026-12-01"); await p.click("#tmpSave");
ok(/今日より前/.test(await p.textContent("#tmpMsg")), "過去の日付は予定にしない");
await p.fill("#tmpDate", "2026-12-19"); await p.click('#tmpPays button:has-text("財布")'); await p.click("#tmpSave"); await p.waitForTimeout(150);
ok(await p.isHidden("#tmpBg") && await ev(() => state.temps.length === 1 && state.temps[0].pay === "財布" && state.temps[0].amt === 4500 && state.temps[0].kind === "out"), "予定（仮）を保存する");
ok(await ev(() => JSON.parse(localStorage.getItem("kakeibo-v1")).temps.length) === 1, "端末に保存される");
ok((await fm()).free === 95500, "保存した予定が使えるお金に入る");
ok(/飲み会/.test(await p.textContent("#temps")) && /財布/.test(await p.textContent("#temps")), "一覧に出る");
ok(/使えるお金は ¥100,000 → ¥95,500 です/.test(await p.textContent("#toast")), "保存したあとに使えるお金の前後を知らせる：" + await p.textContent("#toast"));
await p.click("#toast .undo"); await p.waitForTimeout(100);
ok(await ev(() => state.temps.length) === 0, "追加を取り消せる");
// 収入（仮）
await p.click('#fxNav [data-go="tmpSec"]'); await p.click("#addTempIn"); await p.waitForTimeout(150);
ok(await p.getAttribute("#tmpKIn", "aria-pressed") === "true" && !(await p.textContent("#tmpPays")).includes("カード"), "収入（仮）ではカードを選ばせない");
await p.fill("#tmpName", "返してもらう"); await p.fill("#tmpAmt", "2000"); await p.fill("#tmpDate", "2026-12-12"); await p.click("#tmpSave"); await p.waitForTimeout(150);
ok((await fm()).free === 102000, "収入（仮）を保存すると増える");

// 7. 実際に使ったら記録する → 記録に変わり、予定から外れる（二重に数えない）。取り消すと予定に戻る
await load([T("k", "out", "飲み会", 5000, "2026-12-20", "財布")]);
await ev(() => openTemp(state.temps[0])); await p.waitForTimeout(150);
ok(await p.isVisible("#tmpRec") && /実際に使った/.test(await p.textContent("#tmpRec")), "保存済みの予定には「記録する」を出す");
await p.click("#tmpRec"); await p.waitForTimeout(150);
ok(await p.isVisible("#vAdd") && await p.inputValue("#amt") === "5,000" && await p.inputValue("#memo") === "飲み会" && await p.inputValue("#date") === "2026-12-11", "記録する画面に入る（先の日付なら今日）");
ok(/財布/.test(await p.textContent("#pcPayText")) && /予定（仮）「飲み会」を記録にします/.test(await p.textContent("#saveMsg")), "支払方法と説明");
await p.fill("#amt", "5200"); await p.click("#save"); await p.waitForTimeout(150);
ok(await ev(() => state.temps.length === 0 && state.tx.some(t => t.memo === "飲み会" && t.amt === 5200 && t.pay === "財布")), "記録して予定から外す");
ok((await fm()).free === 94800, "実際の金額で数える（予定の分は引かない）");
ok(/予定から外しました/.test(await p.textContent("#toast")), "予定から外したことを知らせる");
await p.click("#toast .undo"); await p.waitForTimeout(150);
ok(await ev(() => state.temps.length === 1 && !state.tx.some(t => t.memo === "飲み会")), "取り消すと予定に戻る");
// クリアしたら予定とのつながりも切る
await ev(() => recordTemp(state.temps[0])); await p.click("#clearAdd"); await p.fill("#amt", "300"); await p.click("#save"); await p.waitForTimeout(150);
ok(await ev(() => state.temps.length) === 1, "クリアしたあとの記録では予定を消さない");

// 8. 削除は確認してから
await load([T("m", "out", "映画", 2000, "2026-12-13", "財布")]);
await ev(() => openTemp(state.temps[0])); await p.waitForTimeout(100);
await p.click("#tmpDel");
ok(await p.isVisible("#tmpDelConfirm") && await ev(() => state.temps.length) === 1, "押しただけでは消さない");
await p.click("#tmpDelYes"); await p.waitForTimeout(100);
ok(await ev(() => state.temps.length) === 0 && await p.isHidden("#tmpBg"), "確認すると消す");

// 9. カレンダーに出す・名前の変更についていく・これ買って大丈夫？にも入る
await load([T("n", "out", "飲み会", 5000, "2026-12-20", "銀行"), T("o", "in", "臨時", 1000, "2026-12-20", "財布")]);
ok(await ev(() => plannedOn("2026-12-20").filter(x => x.t).length) === 2, "カレンダーのその日の予定に出す");
await p.click("#tFixed"); await p.click('#fxNav [data-go="calSec"]'); await p.click('#pCal button:has-text("20")'); await p.waitForTimeout(150);
ok(/飲み会（仮）/.test(await p.textContent("#pCalDay")), "カレンダーで日を押すと予定（仮）が出る：" + await p.textContent("#pCalDay"));
ok(await ev(() => usageOf("acc", "銀行")) >= 1 && await ev(() => { applyRenames(state, {"銀行": "メイン"}, {}, {}); return state.temps[0].pay; }) === "メイン", "口座の名前を変えると予定（仮）もついていく");
await load([T("n", "out", "飲み会", 5000, "2026-12-20", "銀行")]);
ok(await ev(() => simulate({method: "銀行", amt: 1000, date: "2026-12-11"}).free) === 94000, "これ買って大丈夫？の試算にも予定（仮）が入る");

// 10. 前の版（version 6）のデータもそのまま開ける
await p.goto(BASE);
await ev(() => { const s = emptyState(); s.version = 6; delete s.temps; s.settings.lastExport = Date.now(); s.tx.push({id: "t1", date: "2026-12-01", memo: "x", cat: "食費", amt: 100, pay: "現金", at: 1}); localStorage.setItem("kakeibo-v1", JSON.stringify(s)); localStorage.removeItem("kakeibo-backup"); });
await p.reload(); await p.waitForTimeout(250);
ok(await ev(() => Array.isArray(state.temps) && state.temps.length === 0 && state.version === 7 && state.tx.length === 1), "version 6 のデータを読み、予定（仮）は空で始める");
ok(await ev(() => !!localStorage.getItem("kakeibo-backup")), "読み替える前のデータを控えに残す");
ok(await ev(() => normalize({temps: [{id: "x", kind: "zzz", name: "a", amt: "1200", date: "2026-12-20", pay: "現金"}, {id: "y", amt: 0, date: "2026-12-20"}, null]}).temps.map(t => t.kind + t.amt).join()) === "out1200", "壊れた予定（仮）は読み飛ばす");

// 11. サンプルにも例がある
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
ok(await ev(() => state.temps.length) >= 2 && await p.isVisible("#tempNote"), "サンプルに予定（仮）の例がある");

console.log(`temps ${W}px:`, bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
