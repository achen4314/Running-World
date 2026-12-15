#!/bin/bash
# Optional reproducible regeneration of the two freestanding kernels, Zig 0.14.1.
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for target in scalar simd; do
  flag=-mno-simd128
  if [ "$target" = simd ]; then flag=-msimd128; fi
  "${ZIG:-zig}" cc -target wasm32-freestanding -mcpu=mvp "$flag" -nostdlib -ffreestanding -fno-builtin -ffp-contract=off -O3 \
    -Wl,--no-entry -Wl,--export-memory -Wl,--strip-all -Wl,-z,stack-size=65536 \
    -Wl,--initial-memory=25165824 -Wl,--max-memory=25165824 \
    -Wl,--export=point -Wl,--export=conv -Wl,--export=add -Wl,--export=activate \
    -Wl,--export=maxpool -Wl,--export=transpose -Wl,--export=expand -Wl,--export=resize2 \
    kernels.c -o "$tmp/$target.wasm"
  node -e "const fs=require('node:fs'); const bytes=fs.readFileSync(process.argv[1]);const m=new WebAssembly.Module(bytes);if(WebAssembly.Module.imports(m).length)throw Error('WASM imports must be empty');fs.writeFileSync(process.argv[2],bytes.toString('base64')+'\n'); console.log(process.argv[2],bytes.length)" "$tmp/$target.wasm" "$target.base64"
done
