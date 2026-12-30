#!/usr/bin/env bash
# Records the simulator while run-ui.sh installs and drives the apps.
# Usage: record.sh [simulator-udid]    Output directory: MW3_OUT
set -euo pipefail
source "$(dirname "$0")/common.sh"
preflight
OUT="${MW3_OUT:-$UI_BUILD/recordings}/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT"
VIDEO="$OUT/demo.mov"

xcrun simctl io "$UDID" recordVideo --codec=h264 "$VIDEO" 2>"$OUT/recorder.log" &
REC=$!
stop_recording() {
  if [ -n "$REC" ]; then
    kill -INT "$REC" 2>/dev/null || true
    wait "$REC" 2>/dev/null || true
    REC=
  fi
}
trap stop_recording EXIT
for _ in $(seq 1 50); do
  grep -q "Recording started" "$OUT/recorder.log" && break
  kill -0 "$REC" 2>/dev/null || die "recorder exited: $(cat "$OUT/recorder.log")"
  sleep 0.2
done
grep -q "Recording started" "$OUT/recorder.log" || die "recorder did not start"
START=$(date +%s)

STATUS=0
bash "$HERE/run-ui.sh" "$UDID" 2>&1 | tee "$OUT/ui.log" || STATUS=$?
stop_recording

echo "Raw video: $VIDEO"
echo "Steps (approximate seconds from the start of the video):"
awk -v s="$START" '/MW3_STEP/ { for (i=1;i<=NF;i++) if ($i=="MW3_STEP") printf "%7.1f  %s\n", $(i+1)-s, $(i+3) }' "$OUT/ui.log" | tee "$OUT/steps.txt"
[ "$STATUS" -eq 0 ] || die "UI test failed; this recording is not a completed demo"
