// ロックと暗号化の確かめ（node tests/lock.mjs）。仕様は docs/specs/lock.md の「テスト」
const { chromium } = await import(process.env.PW || "playwright");
const fs = await import("node:fs");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const errs = [], bad = [];
const ok = (c, label) => { if (!c) bad.push(label); };
const SECRET = "ひみつのランチ";
async function newPage(w = 390){
  const ctx = await b.newContext({viewport: {width: w, height: 844}, acceptDownloads: true});
  const p = await ctx.newPage();
  p.on("pageerror", e => errs.push(e.message)); p.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
  return {ctx, p, ev: (f, a) => p.evaluate(f, a)};
}
const plainSeed = () => {
  const st = emptyState(); st.settings.lastExport = Date.now();
  st.tx.push({id: "a", date: todayIso(), memo: "ひみつのランチ", cat: "食費", amt: 1234, pay: "現金", at: Date.now()});
  st.tx.push({id: "b", date: todayIso(), memo: "本", cat: "趣味", amt: 2000, pay: "現金", at: Date.now()});
  st.balances.push({id: "x", date: todayIso(), at: Date.now() - 1000, vals: {"メイン銀行": 50000}});
  localStorage.setItem("kakeibo-v1", JSON.stringify(st));
  localStorage.setItem("kakeibo-backup", JSON.stringify({at: Date.now(), why: "update", raw: JSON.stringify(st)}));
};
const summary = ev => ev(() => [state.tx.length, state.tx.reduce((a, t) => a + t.amt, 0)].join("/"));
const stored = ev => ev(() => (localStorage.getItem("kakeibo-v1") || "") + (localStorage.getItem("kakeibo-backup") || ""));
async function unlock(p, pin){ await p.fill("#lkPin", pin); await p.click("#lkGo"); await p.waitForTimeout(900); }
async function openLockSec(p){ await p.click("#openSet"); await p.waitForTimeout(200); await p.click('.setItem[data-page="pgLock"]'); await p.waitForTimeout(200); }

// --- オンにする ---
let {ctx, p, ev} = await newPage();
await p.goto(BASE); await ev(plainSeed); await p.reload(); await p.waitForTimeout(300);
const before = await summary(ev);
ok(await p.isHidden("#lockScr"), "11. ロックなしの今のデータは、今まで通り開ける");
await openLockSec(p);
ok(/ロックはオフです/.test(await p.textContent("#lockBox")), "設定にロックの項目がある");
await p.click("#lkOnBtn");
await p.fill("#lkf1", "12"); await p.fill("#lkf2", "12"); await p.click('#lockBox button:has-text("次へ")');
ok(/4〜8桁/.test(await p.textContent("#lockBox .msg")), "短いパスコードは使えない");
await p.fill("#lkf1", "123456"); await p.fill("#lkf2", "123457"); await p.click('#lockBox button:has-text("次へ")');
ok(/同じではありません/.test(await p.textContent("#lockBox .msg")), "2つが違うと進めない");
ok(/6桁以上がおすすめ/.test(await p.textContent("#lockBox")), "6桁以上がおすすめと出す");
await p.fill("#lkf1", "123456"); await p.fill("#lkf2", "123456"); await p.click('#lockBox button:has-text("次へ")');
const rec = (await p.textContent("#lkRecCode")).trim();
ok(/パスコードを忘れて決め直すときに必要/.test(await p.textContent("#lockBox")) && /両方がわからなくなると、データは二度と開けません/.test(await p.textContent("#lockBox")), "復旧コードの画面に、なくすと開けない注意を出す");
ok(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){4}$/.test(rec), "復旧コードを表示する：" + rec);
await p.fill("#lkLast4", "ZZZZ"); await p.click("#lkMemo");
ok(/最後の4文字が違います/.test(await p.textContent("#lockBox .msg")), "復旧コードの確かめがある");
ok(await ev(() => !LK.on && !/"locked"/.test(localStorage.getItem("kakeibo-v1"))), "メモを確かめるまではオンにしない");
await p.fill("#lkLast4", rec.slice(-4).toLowerCase()); await p.click("#lkMemo"); await p.waitForTimeout(1500);
if (await p.isVisible("#lkBioNo")) { await p.click("#lkBioNo"); await p.waitForTimeout(1500); }
ok(await ev(() => LK.on) && /ロックはオンです/.test(await p.textContent("#lockBox")), "ロックをオンにできる");
const s1 = await stored(ev);
ok(!s1.includes(SECRET) && !s1.includes("ひみつ") && /"locked":1/.test(s1) && /"locked":1,"enc"/.test(await ev(() => localStorage.getItem("kakeibo-backup"))), "1. 保存したデータと保管データに中身が平文で残らない");
ok(await summary(ev) === before, "オンにしても件数・合計は同じ");

