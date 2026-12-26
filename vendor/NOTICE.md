# Running World web dependencies

The app serves these files from its own origin. License notices accompany the files. `js/io/modelAssets.js` pins the byte lengths and SHA-256 digests of model and inference assets.

## Pose tracking

- Google MediaPipe Tasks Vision JavaScript and WebAssembly, Apache License 2.0. The bundle, WASM loader, binary and Pose Landmarker Lite were carried forward from the existing application. [Source](https://github.com/google-ai-edge/mediapipe) and [license](mediapipe/LICENSE).
- Google Pose Landmarker [Full](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task) and [Lite](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task) are packaged models. [Pose model card](https://developers.google.com/ml-kit/images/vision/pose-detection/pose_model_card.pdf). [Apache License 2.0](mediapipe/LICENSE).
- OpenCV Zoo, commit [48b10fa505aeb51fbd127fc60a5c660040e823b7](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models). [MediaPipe person detection](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/person_detection_mediapipe) and [pose estimation](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/pose_estimation_mediapipe). [Apache License 2.0](vision-cpu/LICENSE). Running World modifications to the ONNX graphs include fixed input shapes, equivalent padding and resize operations, detector opset 11 and pose opset 10, and removal of unused heatmap, mask and world-coordinate outputs. The original FP32 weights are retained. The graph layouts and scalar and SIMD kernels are local to this implementation.

## Video demuxing and decoding

- Mediabunny 1.66.8, [Mozilla Public License 2.0](media/MEDIABUNNY-LICENSE). An unchanged browser build is served under a versioned file name. The corresponding source is available in the [1.66.8 source package](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) and [upstream repository](https://github.com/Vanilagy/mediabunny).
- [hevc.js](https://github.com/lid-labs/hevc.js). The HEVC compatibility path uses [@hevcjs/mediabunny-plugin 0.2.0](https://registry.npmjs.org/@hevcjs/mediabunny-plugin/-/mediabunny-plugin-0.2.0.tgz) and [@hevcjs/core 1.9.3](https://registry.npmjs.org/@hevcjs/core/-/core-1.9.3.tgz). Versioned relative imports resolve locally. Source map references were omitted. [Plugin MIT license](media/HEVC-PLUGIN-LICENSE) and [core MIT license](media/HEVC-CORE-LICENSE).

No test footage is distributed with the app.
