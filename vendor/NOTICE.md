# Running World web dependencies

The app serves these files from its own origin. License notices accompany the files. `js/io/modelAssets.js` pins the byte lengths and SHA-256 digests of model and inference assets.

## Pose tracking

- Google MediaPipe Tasks Vision JavaScript and WebAssembly, Apache License 2.0. The bundle, WASM loader, binary and Pose Landmarker Lite were carried forward from the existing application. [Source](https://github.com/google-ai-edge/mediapipe) and [license](mediapipe/LICENSE).
- Google Pose Landmarker [Full](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task) and [Lite](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task) are packaged models. [Pose model card](https://developers.google.com/ml-kit/images/vision/pose-detection/pose_model_card.pdf). [Apache License 2.0](mediapipe/LICENSE).
- OpenCV Zoo, commit [48b10fa505aeb51fbd127fc60a5c660040e823b7](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models). [MediaPipe person detection](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/person_detection_mediapipe) and [pose estimation](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/pose_estimation_mediapipe). [Apache License 2.0](vision-cpu/LICENSE). Running World modifications to the ONNX graphs include fixed input shapes, equivalent padding and resize operations, detector opset 11 and pose opset 10, and removal of unused heatmap, mask and world-coordinate outputs. The original FP32 weights are retained. The graph layouts and scalar and SIMD kernels are local to this implementation.

## Video demuxing and decoding

- Mediabunny 1.66.8, [Mozilla Public License 2.0](media/MEDIABUNNY-LICENSE). An unchanged browser build is served under a versioned file name. The corresponding source is available in the [1.66.8 source package](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) and [upstream repository](https://github.com/Vanilagy/mediabunny).
- [hevc.js](https://github.com/lid-labs/hevc.js). The HEVC compatibility path uses [@hevcjs/mediabunny-plugin 0.2.0](https://registry.npmjs.org/@hevcjs/mediabunny-plugin/-/mediabunny-plugin-0.2.0.tgz) and [@hevcjs/core 1.9.3](https://registry.npmjs.org/@hevcjs/core/-/core-1.9.3.tgz). Versioned relative imports resolve locally. Source map references were omitted. [Plugin MIT license](media/HEVC-PLUGIN-LICENSE) and [core MIT license](media/HEVC-CORE-LICENSE).

## Optional local video reader

Running World uses libraries from [FFmpeg 9.1](https://ffmpeg.org/) for additional formats under the [GNU LGPL 2.1 or later](formats/COPYING.LGPLv2.1). The reader is an independent WebAssembly module. It only reads a user-selected file in a dedicated browser worker. It has no FFmpeg network protocols, encoders, audio decoders or external file access. No test footage is distributed with the app.

- [Corresponding FFmpeg source](formats/ffmpeg-9.1.tar.xz) is the unmodified [upstream release](https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz). SHA-256 `1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433`.
- [Reader C source](formats/reader.c), [WASI host](../js/io/codecRuntime.js) and [build script including configure options](formats/build.sh) are provided under LGPL 2.1 or later. [Worker](../js/io/codecWorker.js) and [integration](../js/io/compatDecode.js) are available as source.
- To rebuild, place the unmodified archive, reader.c and build.sh together. Put Zig 0.14.1 on PATH and run `sh build.sh /tmp/reader-local.wasm` on macOS with command line tools, GNU Make, shasum and tar supporting xz. The script builds in a temporary directory and refuses to overwrite an existing output file. To use a modified module in a local copy, replace `vendor/formats/reader.wasm`, update its byte length and SHA-256 in `js/io/modelAssets.js`, and serve that copy on localhost. Use a new web cache version or a fresh browser origin for testing.
