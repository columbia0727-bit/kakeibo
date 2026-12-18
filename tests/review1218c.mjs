// 12/18 2回目のレビューの第2・第3段階（言葉と作りをそろえる・流れを短くする）の確認：node tests/review1218c.mjs 390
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

// 1. 画面に出してはいけない古い言葉（サンプルで全部の画面を描いたあと、隠れている所も含めて探す）
await p.goto(BASE + "?sample"); await p.waitForTimeout(500);
for (const t of ["#tAdd", "#tFixed", "#tHome"]) { await p.click(t); await p.waitForTimeout(100); }
await ev(() => { document.querySelectorAll("#fxNav [data-go]").forEach(x => x.click()); const c = S().cards[0]; openBill(c, billsOf(c)[0].key); });
await p.waitForTimeout(200);
const all = await ev(() => document.body.textContent);
const NG = ["これからの引き落とし", "先に分ける貯金", "（見込み）", "見込みに戻す", "見込みは ", "仮の予定", "予定の支出・収入（仮）", "予定（仮）を追加する", "引き落とし予定 ", "＋ 予定の支出", "請求の見込み"];
NG.forEach(w => ok(!all.includes(w), `古い言葉「${w}」が画面に残っている`));
ok(/これから出ていくお金/.test(await txt("#schH")) && /出ていく予定/.test(await txt(".accLegend")), "見出しは「これから出ていくお金」、凡例は「出ていく予定」");
ok(await txt("#tmpH") === "予定（仮）", "予定（仮）の見出し");
ok(await ev(() => [...document.querySelectorAll("#bills .line")].every(l => !/利用¥|＋固定費/.test(l.textContent))), "カードの行は短く（「予想 ›」だけ）");
await ev(() => closeBill());

// 2. 予算は「何%使用・残り」。金額を隠すと%も隠す
await ev(() => { showTab("tHome"); showChk("look"); });
await p.waitForTimeout(200);
ok(/[0-9]+%使用・(残り ¥[0-9,]+|¥[0-9,]+ 超え)/.test(await txt("#lCats")), "予算は「何%使用・残り」：" + (await txt("#lCats")).slice(0, 80));
await p.click("#hideTop"); await p.waitForTimeout(300);
ok(!/[0-9]%/.test(await ev(() => [...document.querySelectorAll("#lCats .lBud")].map(x => x.textContent).join(""))), "金額を隠すと予算の%も隠す");
await p.click("#hideTop"); await p.waitForTimeout(200);

// 3. 上の箱：収入のあとは小さく、1日あたりは出さない。目のボタンは1つ
await ev(() => showChk("now"));
ok(await ev(() => !document.getElementById("afterDay")), "収入のあとの「1日あたり」は出さない");
ok(await ev(() => document.querySelectorAll("button[id^=hide]").length === 1), "金額を隠すボタンは右上の1つだけ");

// 4. これ買って大丈夫？：要約は短く、選んだ払い方の理由は上の一文だけ。予算内のカテゴリは畳む
await p.click("#tAdd"); await p.waitForTimeout(100);
ok(await p.isVisible("#freeBuy"), "記録する画面に「買う前に確かめる」");
await p.click("#freeBuy"); await p.waitForTimeout(300);
ok(await p.isVisible("#buyBg"), "「買う前に確かめる」で「これ買って大丈夫？」が開く");
await ev(() => { buy.pay = "PayPay"; drawBuyPays(); });
await p.fill("#buyAmt", "3000000"); await p.keyboard.press("Enter"); await p.waitForTimeout(300);
if (await p.isVisible("#buyBigYes")) await p.click("#buyBigYes");
await p.waitForTimeout(1500);
const live = await txt("#buyLive");
ok(/^PayPay：足りない。.+なら足りる見込み$/.test(live) && !/件/.test(live), "上の要約は「PayPay：足りない。〇〇なら足りる見込み」：" + live);
ok(await ev(() => getComputedStyle(document.querySelector("#buyList .buyRow.sel .buyWhy")).display === "none"), "選んだ払い方の行には理由をくり返さない");
ok(await ev(() => [...document.querySelectorAll("#buyBudget .buyBud.ok")].every(x => x.hidden)), "予算内のままのカテゴリは畳む");
if (await p.isVisible("#buyBudAll")) { await p.click("#buyBudAll"); ok(await ev(() => [...document.querySelectorAll("#buyBudget .buyBud.ok")].every(x => !x.hidden)), "押すと予算内のカテゴリも出す"); }
ok(await ev(() => [...document.querySelectorAll("#buyBudget .buyBud .k")].every(k => k.getBoundingClientRect().height < 26)), "予算のカテゴリ名を2行に折らない");
await ev(() => closeBuy(true));

