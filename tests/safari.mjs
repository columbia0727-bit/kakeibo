// iPhone の Safari（ホーム画面に追加していない）でのデータ消失対策の確かめ（node tests/safari.mjs）
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const bad = [], errs = [];
const ok = (c, label) => { if (!c) bad.push(label); };
const DAY = 86400000;
const run = async (ua, setup) => {
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, userAgent: ua});
  const p = await ctx.newPage(); p.on("pageerror", e => errs.push(e.message));
  await p.goto(BASE); await p.evaluate(s => {
    const st = emptyState(); st.settings.createdAt = Date.now() - s.age * 86400000; st.settings.lastExport = s.exp ? Date.now() - s.exp * 86400000 : 0;
    if (s.snooze) st.settings.a2hsSnooze = Date.now() + 86400000;
    st.balances.push({id: "b", date: todayIso(), at: Date.now(), vals: {"メイン銀行": 1000}});
    localStorage.setItem("kakeibo-v1", JSON.stringify(st));
  }, setup); await p.reload(); await p.waitForTimeout(250);
  return p;
};
let p = await run(IOS, {age: 1, exp: 1});
ok(await p.isVisible("#a2hsBar"), "iPhone の Safari では、ホーム画面に追加するお知らせを出す");
await p.click("#a2hsLater"); ok(await p.isHidden("#a2hsBar") && await p.evaluate(() => S().a2hsSnooze > Date.now()), "「あとで」で7日出さない");
await p.close();
p = await run(IOS, {age: 1, exp: 1}); await p.click("#a2hsHow"); await p.waitForTimeout(1200);
ok(await p.isVisible("#setBg") && await p.evaluate(() => { const r = $("secApp").getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }), "「追加のしかた」で設定のホーム画面の項目を開く");
ok(await p.isVisible("#persistHint"), "設定に、データを消されにくくする設定の状態を出す");
await p.close();
p = await run(IOS, {age: 10, exp: 8, snooze: true});
ok(await p.isHidden("#a2hsBar") && await p.isVisible("#backupBar") && /iPhone のブラウザ/.test(await p.textContent("#backupText")), "iPhone の Safari は書き出しのお知らせを7日ごとに");
await p.close();
p = await run("", {age: 10, exp: 8});
ok(await p.isHidden("#a2hsBar") && await p.isHidden("#backupBar"), "iPhone 以外は今までどおり（30日ごと）");
await p.close();
// ホーム画面から開いている iPhone では「ホーム画面に追加して」と出さない（12/11 矛盾した文言が出た）
for (const persisted of [false, true]) {
  const c2 = await b.newContext({viewport: {width: 390, height: 844}, userAgent: IOS});
  await c2.addInitScript(v => { Object.defineProperty(navigator, "standalone", {get: () => true}); if (navigator.storage) navigator.storage.persisted = () => Promise.resolve(v); }, persisted);
  const q = await c2.newPage(); q.on("pageerror", e => errs.push(e.message));
  await q.goto(BASE); await q.evaluate(() => { const st = emptyState(); st.balances.push({id: "b", date: todayIso(), at: Date.now(), vals: {"メイン銀行": 1000}}); localStorage.setItem("kakeibo-v1", JSON.stringify(st)); });
  await q.reload(); await q.waitForTimeout(250);
  ok(await q.isHidden("#a2hsBar"), "ホーム画面から開いているときは追加のお知らせを出さない");
  await q.click("#openSet"); await q.waitForTimeout(200);
  const txt = (await q.textContent("#installHint")) + (await q.textContent("#persistHint"));
  ok(/ホーム画面から開いています/.test(txt) && !/追加して|追加すると|使えていません/.test(txt), "ホーム画面から開いているとき、設定に「追加して」と出さない（persisted=" + persisted + "）：" + txt);
  await q.click("#setClose"); await q.evaluate(() => openSetup()); await q.waitForTimeout(150);
  await q.evaluate(() => { su.step = SU_LAST; renderSetup(); }).catch(() => {});
  ok(!/ホーム画面に追加/.test(await q.textContent("#setupBg")), "はじめの設定の最後にも、ホーム画面に追加をすすめない");
  await c2.close();
}
// ブラウザで開いている iPhone では、追加をすすめる
p = await run(IOS, {age: 1, exp: 1}); await p.evaluate(() => { navigator.storage.persisted = () => Promise.resolve(false); renderPersist(); }); await p.waitForTimeout(100);
ok(/ホーム画面に追加して/.test(await p.textContent("#persistHint")), "ブラウザで開いている iPhone では、ホーム画面に追加をすすめる");
await p.close();
const ctx = await b.newContext({viewport: {width: 390, height: 844}, userAgent: IOS}); p = await ctx.newPage();
await p.goto(BASE + "?sample"); await p.waitForTimeout(300); ok(await p.isHidden("#a2hsBar"), "サンプルでは出さない");
console.log("safari:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