// --- 開く ---
await p.reload(); await p.waitForTimeout(400);
ok(await p.isVisible("#lockScr") && !(await ev(() => document.body.innerText.includes("ひみつのランチ"))), "開くとロック画面になり、中身は出ない");
for (let i = 1; i <= 4; i++) await unlock(p, "000000");
ok(/違います/.test(await p.textContent("#lkErr")) && await p.isVisible("#lockScr"), "3. 違うパスコードでは開けない");
await unlock(p, "000000");
ok(/待って/.test(await p.textContent("#lkErr")) && await p.isDisabled("#lkGo"), "3. 5回まちがえると待ち時間が出る");
await p.reload(); await p.waitForTimeout(300);
ok(await p.isDisabled("#lkGo"), "開き直しても待ち時間は続く");
await ev(() => localStorage.setItem("kakeibo-lockfail", JSON.stringify({n: 5, until: Date.now() - 1})));
await p.reload(); await p.waitForTimeout(300);
await unlock(p, "000000");
ok(await ev(() => { const f = JSON.parse(localStorage.getItem("kakeibo-lockfail")); return f.until - Date.now() > 50000; }), "待ったあとにまちがえると、待ち時間が延びる");
await ev(() => localStorage.removeItem("kakeibo-lockfail")); await p.reload(); await p.waitForTimeout(300);
await unlock(p, "123456");
ok(await p.isHidden("#lockScr") && await summary(ev) === before, "2. 正しいパスコードで開け、件数・合計が同じ");
ok(await ev(() => !!bkGet() && JSON.parse(bkGet().raw).tx.length === 2), "保管データも開ける");

// --- 6. 記録してすぐ閉じても残る ---
await p.click("#tAdd"); await p.fill("#amt", "777"); await p.fill("#memo", "すぐ閉じる"); await p.click("#save");
await p.reload(); await p.waitForTimeout(300); await unlock(p, "123456");
ok(await ev(() => state.tx.some(t => t.memo === "すぐ閉じる" && t.amt === 777)), "6. 記録してすぐ開き直しても、記録が残る");
const after6 = await summary(ev);

// --- 5. パスコードを変える ---
await openLockSec(p);
await p.click("#lkChg"); await p.fill("#lkf_cur", "111111"); await p.fill("#lkf_n1", "654321"); await p.fill("#lkf_n2", "654321");
await p.click('#lockBox .lkAsk button[type=submit]'); await p.waitForTimeout(800);
ok(/今のパスコードが違います/.test(await p.textContent("#lockBox .lkAsk")), "今のパスコードが違うと変えられない");
await p.fill("#lkf_cur", "123456"); await p.click('#lockBox .lkAsk button[type=submit]'); await p.waitForTimeout(1500);
ok(await p.locator("#lockBox .lkAsk").count() === 0, "パスコードを変えられる");
await p.reload(); await p.waitForTimeout(300); await unlock(p, "123456");
ok(await p.isVisible("#lockScr"), "変えたあと、古いパスコードでは開けない");
await unlock(p, "654321");
ok(await p.isHidden("#lockScr") && await summary(ev) === after6, "5. 新しいパスコードで開け、件数・合計が同じ");