// 5. 移動プランの額が不足と違うときは、理由を1行
await ev(() => renderMovePlan({today: todayIso(), lows: {"プライベートバンク": {min: 900000, neg: ""}, "PayPay": {min: -1234, neg: addDays(todayIso(), 5)}}}));
ok(/PayPayの不足 ¥1,234 を千円単位に切り上げた額です/.test(await txt("#movePlan")), "移動プランに千円単位に切り上げた理由：" + await txt("#movePlan"));
await ev(() => renderAll());

// 6. 自分のデータ：はじめの設定で引き落とし元・休日・カードの次の引き落とし額
await p.goto(BASE); await ev(() => localStorage.clear()); await p.reload(); await p.waitForTimeout(300);
await p.click("#wEmpty"); await p.waitForTimeout(200);
await p.locator("#suBank input").nth(0).fill("300000"); await p.locator("#suBank input").nth(1).fill("20000"); await p.click("#suNext");
await p.fill("#suIncAmt", "200000"); await p.click("#suNext");
await p.click("#suFxPre button:has-text('家賃')");
ok(/65,000/.test(await p.getAttribute("#suFx input.num", "placeholder")), "家賃の金額の例は家賃らしい額");
await p.locator("#suFx input.num").nth(0).fill("60000");
ok(/メイン銀行から・休日は次の平日/.test(await txt("#suFx .suFxHow")), "引き落とし元と休日のときを1行で見せる：" + await txt("#suFx .suFxHow"));
await p.click("#suFx .suFxHow button");
await p.locator("#suFx select").nth(0).selectOption("PayPay"); await p.locator("#suFx select").nth(1).selectOption("prev");
ok(/PayPayから・休日は前の平日/.test(await txt("#suFx .suFxHow")), "「変える」で選んだ内容が1行に出る");
const shift = await ev(() => { for (let d = 1; d <= 28; d++) { const s = shiftNote(d, "next"); if (s) return [s, shiftNote(d, "keep")]; } return ["", ""]; });
ok(/^\d+\/\d+は.+なので、\d+\/\d+に引き落とされます。$/.test(shift[0]) && shift[1] === "", "休日でずれるときは「〇日は日曜なので〇日に」と添える：" + shift[0]);
await p.click("#suNext");
await p.click("#suCardYes"); await p.waitForTimeout(100);
await p.locator("#suCards .cardRow input").first().fill("テストカード"); await p.waitForTimeout(100);
ok(await p.isVisible("#suCardBills input"), "カードの名前を入れると、次の引き落とし額の欄が出る");
await p.fill("#suCardBills input", "45000");
await p.click("#suNext"); await p.waitForTimeout(300);
const st = await ev(() => ({fx: state.fixed[0], bill: state.tx.find(t => t.cat === CARD_PAY), b: billsOf("テストカード").find(x => x.date >= todayIso())}));
ok(st.fx && st.fx.method === "PayPay" && st.fx.rule === "prev" && st.fx.amt === 60000, "固定費は選んだ引き落とし元と休日のときで保存：" + JSON.stringify(st.fx));
ok(st.bill && st.bill.amt === 45000 && st.b && st.b.confirmed && st.b.amt === 45000, "カードの次の引き落とし額は、次の請求の確定額になる");

