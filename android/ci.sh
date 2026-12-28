#!/usr/bin/env bash
# What GitHub runs on each change (.github/workflows/android.yml): unit tests, a build, then the app on an emulated phone.
set -euo pipefail
cd "$(dirname "$0")"
./gradlew --no-daemon testDebugUnitTest assembleDebug assembleDebugAndroidTest
mkdir -p out
cp app/build/outputs/apk/debug/app-debug.apk out/tandem-widget-test.apk

sudo chmod 666 /dev/kvm
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
# The tools disagree about where virtual phones are kept unless told.
export ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$ANDROID_AVD_HOME"
IMAGE='system-images;android-34;google_apis;x86_64'
(yes || true) | sdkmanager --install "$IMAGE" emulator platform-tools > /dev/null
echo no | avdmanager create avd -n phone -k "$IMAGE" -d pixel_6
emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > /tmp/emulator.log 2>&1 &
timeout 400 adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done' || { tail -40 /tmp/emulator.log; exit 1; }
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w com.rosatapanchanan.tandem.test/androidx.test.runner.AndroidJUnitRunner | tee /tmp/result.txt
grep -q '^OK (' /tmp/result.txt || adb logcat -d -t 300 '*:E' | tail -80

adb pull /sdcard/Android/data/com.rosatapanchanan.tandem/files/. out || true
adb shell am start -W -n com.rosatapanchanan.tandem/.MainActivity
sleep 3
adb exec-out screencap -p > out/app.png
# Also in the log, for tools that can read it but not download files.
for f in out/*.png; do echo "PICTURE $(basename "$f") $(base64 -w0 "$f")"; done
grep -q '^OK (' /tmp/result.txt
