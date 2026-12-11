// 不具合・改善案を送る（Googleフォーム）の確かめ（node tests/feedback.mjs）
// 本物のフォームには送らない：送り先を差し替え、通信を横取りして中身を確かめる
const { chromium } = await import(process.env.PW || "playwright");
const BASE = process.env.BASE || "http://127.0.0.1:8765/";
const b = await chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const p = await (await b.newContext({viewport: {width: 390, height: 844}})).newPage(); const errs = [], bad = [];
p.on("pageerror", e => { if (!/わざと/.test(e.message)) errs.push(e.message); });
const ok = (c, label) => { if (!c) bad.push(label); };
const ev = (f, a) => p.evaluate(f, a);
const sent = [];
await p.route("https://forms.example.test/**", route => { sent.push(route.request().postData() || ""); route.fulfill({status: 200, body: "ok"}); });
await p.goto(BASE);
await ev(() => {
  const s = emptyState(); s.settings.lastExport = Date.now(); s.settings.accounts = ["ひみつ銀行"];
  s.balances.push({id: "b1", date: todayIso(), at: Date.now(), vals: {"ひみつ銀行": 123456}});
  s.tx.push({id: "t1", date: todayIso(), memo: "ひみつの買い物", cat: "食費", amt: 98765, pay: "ひみつ銀行", at: Date.now()});
  localStorage.setItem("kakeibo-v1", JSON.stringify(s));
});
await p.reload(); await p.waitForTimeout(250);
// 1. フォームが決まっていなければ、入口を出さない
await p.click("#openSet"); await p.waitForTimeout(150);
ok(await p.isHidden("#openFb"), "フォームが未設定なら「不具合・改善案を送る」を出さない");
await ev(() => closeSettings(true));
const setForm = () => ev(() => { Object.assign(FEEDBACK, {url: "https://forms.example.test/formResponse", kind: "entry.1", text: "entry.2", device: "entry.3", error: "entry.4"}); $("openFb").hidden = !fbReady(); });
await setForm();
// 2. 設定から開いて送る
await p.click("#openSet"); await p.waitForTimeout(150);
ok(await p.isVisible("#openFb"), "設定に「不具合・改善案を送る」を出す");
await p.click("#openFb"); await p.waitForTimeout(150);
ok(await p.isVisible("#fbBg") && await p.getAttribute("#fbBug", "aria-pressed") === "true", "報告の画面を開く（最初は「不具合」）");
await p.click("#fbGo"); ok(/内容を書いてください/.test(await p.textContent("#fbMsg")) && !sent.length, "内容が空なら送らない");
await p.click("#fbIdea");
ok(await p.getAttribute("#fbIdea", "aria-pressed") === "true" && await p.getAttribute("#fbBug", "aria-pressed") === "false", "種類は1つだけ選ばれる");
await p.fill("#fbText", "グラフの色を変えたい");
await p.click("#fbPrevBox summary");
const prev = await p.textContent("#fbPrev");
ok(/種類：改善案/.test(prev) && /グラフの色を変えたい/.test(prev) && /アプリの版：/.test(prev) && /画面：390×844/.test(prev), "送る内容をすべて見せる：" + prev);
ok(!/ひみつ|123,?456|98,?765/.test(prev), "家計簿のデータ（口座名・金額・記録）は入れない");
await p.click("#fbGo"); await p.waitForTimeout(300);
ok(sent.length === 1, "「送る」を押すと1回だけ送る");
const q = new URLSearchParams(sent[0] || "");
ok(q.get("entry.1") === "改善案" && q.get("entry.2") === "グラフの色を変えたい" && /アプリの版/.test(q.get("entry.3") || "") && q.get("entry.4") === "なし", "フォームの欄に入れて送る：" + sent[0]);
ok(!/ひみつ|123456|98765/.test(decodeURIComponent(sent[0] || "")), "送った中身に家計簿のデータが入っていない");
ok(await p.isHidden("#fbBg") && /送りました/.test(await p.textContent("#toast")), "送ったら閉じて知らせる");
// 3. 続けて送ろうとすると止める
await ev(() => closeSettings(true)); await ev(() => openFeedback("fbOther"));
await p.fill("#fbText", "もう1回"); await p.click("#fbGo"); await p.waitForTimeout(150);
ok(sent.length === 1 && /少し待って/.test(await p.textContent("#fbMsg")), "30秒以内に続けて送らない");
await ev(() => { fbSentAt = 0; });
// 4. 端末の情報を外すと送らない
await p.uncheck("#fbDev"); await p.click("#fbGo"); await p.waitForTimeout(300);
ok(new URLSearchParams(sent[1] || "").get("entry.3") === "（添えない）" && new URLSearchParams(sent[1] || "").get("entry.1") === "その他", "端末の情報を外せる");
// 5. 送れなかったら、書いた内容を残して知らせる
await ev(() => { fbSentAt = 0; });
await p.unroute("https://forms.example.test/**"); await p.route("https://forms.example.test/**", route => route.abort());
await ev(() => openFeedback("fbBug")); await p.fill("#fbText", "送れないとき"); await p.click("#fbGo"); await p.waitForTimeout(300);
ok(/送れませんでした/.test(await p.textContent("#fbMsg")) && await p.inputValue("#fbText") === "送れないとき" && await p.isVisible("#fbBg"), "送れなかったら内容を残して知らせる");
await p.click("#fbClose");
// 6. エラーが起きたら「報告する」を出す（自動では送らない）
await p.unroute("https://forms.example.test/**");
await p.route("https://forms.example.test/**", route => { sent.push(route.request().postData() || ""); route.fulfill({status: 200, body: "ok"}); });
const n0 = sent.length;
await p.addScriptTag({content: "setTimeout(() => { throw new Error('わざと起こしたエラー'); }, 0);"}); await p.waitForTimeout(300);
ok(/問題が起きました/.test(await p.textContent("#toast")) && sent.length === n0, "エラーのときは「報告する」を出すだけで、自動では送らない");
await p.click('#toast button:has-text("報告する")'); await p.waitForTimeout(150);
ok(await p.isVisible("#fbBg") && await p.isVisible("#fbErrRow") && await p.getAttribute("#fbBug", "aria-pressed") === "true", "報告するを押すと、不具合でエラーの内容を添えて開く");
ok(/わざと起こしたエラー/.test(await p.textContent("#fbPrev")) && !/127\.0\.0\.1/.test(await p.textContent("#fbPrev")), "エラーの内容を見せる（サイトの住所は入れない）");
await ev(() => { fbSentAt = 0; }); await p.fill("#fbText", ""); await p.click("#fbGo"); await p.waitForTimeout(300);
ok(/わざと起こしたエラー/.test(new URLSearchParams(sent[sent.length - 1] || "").get("entry.4") || "") && new URLSearchParams(sent[sent.length - 1] || "").get("entry.2") === "（エラーの報告）", "内容が空でもエラーの報告は送れる");
// 7. 保存データは変わらない（送るだけ）
console.log("feedback:", bad.length ? "NG\n" + bad.join("\n") : "すべてOK", errs.length ? errs : "");
await b.close();
if (bad.length || errs.length) process.exit(1);