// 7. お知らせの帯は一度に1つ。シートを開いたら下のお知らせは消す。消したあとは「元に戻す」
await ev(() => { $("updBar").hidden = false; $("missBar").hidden = false; });
await p.waitForTimeout(100);
ok(await ev(() => [...document.querySelectorAll(".banner")].filter(x => x.offsetParent).length) === 1, "上のお知らせの帯は一度に1つ");
await ev(() => { $("updBar").hidden = true; }); await p.waitForTimeout(100);
ok(await p.isVisible("#missBar"), "前の帯を閉じたら次の帯が出る");
await ev(() => { $("missBar").hidden = true; });
await p.click("#tAdd"); await p.fill("#amt", "1200"); await p.click("#save"); await p.waitForTimeout(200);
ok(/取り消す/.test(await txt("#toast")), "記録したあとは「取り消す」");
await ev(() => openBuy()); await p.waitForTimeout(100);
ok(await ev(() => !$("toast").classList.contains("on")), "シートを開いたら下のお知らせは消す");
await ev(() => closeBuy(true));
const tid = await ev(() => state.tx.find(t => t.amt === 1200).id);
await ev(id => delUndo("tx", id, "記録"), tid); await p.waitForTimeout(100);
ok(/元に戻す/.test(await ev(() => document.querySelector("#toast button.undo").textContent)), "消したあとは「元に戻す」");

// 8. 予定に入れた移動は予定（仮）の一覧に出て、その日に「移しましたか？」と聞く
await ev(() => addPlannedMove({from: "メイン銀行", to: "PayPay", amt: 5000, by: addDays(todayIso(), 3)}));
await ev(() => { showTab("tFixed"); fxShow("tmpSec"); }); await p.waitForTimeout(100);
ok(/メイン銀行 → PayPay/.test(await txt("#temps")), "予定に入れた移動を予定（仮）の一覧に出す：" + await txt("#temps"));
ok(await p.isHidden("#moveBar"), "その日の前は聞かない");
await ev(() => { change(st => st.tx.find(t => t.plan).date = todayIso()); renderAll(); }); await p.waitForTimeout(100);
ok(await p.isVisible("#moveBar") && /移しましたか/.test(await txt("#moveText")), "その日になったら「移しましたか？」");
await p.click("#moveNot"); await p.waitForTimeout(100);
ok(await ev(() => state.tx.find(t => t.plan).date === addDays(todayIso(), 1)) && await p.isHidden("#moveBar"), "「まだ」で明日に延ばす");
await ev(() => { change(st => st.tx.find(t => t.plan).date = todayIso()); renderAll(); }); await p.waitForTimeout(100);
await p.click("#moveDone"); await p.waitForTimeout(100);
ok(await ev(() => state.tx.find(t => t.plan).done === 1) && await p.isHidden("#moveBar"), "「移した」でもう聞かない");

// 9. 予定（仮）の日付の近道と、直したらエラーを消す
await ev(() => openTemp(null, "out")); await p.waitForTimeout(100);
await p.fill("#tmpName", "飲み会"); await p.fill("#tmpAmt", "5000"); await p.click("#tmpSave"); await p.waitForTimeout(100);
ok(await p.isVisible("#tmpMsg"), "日付がないとエラー");
await p.click('#tmpQuick button[data-q="7"]'); await p.waitForTimeout(100);
ok(await p.isHidden("#tmpMsg") && await ev(() => $("tmpDate").value === addDays(todayIso(), 7)), "「来週」で7日後が入り、エラーは消える");
await p.click('#tmpQuick button[data-q="1"]');
ok(await ev(() => $("tmpDate").value === addDays(todayIso(), 1)), "「明日」");

console.log(`review1218c ${W}px:`, bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
process.exit(bad.length || errs.length ? 1 : 0);