// --- 4. 復旧コード ---
await p.reload(); await p.waitForTimeout(300);
await p.click("#lkForgot");
ok(await p.isVisible("#lkNoRec") && /復旧コードもわからない場合、データは開けません/.test(await p.textContent("#lkNoRec")) && /アイコンを削除して追加し直す/.test(await p.textContent("#lkNoRec")), "「パスコードを忘れた」の画面に、復旧コードもないときの説明");
await p.fill("#lkRec", "AAAA-AAAA-AAAA-AAAA-AAAA"); await p.fill("#lkNew1", "246810"); await p.fill("#lkNew2", "246810"); await p.click("#lkRecGo"); await p.waitForTimeout(900);
ok(/復旧コードが違います/.test(await p.textContent("#lkErr")), "違う復旧コードでは開けない");
await p.fill("#lkRec", rec.toLowerCase().replace(/-/g, " ")); await p.click("#lkRecGo"); await p.waitForTimeout(1800);
ok(await p.isHidden("#lockScr") && await summary(ev) === after6, "4. 復旧コードで開ける");
await p.reload(); await p.waitForTimeout(300); await unlock(p, "654321");
ok(await p.isVisible("#lockScr"), "4. 復旧したあと、古いパスコードは使えない");
await unlock(p, "246810");
ok(await p.isHidden("#lockScr"), "4. 復旧で決めた新しいパスコードで開ける");

// --- 7. 自動ロック ---
await openLockSec(p);
ok(await ev(() => $("lockBox").querySelector('.seg button[aria-pressed="true"]').textContent) === "5分", "自動ロックの既定は5分");
await p.click('#lockBox .seg button[data-min="0"]'); await p.waitForTimeout(500);
await p.click("#pgLock .setBack"); await p.click("#setClose");
const vis = h => ev(h => { Object.defineProperty(document, "hidden", {configurable: true, get: () => h}); document.dispatchEvent(new Event("visibilitychange")); }, h);
await vis(true);
ok(await p.isVisible("#lkCover"), "ほかのアプリに切り替えると、中身を隠す");
await Promise.all([p.waitForEvent("load"), vis(false)]); await p.waitForTimeout(400);
ok(await p.isVisible("#lockScr") && !(await ev(() => document.body.innerText.includes("すぐ閉じる"))), "7. 時間がたつとロック画面になり、中身が残らない");
await unlock(p, "246810");
ok(await ev(() => LK.info.autoLock === 0), "自動ロックの時間を保存する");

// --- 9. 暗号化した書き出し ---
await openLockSec(p);
await p.evaluate(() => closeSetPages()); await p.click('.setItem[data-page="pgData"]'); await p.waitForTimeout(150); await p.click("#stExport"); await p.waitForTimeout(200);
ok(await p.isVisible("#expBg") && await p.getAttribute("#expEnc", "aria-pressed") === "true", "ロック中の書き出しは「暗号化する」を最初から選ぶ");
await p.fill("#expPw", "pass-1"); await p.fill("#expPw2", "pass-2"); await p.click("#expGo");
ok(/同じではありません/.test(await p.textContent("#expMsg")), "書き出しのパスワード2つが違うと止める");
await p.fill("#expPw2", "pass-1");
const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#expGo")]);
const file = fs.readFileSync(await dl.path(), "utf8");
ok(!file.includes(SECRET) && JSON.parse(file).kakeibo === "encrypted", "暗号化したファイルに中身が平文で入らない");
await p.waitForTimeout(300);
ok(await p.isHidden("#expBg") && /暗号化/.test(await p.textContent("#dataMsg")), "書き出したことを知らせる");

// --- 8. オフにする ---
await p.evaluate(() => closeSetPages()); await p.click('.setItem[data-page="pgLock"]'); await p.waitForTimeout(200);
await p.click("#lkOff"); await p.fill("#lkf_cur", "246810"); await p.click('#lockBox .lkAsk button[type=submit]'); await p.waitForTimeout(1500);
const raw8 = await ev(() => localStorage.getItem("kakeibo-v1"));
ok(!(await ev(() => LK.on)) && raw8.includes("すぐ閉じる") && JSON.parse(raw8).version && await summary(ev) === after6, "8. オフにすると平文に戻り、件数・合計が同じ");
ok(await ev(() => JSON.parse(localStorage.getItem("kakeibo-backup")).raw.includes("ひみつ")), "8. 保管データも平文に戻る");
await p.reload(); await p.waitForTimeout(300);
ok(await p.isHidden("#lockScr"), "オフにしたあとは、パスコードなしで開く");
await ctx.close();

