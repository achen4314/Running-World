#!/bin/sh
set -eu
# Run with sh build.sh /new/path/to/reader.wasm
# Prerequisites: Zig 0.14.1, GNU Make, /usr/bin/cc, tar (xz), shasum.
test "$#" = 1 || { echo 'Usage: sh build.sh OUTPUT.wasm' >&2; exit 2; }
case "$1" in
  /*) dest="$1" ;;
  *) dest="$PWD/$1" ;;
esac
test ! -e "$dest" || { echo 'Choose an unused output path' >&2; exit 2; }
ZIG_BIN=$(command -v zig)
test "$("$ZIG_BIN" version)" = 0.14.1
cd "$(dirname "$0")"
echo "1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433  ffmpeg-9.1.tar.xz" | shasum -a 256 -c -
root=$(mktemp -d /tmp/rw-reader.XXXXXXXX)
trap 'rm -rf "$root"' EXIT
cp reader.c "$root/"
tar -xf ffmpeg-9.1.tar.xz -C "$root"
cd "$root"
export PATH="$root/bin:$PATH" ZIG_GLOBAL_CACHE_DIR="$root/zig-cache" ZIG_LOCAL_CACHE_DIR="$root/local-cache"
mkdir -p bin build
for cmd in cc ar ranlib; do
  opts=''
  if [ "$cmd" = cc ];then opts='-target wasm32-wasi -Wno-unknown-warning-option -Wno-unused-command-line-argument';fi
  printf '%s\n' '#!/bin/sh' "exec \"$ZIG_BIN\" $cmd $opts \"\$@\"" > "bin/rw-$cmd"
  chmod +x "bin/rw-$cmd"
done
cd build
../ffmpeg-9.1/configure \
 --arch=wasm32 --target-os=none --enable-cross-compile --cc=rw-cc --ld=rw-cc --ar=rw-ar --ranlib=rw-ranlib --nm=nm --host-cc=/usr/bin/cc \
 --disable-all --enable-avcodec --enable-avformat --enable-avutil --enable-swscale \
 --disable-programs --disable-doc --disable-asm --disable-autodetect --disable-network --disable-debug \
 --disable-avdevice --disable-avfilter --disable-swresample --disable-pthreads --disable-w32threads --disable-os2threads \
 --disable-shared --enable-static --enable-small --disable-gpl --disable-nonfree --disable-version3 \
 --enable-demuxer=avi,asf,flv,mov,matroska,mpegps,mpegts,dv,rm,ogg \
 --enable-parser=hevc,h264,mpeg4video,mpegvideo,h263,mjpeg,vc1,vp8,vp9,rv34 \
 --enable-decoder=hevc,prores,h264,mjpeg,mjpegb,mpeg4,mpeg1video,mpeg2video,flv,h263,h263i,h263p,dvvideo,svq1,svq3,msmpeg4v1,msmpeg4v2,msmpeg4v3,wmv1,wmv2,wmv3,vc1,vp8,vp9,rv10,rv20,rv30,rv40,theora \
 --extra-cflags="-Oz -fno-ident" --extra-ldflags="-Wl,--strip-all"
make -j4
cd "$root"
bin/rw-cc -Oz -Ibuild -Iffmpeg-9.1 -mexec-model=reactor -Wl,-z,stack-size=2097152 -Wl,--max-memory=268435456 -Wl,--strip-all -o "$dest" reader.c build/libavformat/libavformat.a build/libavcodec/libavcodec.a build/libswscale/libswscale.a build/libavutil/libavutil.a -lm
chmod 644 "$dest"
shasum -a 256 "$dest"
