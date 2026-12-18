// 「これ買って大丈夫？」の確かめ（node tests/buy.mjs 390 / 1280）。仕様書 docs/specs/buy-check.md の 7章
// 日付を 2026-12-11（金）10:00 に固定し、架空の数字で判定が手計算と一致するかを見る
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

// 架空のデータ。opt で一部を変える
const fixture = opt => p.evaluate(o => {
  const s = emptyState(), at = (iso, h) => isoMs(iso) + h * 3600000;
  s.settings.accounts = ["銀行", "財布"]; s.settings.cards = ["カードA", "カードB"]; s.settings.lastExport = Date.now();
  s.settings.cardInfo = {"カードA": {close: 0, lag: 1, pay: 27, account: "銀行"}, "カードB": {close: 15, lag: 1, pay: 10, account: "銀行"}};
  if (o.hide) s.settings.hideFree = true;
  const bd = o.balDate || "2026-12-10";
  s.balances.push({id: "b1", date: bd, at: at(bd, 23), vals: {"銀行": o.bank ?? 100000, "財布": o.wallet ?? 5000}});
  s.incomes.push({id: "i1", name: "給料", amt: 200000, day: 25, rule: "prev", account: "銀行", from: "", to: ""});
  s.fixed.push({id: "f1", cat: "住居", name: "家賃", amt: 60000, method: "銀行", day: 27, rule: "next", from: "", to: ""});
  if (o.water) s.fixed.push({id: "f2", cat: "光熱費", name: "水道", amt: 3000, method: "銀行", day: 20, rule: "next", from: "", to: ""});
  // ふだんの支出：毎日 ¥(o.daily) を財布で（残高の記録より前の時刻なので残高からは引かない）
  const from = o.livingFrom || "2026-11-01";
  if (!o.noLiving) for (let d = from; d <= "2026-12-10"; d = addDays(d, 1)) s.tx.push({id: "t" + d, date: d, memo: "", cat: "食費", amt: o.daily || 1000, pay: "財布", at: at(d, 12)});
  if (o.big) s.tx.push({id: "tbig", date: "2026-12-01", memo: "家電", cat: "その他", amt: 50000, pay: "財布", at: at("2026-12-01", 13)});
  if (o.move) s.tx.push({id: "mv", date: "2026-12-18", memo: "銀行→財布", cat: "移動", amt: 10000, pay: "銀行", to: "財布", at: at("2026-12-10", 22)});
  if (o.confB) s.tx.push({id: "cb", date: "2027-01-12", memo: "カードBの請求", cat: "カード払い", card: "カードB", billKey: "2027-01", amt: 20000, pay: "銀行", at: at("2026-12-10", 22)});
  if (o.empty) { s.balances = []; s.tx = []; }
  localStorage.setItem("kakeibo-v1", JSON.stringify(s)); localStorage.removeItem("kakeibo-backup");
}, opt || {});
const load = async opt => { await p.goto(BASE); await fixture(opt); await p.reload(); await p.waitForTimeout(250); };
const judge = (m, amt, date) => ev(([m, amt, date]) => { const r = judgeBuy(m, amt, date || todayIso(), simulate(null), dailyLiving()); return {level: r.level, reason: r.reason, f0: r.f0.afterFree, f1: r.f1.afterFree, free: r.f1.free}; }, [m, amt, date]);

