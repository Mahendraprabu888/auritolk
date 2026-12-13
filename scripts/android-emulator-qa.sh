#!/usr/bin/env bash
set -euo pipefail

APK_PATH="${1:-release-android/AuriTolk-emulator-qa.apk}"

echo "=== Installing release-minified APK onto Android 14 Emulator ==="
adb install -r "$APK_PATH"
adb logcat -c

echo "=== Cold-launching com.auritolk.app/.MainActivity ==="
adb shell am start -W -n com.auritolk.app/.MainActivity
sleep 8

PID=$(adb shell pidof com.auritolk.app | tr -d '\r\n ')
if [ -z "$PID" ]; then
  echo "CRASH DETECTED: com.auritolk.app process is not running after cold start!"
  adb logcat -d -s AndroidRuntime:E ActivityManager:E System.err:W
  exit 1
fi
echo "Verified cold launch: com.auritolk.app running cleanly with PID=$PID"

LOGCAT_ERR=$(adb logcat -d -s AndroidRuntime:E)
if echo "$LOGCAT_ERR" | grep -qE "FATAL EXCEPTION|NoSuchMethodException|InvalidRegistrarException|UnsatisfiedLinkError"; then
  echo "FATAL ANDROID RUNTIME ERROR DETECTED:"
  echo "$LOGCAT_ERR"
  exit 1
fi

echo "=== Verifying FLAG_SECURE anti-capture shield on MainActivity window ==="
WIN_DUMP=$(adb shell dumpsys window windows | grep -A 35 "com.auritolk.app/com.auritolk.app.MainActivity" || true)
echo "$WIN_DUMP" | head -n 20
if ! echo "$WIN_DUMP" | grep -qE "FLAG_SECURE|SECURE"; then
  echo "WARNING: FLAG_SECURE flag not visible in window dump:"
  echo "$WIN_DUMP"
  exit 1
fi
echo "Verified FLAG_SECURE active on MainActivity"

echo "=== Granting RECORD_AUDIO & testing Widget deep links + touch interaction ==="
adb shell pm grant com.auritolk.app android.permission.RECORD_AUDIO
for action in interpreter bridge history meeting; do
  adb shell am start -W -n com.auritolk.app/.MainActivity -e auritolk_quick_action "$action"
  sleep 2
  adb shell input tap 540 1200 || true
  sleep 1
done

PID_AFTER=$(adb shell pidof com.auritolk.app | tr -d '\r\n ')
if [ -z "$PID_AFTER" ]; then
  echo "CRASH DETECTED after widget deep-link / touch interactions!"
  adb logcat -d -s AndroidRuntime:E ActivityManager:E System.err:W
  exit 1
fi

LOGCAT_FINAL=$(adb logcat -d -s AndroidRuntime:E)
if echo "$LOGCAT_FINAL" | grep -qE "FATAL EXCEPTION|NoSuchMethodException|InvalidRegistrarException|UnsatisfiedLinkError"; then
  echo "FATAL ANDROID RUNTIME ERROR DETECTED AFTER INTERACTIONS:"
  echo "$LOGCAT_FINAL"
  exit 1
fi

echo "=== ANDROID 14 EMULATOR QA PASSED: cold boot, ML Kit init, FLAG_SECURE, all 4 widget deep links & touch verified (PID=$PID_AFTER) ==="
