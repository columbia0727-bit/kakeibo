// 12/18 第3・第4段階（流れを直す）の確認：node tests/stage3.mjs 390
// タブの初期値・スワイプ（上でも）・お金の状況はいつも使えるお金から・記録する画面の1行・設定のグループ・消したあとの元に戻す・用語・振り返りの切り替え
const { chromium } = await import(process.env.PW || "playwright");
const W = Number(process.argv[2] || 390);
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const errs = [], bad = [];
const ok = (c, label) => { if (!c) bad.push(label); };
const p = await (await b.newContext({viewport: {width: W, height: 844}, hasTouch: true})).newPage();
p.on("pageerror", e => errs.push(e.message));
const ev = (f, a) => p.evaluate(f, a);
await p.goto(BASE + "?sample"); await p.waitForTimeout(400);

// タブは最初から画面の下（スマホの幅）
ok(await ev(() => S().tabPos !== "top"), "タブの位置の初期値は下");
if (W < 900) ok(await ev(() => document.documentElement.classList.contains("tabsBottom") && document.querySelector(".tabs").getBoundingClientRect().bottom >= innerHeight - 1), "スマホの幅ではタブが画面の下");

// 記録する画面の一番上に使えるお金を1行。押すと「お金の状況」の使えるお金へ
await p.click("#tAdd");
ok(await p.isVisible("#freeLine") && /次の収入まで使える ¥[0-9,]+（あと\d+日）/.test(await p.textContent("#freeLine")), "記録する画面の上に使えるお金：" + await p.textContent("#freeLine"));
await p.click("#tHome"); await p.click("#cLook"); await p.click("#tAdd"); await p.click("#freeLine"); await p.waitForTimeout(100);
ok(await p.isVisible("#pNow") && await p.isHidden("#pLook"), "1行を押すと使えるお金へ（振り返りを見ていても）");
await p.click("#cLook"); await p.click("#tAdd"); await p.click("#tHome");
ok(await p.isVisible("#pNow"), "「お金の状況」はいつも使えるお金から開く");

// スワイプは上でも下でも（スマホの幅）
if (W < 900) {
  const swipe = (x0, x1) => ev(([a, c]) => { const t = document.querySelector("main") || document.body;
    const mk = x => [new Touch({identifier: 1, target: t, clientX: x, clientY: 400})];
    t.dispatchEvent(new TouchEvent("touchstart", {touches: mk(a), changedTouches: mk(a), bubbles: true}));
    t.dispatchEvent(new TouchEvent("touchend", {touches: [], changedTouches: mk(c), bubbles: true})); }, [x0, x1]);
  await ev(() => openSettings()); await p.click("#tpTop"); await ev(() => closeSettings(true));
  ok(await ev(() => !document.documentElement.classList.contains("tabsBottom")), "上を選ぶとタブは上");
  await p.click("#tAdd"); await swipe(300, 100); await p.waitForTimeout(150);
  ok((await p.getAttribute("#tFixed", "aria-selected")) === "true", "タブが上でも左へスワイプで次のタブ");
  await ev(() => openSettings()); await p.click("#tpBottom"); await ev(() => closeSettings(true));
}

// 設定のグループ分け：タブの位置は「見た目」の中。ホーム画面に追加は押したら開く
await p.click("#openSet"); await p.waitForTimeout(200);
ok(JSON.stringify(await ev(() => [...document.querySelectorAll("#setBg h3.setGrp")].map(h => h.textContent))) === JSON.stringify(["お金の置き場所", "毎月のこと", "データと安全", "見た目"]), "設定は4つのグループ");
ok(await ev(() => { const g = [...document.querySelectorAll("#setBg h3.setGrp")].pop(); let n = g.nextElementSibling, found = false; while (n && !n.matches("h3.setGrp, details")) { if (n.querySelector("#tpBottom")) found = true; n = n.nextElementSibling; } return found; }), "タブの位置は「見た目」の中");
ok(await ev(() => !$("secAppBox").open), "ホーム画面に追加の説明は最初は閉じている");
await p.click("#setClose");

// 履歴・予定：毎月先に分けておく貯金は設定へのリンクだけ
await p.click("#tFixed"); await p.click('#fxNav [data-go="incSec"]');
ok(await p.isHidden("#sSave") || !(await ev(() => $("vFixed").contains($("sSave")))), "履歴・予定に貯金の入力欄を置かない");
await p.click("#saveLink"); await p.waitForTimeout(150);
ok(await p.isVisible("#pgInc") && await p.isVisible("#sSave"), "リンクで収入のページを開くと貯金を入れられる");
await p.click("#pgInc .setBack");

// 記録を消したあと「元に戻す」
const n0 = await ev(() => state.tx.length);
await ev(() => openEdit(state.tx[0])); await p.click("#eDel"); await p.click("#eDelYes"); await p.waitForTimeout(100);
ok(await ev(() => state.tx.length) === n0 - 1 && /消しました/.test(await p.textContent("#toast")), "消したことを知らせる");
await p.click("#toast button.undo"); await p.waitForTimeout(100);
ok(await ev(() => state.tx.length) === n0, "「元に戻す」で消した記録が戻る");

// 用語をやさしく：画面に「推定」「先取り」を出さない
const words = await ev(() => { const t = document.body.innerText + [...document.querySelectorAll(".sheetBg")].map(x => x.textContent).join(""); return ["推定", "先取り"].filter(w => t.includes(w)); });
ok(!words.length, "やさしい言葉に変えた：" + words);

// 振り返り：今月は［今日まで］［月末の見込み］。最初は今日まで
await p.click("#tHome"); await p.click("#cLook"); await p.waitForTimeout(100);
ok(await p.isVisible("#lMode") && (await p.getAttribute("#lToday", "aria-pressed")) === "true", "振り返りは最初「今日まで」");
const pend = await ev(() => sum(activeFixed(monthKey(todayIso())).filter(f => (fixedDate(f, monthKey(todayIso())) || "") > todayIso()), f => f.amt));
const e1 = await ev(() => digits($("lExp").textContent));
await p.click("#lEnd"); await p.waitForTimeout(100);
const e2 = await ev(() => digits($("lExp").textContent));
ok(Number(e2) - Number(e1) === pend, `「月末の見込み」はまだ引き落とされていない固定費を足す（${e1}→${e2}、差 ${pend}）`);
ok(await ev(() => document.querySelectorAll("#lMode button[aria-pressed=true]").length) === 1, "切り替えの色は1つだけ");
await p.click("#lToday");

// 使えるお金の画面は短く：今月のタイル・使い道は出さない。引き落とし→口座→予算の注意の順
await p.click("#cNow");
ok(await ev(() => !document.querySelector("#pNow #cats") && !document.querySelector("#pNow .tiles")), "使えるお金の画面に今月のタイル・使い道を置かない");
ok(await ev(() => { const ids = ["schH", "accSec", "budSec"].map(i => $(i)); return ids[0].compareDocumentPosition(ids[1]) & 4 && ids[1].compareDocumentPosition(ids[2]) & 4; }), "引き落とし→口座ごとのお金→予算の注意の順");

console.log(`stage3 ${W}px:`, bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
process.exit(bad.length || errs.length ? 1 : 0);