// ---- 判定（7章 5〜14）
await load({move: true});
ok(await ev(() => todayIso()) === "2026-12-11", "日付の固定");
ok(await ev(() => dailyLiving().L) === 1000, "生活費の目安 ¥1,000（11/1〜12/10の40日）");
let r = await judge("財布", 6000); ok(r.level === "short" && /財布が ¥1,000 足りません/.test(r.reason), "口座の残高不足は足りない：" + r.reason);
r = await judge("銀行", 110000); ok(r.level === "short" && /銀行が ¥10,000 足りません/.test(r.reason), "銀行の残高不足：" + r.reason);
r = await judge("銀行", 90000); ok(r.level === "warn" && /残りが ¥1,000/.test(r.reason), "生活費を引くと余裕の幅（3日分）より少ない → 注意：" + r.reason);
r = await judge("銀行", 80000); ok(r.level === "ok", "生活費を引いても残る → 足りる見込み：" + r.reason);
r = await judge("銀行", 88001); ok(r.level === "warn", "余裕の幅の境目（残り ¥2,999）→ 注意");
r = await judge("銀行", 88000); ok(r.level === "ok", "余裕の幅の境目（残り ¥3,000）→ 足りる見込み");
r = await judge("カードA", 50000); ok(r.level === "ok" && /1\/27に銀行から引き落とし/.test(r.reason) && /12\/25〜2\/24/.test(r.reason), "月末締め・翌月27日払いも、次の収入日（2/25）まで期間を延ばして判定する：" + r.reason);
ok(r.f0 - r.f1 === 50000, "延ばした期間の見込みからカードの分が引かれる");
r = await judge("カードA", 400000); ok(r.level === "short" && /1\/27/.test(r.reason), "延ばした期間で足りなければ足りない：" + r.reason);
r = await judge("カードA", 50000, "2027-02-15"); ok(r.level === "unknown" && /3\/29/.test(r.reason), "引き落としが3か月より先 → わからない：" + r.reason);
r = await judge("銀行", 1000, "2027-04-01"); ok(r.level === "unknown", "口座払いでも3か月より先 → わからない");
r = await judge("銀行", 1000, "2027-01-26"); ok(r.level === "ok", "口座払いで期間より少し先なら、期間を延ばして判定する");
r = await judge("カードB", 10000); ok(r.level === "ok" && /1\/12に銀行から引き落とし（次の収入のあと）/.test(r.reason), "カードは引き落とし日から書く：" + r.reason);
ok(r.f0 - r.f1 === 10000, "カードの分は次の期間の見込みから引かれる");
// いつなら買える：収入日の当日は入金を確かめてから（注意）、翌日に足りる見込み
r = await judge("銀行", 120000, "2026-12-25"); ok(r.level === "warn" && /給料の入金を確かめてから/.test(r.reason), "収入日の当日は入金を前提 → 注意：" + r.reason);
r = await judge("銀行", 120000, "2026-12-26"); ok(r.level === "ok", "収入日の翌日は足りる見込み");
// 移動の日が答えになる（12/18 に銀行→財布 ¥10,000）
r = await judge("財布", 8000, "2026-12-17"); ok(r.level === "short", "移動の前日は財布が足りない");
r = await judge("財布", 8000, "2026-12-18"); ok(r.level === "ok", "移動の日は足りる見込み");

