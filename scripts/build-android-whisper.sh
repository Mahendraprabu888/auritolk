#!/usr/bin/env bash
set -euo pipefail

# Builds embedded on-device whisper.cpp (v1.9.6) JNI shared libraries (libauritolk_whisper.so)
# for arm64-v8a, armeabi-v7a, and x86_64 into Tauri's generated Android jniLibs/ folder,
# and bundles the SHA-256 verified 99-language Auto-Detect Whisper Tiny Q5_1 model (~30.7 MiB)
# into assets/models/ggml-tiny-q5_1.bin so AuriTolk works 100% offline with zero OEM SpeechRecognizer dependency.

WHISPER_TAG="v1.9.6"
MODEL_FILENAME="ggml-tiny-q5_1.bin"
MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_FILENAME}"
MODEL_SHA256="818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
JNI_TEMPLATE_DIR="${PROJECT_ROOT}/src-tauri/android-templates/jni"
ANDROID_MAIN_DIR="${PROJECT_ROOT}/src-tauri/gen/android/app/src/main"
JNILIBS_DIR="${ANDROID_MAIN_DIR}/jniLibs"
ASSETS_MODELS_DIR="${ANDROID_MAIN_DIR}/assets/models"
CACHE_DIR="${PROJECT_ROOT}/.whisper-android-cache"
WHISPER_SRC_DIR="${CACHE_DIR}/whisper.cpp-${WHISPER_TAG}"

if [ -z "${NDK_HOME:-}" ] || [ ! -d "${NDK_HOME}" ]; then
  echo "ERROR: NDK_HOME must be set to a valid Android NDK directory." >&2
  exit 1
fi

TOOLCHAIN_FILE="${NDK_HOME}/build/cmake/android.toolchain.cmake"
if [ ! -f "${TOOLCHAIN_FILE}" ]; then
  echo "ERROR: Android CMake toolchain not found at ${TOOLCHAIN_FILE}" >&2
  exit 1
fi

if [ ! -d "${ANDROID_MAIN_DIR}" ]; then
  echo "ERROR: Generated Android project not found at ${ANDROID_MAIN_DIR}. Run 'npx tauri android init' first." >&2
  exit 1
fi

mkdir -p "${CACHE_DIR}" "${JNILIBS_DIR}" "${ASSETS_MODELS_DIR}"

echo "=== 1. Fetching pinned whisper.cpp (${WHISPER_TAG}) ==="
if [ ! -d "${WHISPER_SRC_DIR}/.git" ]; then
  rm -rf "${WHISPER_SRC_DIR}"
  git clone --depth 1 --branch "${WHISPER_TAG}" https://github.com/ggml-org/whisper.cpp.git "${WHISPER_SRC_DIR}"
fi

echo "=== 2. Downloading & SHA-256 verifying ${MODEL_FILENAME} (99-language Auto-Detect) ==="
MODEL_CACHE_PATH="${CACHE_DIR}/${MODEL_FILENAME}"
if [ ! -f "${MODEL_CACHE_PATH}" ] || [ "$(sha256sum "${MODEL_CACHE_PATH}" | awk '{print $1}')" != "${MODEL_SHA256}" ]; then
  curl -fsSL --retry 3 --retry-delay 3 -o "${MODEL_CACHE_PATH}.tmp" "${MODEL_URL}"
  ACTUAL_SHA="$(sha256sum "${MODEL_CACHE_PATH}.tmp" | awk '{print $1}')"
  if [ "${ACTUAL_SHA}" != "${MODEL_SHA256}" ]; then
    echo "ERROR: SHA-256 mismatch for ${MODEL_FILENAME}! Expected ${MODEL_SHA256}, got ${ACTUAL_SHA}" >&2
    rm -f "${MODEL_CACHE_PATH}.tmp"
    exit 1
  fi
  mv "${MODEL_CACHE_PATH}.tmp" "${MODEL_CACHE_PATH}"
fi
cp "${MODEL_CACHE_PATH}" "${ASSETS_MODELS_DIR}/${MODEL_FILENAME}"
echo "Verified ${MODEL_FILENAME} (${MODEL_SHA256})"

CMAKE_GENERATOR="Unix Makefiles"
if command -v ninja >/dev/null 2>&1; then
  CMAKE_GENERATOR="Ninja"
fi
CPU_JOBS="$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 4)"

READELF_BIN="$(find "${NDK_HOME}/toolchains/llvm/prebuilt" -name llvm-readelf 2>/dev/null | head -n 1 || true)"

for ABI in arm64-v8a armeabi-v7a x86_64; do
  echo "=== 3. Compiling libauritolk_whisper.so for ${ABI} (${CMAKE_GENERATOR}, -j${CPU_JOBS}) ==="
  BUILD_DIR="${CACHE_DIR}/build-${ABI}"
  rm -rf "${BUILD_DIR}"
  cmake -S "${JNI_TEMPLATE_DIR}" -B "${BUILD_DIR}" \
    -G "${CMAKE_GENERATOR}" \
    -DCMAKE_TOOLCHAIN_FILE="${TOOLCHAIN_FILE}" \
    -DANDROID_ABI="${ABI}" \
    -DANDROID_PLATFORM=android-24 \
    -DANDROID_STL=c++_static \
    -DCMAKE_BUILD_TYPE=Release \
    -DWHISPER_SRC_DIR="${WHISPER_SRC_DIR}"
  cmake --build "${BUILD_DIR}" --target auritolk_whisper --parallel "${CPU_JOBS}"

  OUT_SO="${BUILD_DIR}/libauritolk_whisper.so"
  if [ ! -f "${OUT_SO}" ]; then
    echo "ERROR: Expected compiled library missing at ${OUT_SO}" >&2
    exit 1
  fi

  mkdir -p "${JNILIBS_DIR}/${ABI}"
  cp "${OUT_SO}" "${JNILIBS_DIR}/${ABI}/libauritolk_whisper.so"
  ls -lh "${JNILIBS_DIR}/${ABI}/libauritolk_whisper.so"

  if [ -n "${READELF_BIN}" ]; then
    DEPS="$("${READELF_BIN}" -d "${JNILIBS_DIR}/${ABI}/libauritolk_whisper.so" | grep NEEDED || true)"
    echo "  DT_NEEDED (${ABI}):"
    echo "${DEPS}"
    if echo "${DEPS}" | grep -qE "libomp\.so|libc\+\+_shared\.so|libggml\.so|libwhisper\.so"; then
      echo "ERROR: Unexpected external shared library dependency in ${ABI} libauritolk_whisper.so!" >&2
      exit 1
    fi
  fi
done

echo "=== Built & verified embedded on-device whisper.cpp (${WHISPER_TAG}) for arm64-v8a, armeabi-v7a, x86_64 ==="
