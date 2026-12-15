# Running World 微信端备用识别模型

原始模型来自 [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models)。[人体定位](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/person_detection_mediapipe) 和 [姿态关键点](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/pose_estimation_mediapipe) 对应目录均提供 Apache License 2.0，全文见本目录 LICENSE。

构建工具验证每个文件的 SHA-256，将人体定位图调整为 opset 11，姿态图调整为 opset 10。等效折叠填充、固定缩放参数和张量尺寸，去除未使用的分割、热图和世界坐标输出。不改权重，不量化。每个兼容模型再经 SHA-256 校验和无损 Brotli 分片压缩。手机按需解包，微信原生推理接口在本机执行。构建过程的下载只包含公开模型文件。拍摄视频和关键点不会发送到模型提供方。离线构建可把经校验的原件预先放入本目录 .cache 下并命名为 person.onnx、pose.onnx。

修改记录见 convert.py。person.json 与 pose.json 是模型序列化布局，每项为原模型的字节起点和长度，或按 Base64 存放的替换字段。正常构建仅需 Node 和 curl。在更新模型时，可使用 Python、onnx 1.17.0 和 numpy 2.0.2 运行 convert.py 再生布局，重新核对 SHA-256 和数值一致性。
