#!/usr/bin/env bash
# What GitHub runs on each change (.github/workflows/android.yml): unit tests, a build, then the app on an emulated phone.
set -euo pipefail
cd "$(dirname "$0")"
./gradlew --no-daemon testDebugUnitTest assembleDebug assembleDebugAndroidTest

sudo chmod 666 /dev/kvm
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
IMAGE='system-images;android-34;google_apis;x86_64'
(yes || true) | sdkmanager --install "$IMAGE" emulator platform-tools > /dev/null
echo no | avdmanager create avd -n phone -k "$IMAGE" -d pixel_6
emulator -avd phone -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect > /tmp/emulator.log 2>&1 &
timeout 400 adb wait-for-device shell 'while [ "$(getprop sys.boot_completed)" != 1 ]; do sleep 2; done'
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w com.rosatapanchanan.tandem.test/androidx.test.runner.AndroidJUnitRunner | tee /tmp/result.txt

mkdir -p out
adb pull /sdcard/Android/data/com.rosatapanchanan.tandem/files/. out || true
adb shell am start -W -n com.rosatapanchanan.tandem/.MainActivity
sleep 3
adb exec-out screencap -p > out/app.png
cp app/build/outputs/apk/debug/app-debug.apk out/tandem-widget-test.apk
grep -q '^OK (' /tmp/result.txt
