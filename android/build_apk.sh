#!/usr/bin/env bash
set -euo pipefail

# Reproducible CLI build script for Advik.apk (no Gradle or internet required)
# Requires: ANDROID_HOME (with build-tools 35.0.0 & platforms/android-35), JDK (javac, keytool), python3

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
EOF

"$BT/zipalign" -p -f 4 "$SCRIPT_DIR/build/advik-unaligned.apk" "$SCRIPT_DIR/build/advik-aligned.apk"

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
