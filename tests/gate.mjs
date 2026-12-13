// 開く前の確認：保存できない開き方・アプリの中のブラウザ（node tests/gate.mjs）
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const bad = [], errs = [];
const ok = (c, label) => { if (!c) bad.push(label); };
const UA = {
  ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  crios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  line: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0",
  insta: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0.0.0 (iPhone15,2; iOS 18_0; ja_JP)",
  xAndroid: "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 TwitterAndroid",
  wv: "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
};
const BLOCK = () => { Object.defineProperty(window, "localStorage", {get(){ throw new DOMException("The operation is insecure.", "SecurityError"); }}); };
const FULL = () => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){ if (k === "kakeibo-seed") return set.call(this, "kakeibo-v1", v); throw new DOMException("full", "QuotaExceededError"); }; };
const open = async ({ua = "", init, path = "", w = 390, ctx: c0} = {}) => {
  const ctx = c0 || await b.newContext({viewport: {width: w, height: 844}, userAgent: ua || undefined});
  if (init && !c0) await ctx.addInitScript(init);
  const p = await ctx.newPage(); p.on("pageerror", e => errs.push(e.message));
  await p.goto(BASE + path); await p.waitForTimeout(300);
  return {p, ctx};
};
const vis = (p, s) => p.isVisible(s);