// 画面：いつなら買える・並び順・おすすめなし
await p.click("#tHome"); await p.click("#buyOpen"); await p.fill("#buyAmt", "8000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(1800);
const levels = await ev(() => [...document.querySelectorAll("#buyList details")].slice(1).map(d => d.dataset.level));
ok(levels.join() === [...levels].sort((a, c) => ({ok: 0, warn: 1, unknown: 2, short: 3}[a] - {ok: 0, warn: 1, unknown: 2, short: 3}[c])).join(), "選んだ払い方のほかは、判定の順に並ぶ：" + levels);
ok(await ev(() => { const d = [...document.querySelectorAll("#buyList details")]; return d[0].dataset.method === buy.pay && !d[0].hidden && d.slice(1).every(x => x.hidden); }), "選んだ払い方だけを出し、ほかは畳む");
ok(await ev(() => { const a = $("buyAns").textContent; return a.startsWith(buy.pay) && /。/.test(a); }), "一番上に一文の答え：" + await p.textContent("#buyAns"));
await p.click("#buyMore"); ok(await ev(() => [...document.querySelectorAll("#buyList details")].every(x => !x.hidden)) && /閉じる/.test(await p.textContent("#buyMore")), "「ほかの払い方と比べる」で全部出る");
await p.click("#buyMore");
await p.click('#buyPays button:has-text("財布")'); await p.waitForTimeout(300);
ok(await ev(() => document.querySelector("#buyList details").dataset.method === "財布" && document.querySelectorAll("#buyPays button[aria-pressed=true]").length === 1) && /^財布だと足りません（.+）。/.test(await p.textContent("#buyAns")), "払い方を選ぶと答えが変わり、足りない理由が出る：" + await p.textContent("#buyAns"));
ok(!(await ev(() => /おすすめ/.test($("buyRes").textContent))), "おすすめの印は付けない");
ok(/12\/18（金）以降なら足りる見込み/.test(await p.textContent('#buyList details[data-method="財布"] .buyEarly')), "いつなら買える：移動の日が出る");
await p.fill("#buyAmt", "120000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(2500);
ok(/12\/26（土）以降なら足りる見込み/.test(await p.textContent('#buyList details[data-method="銀行"] .buyEarly')), "いつなら買える：収入日の翌日が出る");
await p.fill("#buyAmt", "400000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(3500);
ok(/見つかりません/.test(await p.textContent('#buyList details[data-method="銀行"] .buyEarly')), "いつなら買える：見つからないときの文");
ok(!(await p.isHidden("#buyWhenOk")) && /1\/1（金）以降なら足りる見込みです（カードAで払う場合）/.test(await p.textContent("#buyWhenOk")), "足りる見込みが今はないとき、いちばん早い日を一覧の上に出す");
await p.fill("#buyAmt", "900000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(4000);
ok(!(await p.isHidden("#buyWhenOk")) && /見つかりません/.test(await p.textContent("#buyWhenOk")), "どれも見つからないときは一覧の上に出す");
// カードの締め日
await p.fill("#buyAmt", "1000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(800);
ok(/12\/16（あと5日）以降に使うと、引き落としは 2\/10 になります/.test(await p.textContent('#buyList details[data-method="カードB"]')), "15日締めの締め日カウンター");
ok(/1\/1（あと21日）以降に使うと、引き落としは 3\/1 になります/.test(await p.textContent('#buyList details[data-method="カードA"]')), "月末締めの締め日カウンター（2/27は土曜→3/1）");
ok(await ev(() => { const i = {close: 30}; S().cardInfo["カードB"].close = 30; const a = billKeyOfUse("カードB", "2027-02-28"), c = billKeyOfUse("カードB", "2027-03-01"); S().cardInfo["カードB"].close = 15; return a === "2027-03" && c === "2027-04"; }), "30日締めの2月は月末で締める");
ok(await ev(() => billKeyOfUse("カードA", "2028-02-29") === "2028-03" && billKeyOfUse("カードA", "2028-03-01") === "2028-04"), "うるう年の2月");
ok(await ev(() => cardPayDate("カードA", "2027-12") === "2027-12-27" && cardPayDate("カードB", "2028-01") === "2028-01-11"), "年末年始・成人の日をまたぐ引き落とし日");
await p.click("#buyClose");

// 不足が悪くなる・前からある（7章 6）
await load({bank: 2000, wallet: 200000, water: true});
r = await judge("銀行", 1000, "2026-12-15"); ok(r.level === "short" && /12\/21 水道で銀行が ¥2,000 足りなくなります（買う前は ¥1,000）/.test(r.reason), "不足額が増える → 足りない：" + r.reason);
r = await judge("財布", 1000); ok(r.level === "warn" && /買う前から 12\/21 に銀行が ¥1,000 足りません/.test(r.reason), "前からの不足が変わらない → 注意：" + r.reason);
// 確定済みの請求に上乗せ（7章 14）
await load({confB: true});
r = await judge("カードB", 10000); ok(r.f0 - r.f1 === 10000, "確定額を入れた月でも、仮の利用は上乗せされる");
// 残高が古い（7章 10）
await load({balDate: "2026-11-26"}); r = await judge("銀行", 1000); ok(r.level === "warn" && /15日たっています/.test(r.reason), "残高が15日前 → 注意");
await load({balDate: "2026-11-27"}); r = await judge("銀行", 1000); ok(r.level === "ok", "残高が14日前 → ほかの条件どおり");
// 生活費の目安（7章 15〜18）
await load({livingFrom: "2026-12-01"}); ok(await ev(() => dailyLiving().L) === null, "記録10日 → 目安なし"); r = await judge("銀行", 1000); ok(r.level === "warn" && /ふだんの支出がわかりません/.test(r.reason), "目安なしは足りる見込みにしない");
await load({livingFrom: "2026-11-21", daily: 1500}); ok(await ev(() => dailyLiving().L) === 1500, "記録20日分は20日で割る");
await load({big: true}); ok(await ev(() => { const l = dailyLiving(); return l.L === 1000 && l.bigN === 1; }), "3万円以上は除き、件数を数える");
await load({move: true, confB: true}); ok(await ev(() => dailyLiving().L) === 1000, "移動・カードの請求は目安に入らない");

// ---- 保存しないこと（7章 1〜4）
await load({});
const snap = () => ev(() => [localStorage.getItem("kakeibo-v1"), localStorage.getItem("kakeibo-backup")].join("|"));
const before = await snap(), freeBefore = await p.textContent("#freeAmt");
await p.click("#tHome"); await p.click("#buyOpen"); await p.fill("#buyAmt", "30000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(900);
await p.click("#buyTomorrow"); await p.waitForTimeout(500); await p.locator("#buyList summary").first().click();
await p.locator("#buyBasis .link").click(); await p.fill("#buyLInp", "2000"); await p.click("#buyLOk"); await p.waitForTimeout(500);
ok(/このページで入れた金額/.test(await p.textContent("#buyBasis")), "［直す］の金額を使う");
await p.click("#buyClose"); await p.waitForTimeout(200);
ok(await snap() === before, "試算しても保存データが変わらない");
ok(await p.textContent("#freeAmt") === freeBefore, "試算のあとも使えるお金の表示が同じ");
await p.click("#buyOpen"); ok(await ev(() => !/このページで入れた金額/.test($("buyBasis").textContent)), "［直す］は閉じると元に戻る"); await p.click("#buyClose");
ok(await ev(() => { const n = state.tx.length, orig = freeMoney; let threw = false; freeMoney = () => { throw new Error("x"); }; try { simulate({method: "銀行", amt: 1, date: todayIso()}); } catch (_) { threw = true; } freeMoney = orig; return threw && !SIMULATING && state.tx.length === n && !state.tx.some(t => t.id === "sim"); }), "試算の途中で失敗しても元のデータに戻る");
ok(await ev(() => { SIMULATING = true; let threw = false; try { change(st => st.tx.push({id: "zz"})); } catch (_) { threw = true; } SIMULATING = false; return threw && !localStorage.getItem("kakeibo-v1").includes('"zz"'); }), "試算中は change() で保存されない");
ok(await snap() === before, "失敗のあとも保存データが変わらない");
// この内容で記録する
await p.click("#buyOpen"); await p.fill("#buyAmt", "30000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(900);
await p.click('#buyPays button:has-text("銀行")'); await p.waitForTimeout(200); await p.locator('#buyList details[data-method="銀行"] summary').click(); await p.locator('#buyList details[data-method="銀行"] .btn.secondary').click();
ok(await p.isVisible("#vAdd") && (await p.inputValue("#amt")) === "30,000" && await ev(() => pay === "銀行" && $("date").value === "2026-12-11"), "この内容で記録する：記録画面に入る");
ok(await snap() === before, "「記録する」を押すまで保存しない");
// 打っている途中は試算しない（「完了（✓）」・Enter で試算する）。金額の欄と要約は上に残る
await p.click("#tHome"); await p.click("#buyOpen"); await p.fill("#buyAmt", "30000"); await p.waitForTimeout(200);
ok(await p.isHidden("#buyRes"), "打っている途中は試算しない");
await p.waitForTimeout(1000); ok(await p.isVisible("#buyRes") && /：(足りる見込み|注意|わからない|足りない)/.test(await p.textContent("#buyLive")), "打ち終えて少し待つと試算し、判定の要約が出る");
await p.fill("#buyAmt", "20000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(300); ok(/20,000/.test(await p.textContent("#buyFor")), "Enter ですぐ試算する");
await p.fill("#buyAmt", "30000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(300);
await p.focus("#buyAmt"); await p.keyboard.press("End"); await p.keyboard.type("0"); await p.waitForTimeout(200);
ok(await ev(() => $("buyRes").classList.contains("stale")) && /完了/.test(await p.textContent("#buyLive")), "金額を変えると前の結果を薄くして、✓を押すよう出す");
await p.evaluate(() => $("buyAmt").blur()); await p.waitForTimeout(300);
ok(await ev(() => !$("buyRes").classList.contains("stale")) && /300,000/.test(await p.textContent("#buyFor")), "欄の外を押しても試算する");
await p.evaluate(() => { const s = document.querySelector("#buyBg .sheet"); s.scrollTop = s.scrollHeight; }); await p.waitForTimeout(200);
ok(await ev(() => { const s = document.querySelector("#buyBg .sheet").getBoundingClientRect(), a = $("buyAmt").getBoundingClientRect(), l = $("buyLive").getBoundingClientRect(); return a.top >= s.top - 1 && a.bottom <= s.bottom && l.bottom <= s.bottom && l.top >= s.top; }), "下までスクロールしても金額の欄と要約が見える");
await p.click("#buyClose");
// 入力（7章 22〜23）
await p.click("#tHome"); await p.click("#buyOpen");
await p.fill("#buyAmt", "0"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(600); ok(await p.isHidden("#buyRes"), "0円では結果を出さない");
await p.fill("#buyAmt", "１２３"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(600); ok((await p.inputValue("#buyAmt")) === "123" && await p.isVisible("#buyRes"), "全角の数字");
await p.fill("#buyAmt", "1200000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(600); ok(await p.isVisible("#buyBig") && await p.isHidden("#buyRes"), "100万円以上は確かめる");
await p.click("#buyBigYes"); ok(await p.isVisible("#buyRes"), "確かめたら試算する");
ok(await ev(() => $("buyDate").min === "2026-12-11"), "過去の日付は選べない");
for (const id of ["buyToday", "buyPick", "buyTomorrow", "buyPick"]) { await p.click("#" + id); ok(await ev(() => document.querySelectorAll("#buyBg .seg button[aria-pressed=true]").length) === 1 && await p.getAttribute("#" + id, "aria-pressed") === "true", `「${id}」を押すと、色が付くのはそのボタンだけ`); }
ok(await p.isVisible("#buyDateRow"), "「日付を選ぶ」で日付の欄が出る");
await p.click("#buyClose");
// 金額を隠す（7章 24）
await load({hide: true}); await p.click("#tHome"); await p.click("#buyOpen"); await p.fill("#buyAmt", "8000"); await p.press("#buyAmt", "Enter"); await p.waitForTimeout(2000);
await p.locator("#buyList summary").first().click();
ok(await ev(() => !/¥\s?[0-9]/.test($("buyRes").textContent) && !/¥/.test($("buyLive").textContent)), "金額を隠すと、結果と読み上げに金額が出ない");
ok(await ev(() => /足りる見込み|注意|足りない/.test($("buyRes").textContent)), "隠しても判定は出る");
await p.click("#buyClose");
// 残高が未入力（7章 25）
await load({empty: true}); await p.evaluate(() => { $("welcome").hidden = true; }); await p.click("#tHome");
ok(await p.isVisible("#buyOpen"), "残高が未入力でも入口は出る"); await p.click("#buyOpen"); ok(await p.isVisible("#buyNoBal") && await p.isHidden("#buyMain"), "開くと残高の案内"); await p.click("#buyClose");

// ---- サンプル・見た目（7章 26〜27）
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
const s0 = await snap();
await p.click("#tHome"); await p.click("#buyOpen"); await p.fill("#buyAmt", "30000"); await p.press("#buyAmt", "Enter");
const t0 = Date.now(); await p.waitForSelector("#buyRes:not([hidden])"); ok(Date.now() - t0 < 1500, "結果の一覧がすぐ出る");
await p.waitForTimeout(1500); await p.locator("#buyList summary").first().click();
ok(await ev(() => document.querySelectorAll("#buyList details").length) === 5, "サンプルでは口座3つ（貯金用は除く）＋カード2枚");
const small = await ev(() => [...document.querySelectorAll("#buyBg button, #buyBg input, #buyBg summary")].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && r.height < 40; }).map(e => e.id || e.className || e.tagName));
ok(!small.length, "押す所は高さ40px以上：" + small.slice(0, 5));
const tiny = await ev(() => [...document.querySelectorAll("#buyBg *")].filter(e => e.offsetParent && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !e.closest("svg") && parseFloat(getComputedStyle(e).fontSize) < 12).map(e => e.className || e.tagName));
ok(!tiny.length, "文字は12px以上：" + tiny.slice(0, 5));
ok(await ev(() => document.querySelector("#buyBg .sheet").scrollWidth <= document.querySelector("#buyBg .sheet").clientWidth + 1), "横にはみ出さない");
await p.screenshot({path: `/tmp/buy-${W}.png`});
await p.click("#buyClose");
ok(await snap() === s0, "サンプルでも保存データに触れない");

// アプリの名前とアイコン
ok(await p.textContent("header h1") === "My家計簿" && /^サンプル｜My家計簿/.test(await p.title()), "アプリの名前は My家計簿");
ok(await ev(async () => { const m = await (await fetch("manifest.webmanifest")).json(); return m.short_name === "My家計簿"; }), "ホーム画面の名前は My家計簿");
ok(await ev(() => document.querySelector('meta[name="apple-mobile-web-app-title"]').content === "My家計簿"), "iPhone のホーム画面の名前");
console.log(`buy ${W}px:`, bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
