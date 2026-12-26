#!/bin/sh
# Builds src/webrtc/rnnoise-simd/rnnoise-simd.wasm: RNNoise for browsers with WebAssembly SIMD,
# about 3.5 times faster than the scalar build in @shiguredo/rnnoise-wasm, with the same model.
#
# Needs Emscripten 4.0.8, Node and curl. From apps/web, after `npm ci`:
#   docker run --rm -v "$PWD:/src" -w /src emscripten/emsdk:4.0.8 ./rnnoise/build.sh
#
# The result is committed; run this only to change the RNNoise version, the model or the flags,
# then run `npx vitest run src/webrtc/rnnoise-simd` and `npm run test:voice`.
set -eu

RNNOISE_COMMIT=70f1d256acd4b34a572f999a05c87bf00b67730d
RNNOISE_SHA256=f61ee0b3f4c4cd337303e003d333357c5eaf25ef5d75a742109ee59e9a0a3932
EMSCRIPTEN_VERSION=4.0.8

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
out=$here/../src/webrtc/rnnoise-simd
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

emcc --version | head -n 1 | grep -qF " $EMSCRIPTEN_VERSION " || {
  echo "Emscripten $EMSCRIPTEN_VERSION is needed" >&2
  exit 1
}

curl -fsSL -o "$work/rnnoise.tar.gz" "https://codeload.github.com/xiph/rnnoise/tar.gz/$RNNOISE_COMMIT"
echo "$RNNOISE_SHA256  $work/rnnoise.tar.gz" | sha256sum -c - > /dev/null
tar -xzf "$work/rnnoise.tar.gz" -C "$work" --strip-components 1
node "$here/extract-model.mjs" "$work/weights.inc"

mkdir -p "$out"
# -msse4.1 selects RNNoise's own SSE code; -msimd128 alone does not make it faster.
emcc -O2 -msimd128 -msse4.1 -include "$here/simd.h" \
  -I "$work/include" -I "$here" -I "$work/src" -I "$work" \
  "$work/src/denoise.c" "$work/src/rnn.c" "$work/src/pitch.c" "$work/src/kiss_fft.c" \
  "$work/src/celt_lpc.c" "$work/src/nnet.c" "$work/src/nnet_default.c" \
  "$work/src/parse_lpcnet_weights.c" "$work/src/rnnoise_tables.c" "$here/rnnoise_data.c" \
  -sSTANDALONE_WASM --no-entry -sFILESYSTEM=0 -sINITIAL_MEMORY=8MB -sSTACK_SIZE=256KB \
  -sEXPORTED_FUNCTIONS=_rnnoise_create,_rnnoise_destroy,_rnnoise_process_frame,_malloc,_free \
  -o "$out/rnnoise-simd.wasm"
cp "$work/COPYING" "$out/LICENSE"
ls -l "$out/rnnoise-simd.wasm"
