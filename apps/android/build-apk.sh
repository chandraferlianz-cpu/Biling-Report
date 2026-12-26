#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ANDROID_SDK="${ANDROID_SDK_ROOT:-/opt/android-sdk}"
BUILD_TOOLS="${ANDROID_SDK}/build-tools/35.0.0"
ANDROID_JAR="${ANDROID_SDK}/platforms/android-35/android.jar"

BUILD_DIR="${SCRIPT_DIR}/build"
GEN_DIR="${BUILD_DIR}/gen"
OBJ_DIR="${BUILD_DIR}/obj"
DEX_DIR="${BUILD_DIR}/dex"
RES_DIR="${BUILD_DIR}/res_compiled"
OUT_APK="${BUILD_DIR}/Biling-ISP-Glink.apk"
WEB_DOWNLOAD_APK="${ROOT_DIR}/apps/web/public/downloads/Biling-ISP-Glink.apk"
KEYSTORE="${KEYSTORE_PATH:-${HOME}/.biling-isp-release.jks}"
KEY_PASS="${KEYSTORE_PASS:-BilingIspGlink2027!}"

rm -rf "${BUILD_DIR}"
mkdir -p "${GEN_DIR}" "${OBJ_DIR}" "${DEX_DIR}" "${RES_DIR}" "$(dirname "${WEB_DOWNLOAD_APK}")"

echo "1/6 Compiling Android resources (aapt2)..."
"${BUILD_TOOLS}/aapt2" compile --dir "${SCRIPT_DIR}/res" -o "${RES_DIR}/resources.zip"

echo "2/6 Linking resources & generating R.java..."
"${BUILD_TOOLS}/aapt2" link \
  -o "${BUILD_DIR}/unsigned.apk" \
  -I "${ANDROID_JAR}" \
  --manifest "${SCRIPT_DIR}/AndroidManifest.xml" \
  --java "${GEN_DIR}" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code 1 \
  --version-name "1.0.0" \
  "${RES_DIR}/resources.zip"

echo "3/6 Compiling Java source..."
find "${SCRIPT_DIR}/src" "${GEN_DIR}" -name "*.java" > "${BUILD_DIR}/sources.txt"
javac --release 11 \
  -classpath "${ANDROID_JAR}" \
  -d "${OBJ_DIR}" \
  @"${BUILD_DIR}/sources.txt"

echo "4/6 Converting bytecode to DEX (d8)..."
mapfile -t CLASS_FILES < <(find "${OBJ_DIR}" -name "*.class")
"${BUILD_TOOLS}/d8" \
  --release \
  --min-api 24 \
  --lib "${ANDROID_JAR}" \
  --output "${DEX_DIR}" \
  "${CLASS_FILES[@]}"

echo "5/6 Packaging classes.dex & aligning APK..."
(cd "${DEX_DIR}" && zip -q -u "${BUILD_DIR}/unsigned.apk" classes.dex)
"${BUILD_TOOLS}/zipalign" -f -p 4 "${BUILD_DIR}/unsigned.apk" "${BUILD_DIR}/aligned.apk"

if [ ! -f "${KEYSTORE}" ]; then
  echo "    Generating signing keystore at ${KEYSTORE}..."
  keytool -genkeypair -v \
    -keystore "${KEYSTORE}" \
    -storetype PKCS12 \
    -alias biling-isp \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "${KEY_PASS}" \
    -keypass "${KEY_PASS}" \
    -dname "CN=Biling ISP Glink, OU=IT, O=PT Digital Media Telematika, L=Lamongan, ST=Jawa Timur, C=ID" >/dev/null 2>&1
fi

echo "6/6 Signing APK (v1 + v2 + v3) & verifying..."
"${BUILD_TOOLS}/apksigner" sign \
  --ks "${KEYSTORE}" \
  --ks-key-alias biling-isp \
  --ks-pass "pass:${KEY_PASS}" \
  --key-pass "pass:${KEY_PASS}" \
  --out "${OUT_APK}" \
  "${BUILD_DIR}/aligned.apk"

"${BUILD_TOOLS}/apksigner" verify --verbose "${OUT_APK}"
cp "${OUT_APK}" "${WEB_DOWNLOAD_APK}"

ls -lh "${OUT_APK}" "${WEB_DOWNLOAD_APK}"
echo "✅ APK berhasil dibangun: ${WEB_DOWNLOAD_APK}"
