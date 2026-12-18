#!/bin/sh
# 公開する前に必ず実行する：sh tests/run.sh
# （Claude のコンテナでは PW と CHROME を指定済みのものを使う）
cd "$(dirname "$0")/.."
python3 -m http.server 8765 --bind 127.0.0.1 >/dev/null 2>&1 &
SV=$!; sleep 1
node tests/flows.mjs && node tests/tabs.mjs 390 && node tests/tabs.mjs 1280 && node tests/buy.mjs 390 && node tests/buy.mjs 1280 && node tests/pressed.mjs && node tests/safari.mjs && node tests/lock.mjs && node tests/move.mjs 390 && node tests/move.mjs 1280 && node tests/resume.mjs && node tests/yearly.mjs && node tests/budget.mjs 390 && node tests/budget.mjs 1280 && node tests/feedback.mjs && node tests/gate.mjs && node tests/temps.mjs 390 && node tests/temps.mjs 1280 && node tests/review1218.mjs 390 && node tests/review1218.mjs 1280 && node tests/stage3.mjs 390 && node tests/stage3.mjs 1280 && node tests/review1218b.mjs 390 && node tests/review1218b.mjs 1280 && node tests/review1218c.mjs 390 && node tests/review1218c.mjs 1280; R=$?
kill $SV
[ $R -eq 0 ] && echo "=== すべてのテストに合格 ===" || echo "=== 不合格があります。公開しないでください ==="
exit $R