// 保存できない（すべての Cookie をブロック など）：入力の前に止める
for (const [name, init] of [["ブロック", BLOCK], ["空きなし", FULL]]) {
  const {p, ctx} = await open({ua: UA.ios, init});
  ok(await vis(p, "#gateScr") && /保存できません/.test(await p.textContent("#gateH")), `${name}：保存できない案内を出す`);
  ok(await vis(p, "#gateRetry") && await p.isHidden("#gateStay") && await p.isHidden("#welcome"), `${name}：「このまま使う」は出さず、始める画面にも進ませない`);
  ok(/すべての Cookie をブロック/.test(await p.textContent("#gateHow")), `${name}：iPhone の直しかたを出す`);
  ok(await p.getAttribute("#gateSample", "href") === "./?sample", `${name}：サンプルは見られる`);
  // 押す所は40px以上・文字は12px以上
  const small = await p.evaluate(() => [...document.querySelectorAll("#gateScr button:not([hidden]), #gateScr a:not([hidden])")].filter(e => e.getBoundingClientRect().height < 40).map(e => e.id));
  ok(!small.length, `${name}：押す所は40px以上 ${small}`);
  const tiny = await p.evaluate(() => [...document.querySelectorAll("#gateScr *")].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 12).length);
  ok(!tiny, `${name}：文字は12px以上`);
  await ctx.close();
}
{ // サンプルのページは保存しないので、保存できなくても見られる
  const {p, ctx} = await open({ua: UA.ios, init: BLOCK, path: "?sample"});
  ok(await p.isHidden("#gateScr") && await vis(p, "#tHome"), "保存できなくてもサンプルは見られる");
  await ctx.close();
}
{ // 読めるデータはあるが空きがない：データは見られるまま、保存できないことを知らせる
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, userAgent: UA.ios});
  const p0 = await ctx.newPage(); await p0.goto(BASE);
  await p0.evaluate(() => { const st = emptyState(); st.balances.push({id: "b", date: todayIso(), at: Date.now(), vals: {"メイン銀行": 12345}}); localStorage.setItem("kakeibo-v1", JSON.stringify(st)); });
  await p0.close(); await ctx.addInitScript(() => { Storage.prototype.setItem = function(){ throw new DOMException("full", "QuotaExceededError"); }; });
  const {p} = await open({ctx});
  ok(await p.isHidden("#gateScr") && await p.isHidden("#welcome"), "データがあれば止めずに開く");
  ok(await vis(p, "#backupBar") && /保存できなくなっています/.test(await p.textContent("#backupText")), "保存できないことを上に知らせる");
  await ctx.close();
}
// ふつうのブラウザでは何も出さない
for (const [name, ua] of [["iPhone Safari", UA.ios], ["iPhone Chrome", UA.crios], ["Android Chrome", UA.android], ["PC", ""]]) {
  const {p, ctx} = await open({ua});
  ok(await p.isHidden("#gateScr") && await vis(p, "#welcome"), `${name}：案内を出さずに始める画面`);
  await ctx.close();
}
{ // LINE：ブラウザで開くボタン（openExternalBrowser=1）。このまま使うと、そのタブでは2回目から出さない
  const {p, ctx} = await open({ua: UA.line});
  ok(await vis(p, "#gateScr") && /LINE/.test(await p.textContent("#gateH")), "LINE の中では案内を出す");
  ok(/\?openExternalBrowser=1$/.test(await p.getAttribute("#gateExt", "href")) && await vis(p, "#gateExt"), "LINE は「ブラウザで開く」で外のブラウザへ");
  ok(await p.isHidden("#welcome"), "案内の間は始める画面を出さない");
  await p.click("#gateStay"); await p.waitForTimeout(200);
  ok(await p.isHidden("#gateScr") && await vis(p, "#welcome"), "「このまま使う」で始める画面へ");
  await p.reload(); await p.waitForTimeout(300);
  ok(await p.isHidden("#gateScr"), "「このまま使う」のあとは同じタブで何度も出さない");
  await ctx.close();
}
{ // Instagram：アドレスをコピー
  const {p, ctx} = await open({ua: UA.insta});
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], {origin: BASE.replace(/\/$/, "")});
  ok(await vis(p, "#gateScr") && /Instagram/.test(await p.textContent("#gateH")) && await vis(p, "#gateCopy") && await p.isHidden("#gateExt"), "Instagram の中では案内とコピーを出す");
  await p.click("#gateCopy"); await p.waitForTimeout(200);
  ok(await vis(p, "#gateCopied") && await p.evaluate(() => navigator.clipboard.readText()) === BASE, "アドレス（?なし）をコピーできる");
  await ctx.close();
}
for (const [name, ua, re] of [["X（Android）", UA.xAndroid, /X の中/], ["Android のアプリ", UA.wv, /アプリの中のブラウザ/]]) {
  const {p, ctx} = await open({ua});
  ok(await vis(p, "#gateScr") && re.test(await p.textContent("#gateH")), `${name}：案内を出す`);
  await ctx.close();
}
{ // X の iPhone 版は見分けられないので、リンクの ?from=x で聞く。アドレスからは消す
  const {p, ctx} = await open({ua: UA.ios, path: "?from=x"});
  ok(await vis(p, "#gateScr") && /X のアプリから開きましたか/.test(await p.textContent("#gateH")) && /コンパス/.test(await p.textContent("#gateHow")), "?from=x：X から開いたかを聞き、Safari で開く方法を出す");
  ok(!/from=/.test(p.url()), "?from=x はアドレスから消す（Safari で開き直したときに出さない）");
  await p.click("#gateStay"); await p.waitForTimeout(200);
  ok(await p.isHidden("#gateScr") && await vis(p, "#welcome"), "?from=x：このまま使える");
  await ctx.close();
  const r = await open({ua: UA.ios, path: "?from=x&sample"});
  ok(await r.p.isHidden("#gateScr"), "サンプルでは出さない");
  await r.ctx.close();
}
{ // アプリの中で、しかも保存できない：開き直す案内（このまま使うは出さない）
  const {p, ctx} = await open({ua: UA.line, init: BLOCK});
  ok(await vis(p, "#gateScr") && /LINE/.test(await p.textContent("#gateH")) && await p.isHidden("#gateStay"), "LINE で保存できないときは開き直す案内だけ");
  await ctx.close();
}
{ // ホーム画面から開いているときは出さない
  const ctx = await b.newContext({viewport: {width: 390, height: 844}, userAgent: UA.line});
  await ctx.addInitScript(() => Object.defineProperty(navigator, "standalone", {get: () => true}));
  const {p} = await open({ctx});
  ok(await p.isHidden("#gateScr"), "ホーム画面から開いているときは出さない");
  await ctx.close();
}
{ // 既に記録がある人がアプリの中で開いたとき：このまま使うと、データがそのまま出る
  const ctx = await b.newContext({viewport: {width: 1280, height: 900}, userAgent: UA.insta});
  const p0 = await ctx.newPage(); await p0.goto(BASE); await p0.click("#gateStay");
  await p0.evaluate(() => { const st = emptyState(); st.balances.push({id: "b", date: todayIso(), at: Date.now(), vals: {"メイン銀行": 12345}}); localStorage.setItem("kakeibo-v1", JSON.stringify(st)); sessionStorage.clear(); });
  await p0.close();
  const {p} = await open({ctx});
  ok(await vis(p, "#gateScr"), "PC幅でも案内を出す");
  await p.click("#gateStay"); await p.waitForTimeout(200);
  ok(await p.isHidden("#welcome") && await p.evaluate(() => state.balances.length === 1), "このまま使うと、今までのデータで開く");
  await ctx.close();
}
await b.close();
if (errs.length) bad.push("ページのエラー: " + errs.join(" / "));
console.log(bad.length ? "gate: 不合格\n- " + bad.join("\n- ") : "gate: すべて合格");
process.exit(bad.length ? 1 : 0);
