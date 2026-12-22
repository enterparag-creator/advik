#!/usr/bin/env bash
set -euo pipefail

# Reproducible CLI build script for Advik.apk v2.0.0 (no Gradle required)
# Includes optional built-in arm64-v8a llama.cpp JNI build if NDK + LLAMA_CPP_DIR are present.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SDK="${ANDROID_HOME:-/opt/android-sdk}"
BT="${ANDROID_BUILD_TOOLS:-$SDK/build-tools/35.0.0}"
PLATFORM="${ANDROID_PLATFORM:-$SDK/platforms/android-35/android.jar}"

KEYSTORE="${ADVIK_KEYSTORE:-$SCRIPT_DIR/build/advik-local.jks}"
KEY_ALIAS="${ADVIK_KEY_ALIAS:-advik}"
KEY_PASS="${ADVIK_KEY_PASS:-advik-local-pass}"

rm -rf "$SCRIPT_DIR/assets" "$SCRIPT_DIR/build/gen" "$SCRIPT_DIR/build/classes" "$SCRIPT_DIR/build/dex"
mkdir -p "$SCRIPT_DIR/assets" "$SCRIPT_DIR/build/gen" "$SCRIPT_DIR/build/classes" "$SCRIPT_DIR/build/dex"

# Optional native llama.cpp compile if LLAMA_CPP_DIR and ANDROID_NDK are set
if [ -n "${LLAMA_CPP_DIR:-}" ] && [ -n "${ANDROID_NDK:-}" ]; then
  NATIVE_BUILD="$SCRIPT_DIR/build/native-arm64"
  cmake -S "$SCRIPT_DIR/jni" -B "$NATIVE_BUILD" -G Ninja \
    -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK/build/cmake/android.toolchain.cmake" \
    -DANDROID_ABI=arm64-v8a \
    -DANDROID_PLATFORM=android-24 \
    -DANDROID_STL=c++_static \
    -DCMAKE_BUILD_TYPE=Release \
    -DLLAMA_CPP_DIR="$LLAMA_CPP_DIR"
  cmake --build "$NATIVE_BUILD" --target advik_llama -j"$(nproc)"
  mkdir -p "$SCRIPT_DIR/lib/arm64-v8a"
  cp "$NATIVE_BUILD/libadvik_llama.so" "$SCRIPT_DIR/lib/arm64-v8a/libadvik_llama.so"
  "$ANDROID_NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-strip" --strip-unneeded "$SCRIPT_DIR/lib/arm64-v8a/libadvik_llama.so"
fi

# Sync web assets from repo root
cp "$ROOT_DIR/index.html" \
   "$ROOT_DIR/styles.css" \
   "$ROOT_DIR/app.js" \
   "$ROOT_DIR/icon.svg" \
   "$ROOT_DIR/manifest.json" \
   "$SCRIPT_DIR/assets/"

"$BT/aapt2" compile --dir "$SCRIPT_DIR/res" -o "$SCRIPT_DIR/build/res.zip"
"$BT/aapt2" link \
  -o "$SCRIPT_DIR/build/advik-unaligned.apk" \
  -I "$PLATFORM" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$SCRIPT_DIR/build/gen" \
  -A "$SCRIPT_DIR/assets" \
  --auto-add-overlay \
  "$SCRIPT_DIR/build/res.zip"

javac --release 8 \
  -classpath "$PLATFORM" \
  -d "$SCRIPT_DIR/build/classes" \
  $(find "$SCRIPT_DIR/build/gen" "$SCRIPT_DIR/src" -name '*.java')

"$BT/d8" --release --min-api 24 --lib "$PLATFORM" \
  --output "$SCRIPT_DIR/build/dex" \
  $(find "$SCRIPT_DIR/build/classes" -name '*.class')

python3 - "$SCRIPT_DIR" <<'EOF'
import sys, zipfile
from pathlib import Path
sd = Path(sys.argv[1])
with zipfile.ZipFile(sd / 'build' / 'advik-unaligned.apk', 'a', zipfile.ZIP_DEFLATED) as zf:
    zf.write(sd / 'build' / 'dex' / 'classes.dex', 'classes.dex')
    so = sd / 'lib' / 'arm64-v8a' / 'libadvik_llama.so'
    if so.exists():
        zf.write(so, 'lib/arm64-v8a/libadvik_llama.so')
EOF

"$BT/zipalign" -P 16 -f 4 "$SCRIPT_DIR/build/advik-unaligned.apk" "$SCRIPT_DIR/build/advik-aligned.apk"

if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -noprompt \
    -keystore "$KEYSTORE" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$KEY_PASS" -keypass "$KEY_PASS" \
    -dname "CN=Advik Personal Agent, OU=Personal, O=Advik, C=IN"
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --out "$SCRIPT_DIR/build/Advik.apk" \
  "$SCRIPT_DIR/build/advik-aligned.apk"

"$BT/apksigner" verify --verbose "$SCRIPT_DIR/build/Advik.apk"
echo "Built: $SCRIPT_DIR/build/Advik.apk"
