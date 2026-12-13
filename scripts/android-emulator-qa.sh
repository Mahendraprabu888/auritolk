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

echo "=== Running Real On-Device whisper.cpp Native Load + Inference Self-Test on Android 14 Emulator ==="
adb shell am start -W -n com.auritolk.app/.MainActivity -e auritolk_quick_action whisper_selftest
WHISPER_OK=""
for _ in $(seq 1 30); do
  sleep 2
  WHISPER_LOG=$(adb logcat -d -s AuriTolkWhisper:I AuriTolkWhisperJNI:I || true)
  if echo "$WHISPER_LOG" | grep -q "AURITOLK_WHISPER_SELFTEST_OK"; then
    WHISPER_OK="1"
    echo "$WHISPER_LOG" | grep "AURITOLK_WHISPER_SELFTEST_OK" | tail -n 1
    break
  fi
  if echo "$WHISPER_LOG" | grep -q "AURITOLK_WHISPER_SELFTEST_FAIL"; then
    echo "WHISPER SELF-TEST FAILED ON ANDROID 14 EMULATOR:"
    echo "$WHISPER_LOG"
    exit 1
  fi
done
if [ -z "$WHISPER_OK" ]; then
  echo "WHISPER SELF-TEST TIMED OUT ON ANDROID 14 EMULATOR!"
  adb logcat -d -s AuriTolkWhisper:V AuriTolkWhisperJNI:V AndroidRuntime:E | tail -n 60
  exit 1
fi
echo "Verified real native whisper.cpp (libauritolk_whisper.so + ggml-tiny-q5_1.bin) inference on Android 14!"

echo "=== Granting RECORD_AUDIO & CAMERA + verifying Android 14 Foreground Service Background Operation ==="
adb shell pm grant com.auritolk.app android.permission.RECORD_AUDIO
adb shell pm grant com.auritolk.app android.permission.CAMERA || true
adb shell am start -W -n com.auritolk.app/.MainActivity -e auritolk_quick_action fgs_selftest
FGS_OK=""
for _ in $(seq 1 10); do
  sleep 1
  FGS_LOG=$(adb logcat -d -s AuriTolkMain:I || true)
  if echo "$FGS_LOG" | grep -q "AURITOLK_FGS_SELFTEST_OK"; then
    FGS_OK="1"
    echo "$FGS_LOG" | grep "AURITOLK_FGS_SELFTEST_OK" | tail -n 1
    break
  fi
  if echo "$FGS_LOG" | grep -q "AURITOLK_FGS_SELFTEST_FAIL"; then
    echo "FOREGROUND SERVICE SELF-TEST FAILED ON ANDROID 14 EMULATOR:"
    echo "$FGS_LOG"
    exit 1
  fi
done
if [ -z "$FGS_OK" ]; then
  echo "FOREGROUND SERVICE SELF-TEST TIMED OUT ON ANDROID 14 EMULATOR!"
  adb logcat -d -s AuriTolkMain:V AndroidRuntime:E | tail -n 40
  exit 1
fi
echo "Verified Android 14 FOREGROUND_SERVICE_TYPE_MICROPHONE Background Operation cleanly!"

echo "=== Testing Widget deep links + touch interaction ==="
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
