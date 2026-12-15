# Running World 微信端备用识别模型

原始模型来自 [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models)。[人体定位](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/person_detection_mediapipe) 和 [姿态关键点](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/pose_estimation_mediapipe) 对应目录均提供 Apache License 2.0，全文见本目录 LICENSE。

构建工具验证每个文件的 SHA-256，将人体定位图调整为 opset 11，姿态图调整为 opset 10。等效折叠填充、固定缩放参数和张量尺寸，去除未使用的分割、热图和世界坐标输出。不改权重，不量化。每个兼容模型再经 SHA-256 校验和无损 Brotli 分片压缩。手机按需解包，利用包内计算模块或微信原生推理接口在本机执行。构建过程的下载只包含公开模型文件。拍摄视频和关键点不会发送到模型提供方。离线构建可把经校验的原件预先放入本目录 .cache 下并命名为 person.onnx、pose.onnx。

修改记录见 convert.py。person.json 与 pose.json 是模型序列化布局，每项为原模型的字节起点和长度，或按 Base64 存放的替换字段。正常构建仅需 Node 和 curl。在更新模型时，可使用 Python、onnx 1.17.0 和 numpy 2.0.2 运行 convert.py 再生布局，重新核对 SHA-256 和数值一致性。


## 本机运算

- 固定计算图由 export_wasm.py 从已校验的兼容 ONNX 生成，只保存张量布局与字节位置，复用原模型文件中的浮点权重。仅适用于这两个指定的网络。
- 计算模块源文件为 runtime/kernels.c。普通构建解码随库提供的两个 base64 文件，生成包内 WebAssembly，不需要编译器。重新生成时使用 Zig 0.14.1，在仓库根目录执行 `ZIG=/path/to/zig bash tools/wechat/models/runtime/build.sh`。
- 若变更模型，请先运行 convert.py，再用相同 Python 环境运行 export_wasm.py，并重新核实模型校验值、输出形状和基准数值。两种运算模块分别用相同的空白输入对照 ONNX Runtime 1.19.2 CPU。该检查验证执行路径，不能评定真人动作精度。