// --- すべてのデータを消すと、ロックも解除される ---
({ctx, p, ev} = await newPage());
await p.goto(BASE); await ev(plainSeed); await p.reload(); await p.waitForTimeout(300);
await ev(async () => { await lkEnable("1234", newRecovery(), null); localStorage.setItem("kakeibo-lockfail", JSON.stringify({n: 2})); });
await p.click("#openSet"); await p.waitForTimeout(200); await p.click('.setItem[data-page="pgData"]'); await p.waitForTimeout(150);
await p.click("#stWipe"); ok(/ロック（パスコード・復旧コード・Face ID）の設定も解除されます/.test(await p.textContent("#wipeBg")), "消す前の確認に、ロックも解除されると書く");
await p.fill("#wipeInput", "消す"); await p.click("#wipeYes"); await p.waitForTimeout(500);
ok(await ev(() => !LK.on && !/"locked"/.test(localStorage.getItem("kakeibo-v1") || "") && localStorage.getItem("kakeibo-backup") === null && localStorage.getItem("kakeibo-lockfail") === null && state.tx.length === 0), "すべてのデータを消すと、ロックと保管データも消える");
await p.reload(); await p.waitForTimeout(300);
ok(await p.isHidden("#lockScr"), "消したあとはパスコードなしで開く");
await ctx.close();

// --- 9. 別の端末（ロックなし）で読み込む ---
({ctx, p, ev} = await newPage());
await p.goto(BASE); await ev(() => { const st = emptyState(); st.settings.lastExport = Date.now(); st.settings.setupLater = 1; localStorage.setItem("kakeibo-v1", JSON.stringify(st)); }); await p.reload(); await p.waitForTimeout(300);
await p.click("#openSet"); await p.waitForTimeout(200); await p.click('.setItem[data-page="pgData"]'); await p.waitForTimeout(150);
await p.click("#stExport"); await p.waitForTimeout(100);
ok(await p.getAttribute("#expPlain", "aria-pressed") === "true" && await p.isVisible("#expPlainHint"), "ロックなしの書き出しは「暗号化しない」を最初に選び、だれでも読めると書く");
await p.click("#expClose");
await p.setInputFiles("#stFile", {name: "kakeibo-x.json", mimeType: "application/json", buffer: Buffer.from(file)}); await p.waitForTimeout(300);
ok(await p.isVisible("#impPwBox"), "暗号化したファイルはパスワードを聞く");
await p.fill("#impPw", "wrong"); await p.click("#impPwGo"); await p.waitForTimeout(1200);
ok(/パスワードが違う/.test(await p.textContent("#impPwMsg")) && await p.isHidden("#impAsk"), "パスワードが違うと読み込まない");
await p.fill("#impPw", "pass-1"); await p.click("#impPwGo"); await p.waitForTimeout(1200);
ok(await p.isVisible("#impAsk") && /記録 3件/.test(await p.textContent("#impText")), "正しいパスワードなら、いつもの確認に進む");
await p.click("#impYes"); await p.waitForTimeout(300);
ok(await ev(() => state.tx.some(t => t.memo === "ひみつのランチ")), "9. 暗号化したファイルを読み込める");
await ctx.close();

// --- 10. サンプル ---
({ctx, p, ev} = await newPage());
await p.goto(BASE + "?sample"); await p.waitForTimeout(300);
await openLockSec(p);
ok(await p.isHidden("#lockScr") && /サンプルではロックは使えません/.test(await p.textContent("#lockBox")) && await p.locator("#lkOnBtn").count() === 0, "10. サンプルではロックの画面・設定が出ない");
ok(await ev(() => localStorage.getItem("kakeibo-v1") === null), "10. サンプルは自分のデータに触れない");
await ctx.close();

// --- 13. Face ID（仮の認証器） ---
({ctx, p, ev} = await newPage());
const cdp = await ctx.newCDPSession(p);
let bioReady = true;
try {
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {options: {protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true}});
} catch (e) { bioReady = false; console.log("仮の認証器が使えないので Face ID のテストを飛ばします：", e.message); }
if (bioReady) {
  // パスキーは IP アドレスでは作れないので localhost で開く
  await p.goto(BASE.replace("127.0.0.1", "localhost")); await ev(plainSeed); await p.reload(); await p.waitForTimeout(300);
  await openLockSec(p); await p.click("#lkOnBtn");
  await p.fill("#lkf1", "1357"); await p.fill("#lkf2", "1357"); await p.click('#lockBox button:has-text("次へ")');
  const rc = (await p.textContent("#lkRecCode")).trim(); await p.fill("#lkLast4", rc.slice(-4)); await p.click("#lkMemo"); await p.waitForTimeout(800);
  ok(await p.isVisible("#lkBioYes"), "13. 使える端末では Face ID を使うか聞く");
  await p.click("#lkBioYes"); await p.waitForTimeout(2500);
  ok(await ev(() => LK.on && !!LK.info.wraps.bio), "13. Face ID 付きでオンにできる：" + await p.textContent("#lockBox"));
  await p.reload(); await p.waitForTimeout(2500);
  ok(await ev(() => LK.on && !!LK.key) && await p.isHidden("#lockScr") && await summary(ev) === before, "13. 開くと Face ID で自動で開ける");
  await openLockSec(p);
  await p.click("#lkChg");
  await p.fill("#lkf_n1", "2468"); await p.fill("#lkf_n2", "2468");
  const originalWrap = await ev(() => JSON.stringify(JSON.parse(localStorage.getItem(KEY)).wraps.pin));
  await ev(() => {
    navigator.credentials.get = async () => { throw new DOMException("Cancelled", "NotAllowedError"); };
  });
  await p.click("#lkChgBio");
  await p.locator("#lockBox .lkAsk .msg").waitFor({state: "visible"});
  ok(await ev(() => JSON.stringify(JSON.parse(localStorage.getItem(KEY)).wraps.pin)) === originalWrap,
    "13. Face ID を取り消しても保存したパスコードは変わらない");
  await ev(() => { delete navigator.credentials.get; });
  await p.click("#lkChgBio");
  await p.locator("#lkChgBio").waitFor({state: "detached"});
  ok(await summary(ev) === before, "13. Face ID でパスコードを変えてもデータが変わらない");
  ok(await p.isVisible("#lkBioOff"), "13. 設定で Face ID をやめられる");
  await p.click("#lkBioOff"); await p.waitForTimeout(800);
  await p.reload(); await p.waitForTimeout(800);
  ok(await p.isVisible("#lockScr") && await p.isHidden("#lkBio"), "13. やめたあとはパスコードで開く");
  await unlock(p, "1357");
  ok(await p.isVisible("#lockScr"), "13. Face ID で変更すると古いパスコードでは開かない");
  await unlock(p, "2468");
  ok(await p.isHidden("#lockScr") && await summary(ev) === before, "13. 新しいパスコードで開き、データが残る");
}
await ctx.close();

// --- 12. 文字とボタンの大きさ ---
for (const w of [390, 1280]) {
  ({ctx, p, ev} = await newPage(w));
  await p.goto(BASE); await ev(plainSeed); await p.reload(); await p.waitForTimeout(300);
  await ev(async () => { await lkEnable("1234", newRecovery(), null); });
  await openLockSec(p);
  const setBad = await ev(() => [...$("lockBox").querySelectorAll("button,p,label")].filter(x => x.offsetParent && (parseFloat(getComputedStyle(x).fontSize) < 12 || (x.tagName === "BUTTON" && x.getBoundingClientRect().height < 40))).map(x => x.textContent.slice(0, 20)));
  ok(!setBad.length, `12. ${w}px 設定のロックの文字・ボタンの大きさ：` + setBad);
  await p.reload(); await p.waitForTimeout(300);
  const lkBad = await ev(() => [...$("lockScr").querySelectorAll("button,p,label,h2")].filter(x => x.offsetParent && (parseFloat(getComputedStyle(x).fontSize) < 12 || (x.tagName === "BUTTON" && x.getBoundingClientRect().height < 40))).map(x => x.textContent.slice(0, 20)));
  ok(!lkBad.length, `12. ${w}px ロック画面の文字・ボタンの大きさ：` + lkBad);
  await p.click("#lkForgot");
  const rcBad = await ev(() => [...$("lockScr").querySelectorAll("button,p,label")].filter(x => x.offsetParent && (parseFloat(getComputedStyle(x).fontSize) < 12 || (x.tagName === "BUTTON" && x.getBoundingClientRect().height < 40))).map(x => x.textContent.slice(0, 20)));
  ok(!rcBad.length, `12. ${w}px 復旧コードの画面の文字・ボタンの大きさ：` + rcBad);
  await ctx.close();
}

console.log("lock:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? JSON.stringify(errs) : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
