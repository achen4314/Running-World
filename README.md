# Achen Running

拍一段跑步视频，看清自己的落地方式、膝踝负担和需要改的地方。

手机浏览器直接打开就能用，不需要安装 App，视频和骨骼数据都留在本机。

**在线访问**：<https://achen4314.github.io/Running-World/>

手机扫码或直接打开即可，不需要安装。（备用地址：<https://achen-running.app.workbuddy.host/?sharecode=4THRNVXZMM>）

---

## 怎么运行

不需要安装依赖，也不需要构建。任选一种方式：

```bash
# 方式一：Python 自带服务器（推荐）
cd runform
python3 -m http.server 5173
# 打开 http://127.0.0.1:5173

# 方式二：Node
npx serve .

# 方式三：VS Code 装 Live Server，右键 index.html → Open with Live Server
```

第一次打开会自动播放一段示例，不用拍视频就能看到完整效果。

> 必须通过 http 打开，直接双击 index.html 不行（浏览器会拦住摄像头和模块加载）。

**手机上试**：电脑和手机连同一个 Wi-Fi，用手机浏览器打开 `http://电脑局域网IP:5173`。

---

## 功能

### 跑步

| 入口 | 说明 |
| --- | --- |
| 拍摄视频 | 调用手机摄像头，录 10 秒自动分析 |
| 导入视频 | 选手机里已经拍好的片段（取前 10 秒解析），解析耗时约为片段时长的 2/3 |
| 导入文件 | 动捕导出的关键点 JSON / CSV |
| 示例数据 | 不用拍，直接看四种典型跑姿 |

分析完会看到：

- **你自己的视频 + 骨架叠加**：导入或拍摄的片段会替换掉示例画面，骨架、角度标注直接画在人物身上；
  暂停、拖动进度条、点曲线，视频会跟着定位到同一帧
- **点关节看曲线**：点画面上的膝、髋、踝，或在下方切换，曲线与读数同步换到该关节
- **两种曲线视角**：
  - **全程**：按真实时间轴，底色是左右腿的支撑期，虚线是每一次触地
  - **周期**：把每个步态周期归一化到 0–100% 再取中位数，方便和参考区间比
- **直接拖曲线**：在曲线上按住左右拖动，视频与读数一起跳到对应时刻
- **键盘**：空格播放/暂停，←/→ 逐帧前后（桌面端）
- **结论**：跑姿评分、三项负荷指数、需要调整的地方（含动作口令）

### 测试

七项动作测试，流程和跑步一样（拍摄 / 导入 / 示例）：

**体态类**

1. **站立体态** —— 自然站立 5 秒，看头前引、躯干与重心
2. **过头深蹲** —— 下蹲 3 次，看膝内扣、深度、左右对称
3. **单腿站立** —— 单脚 10 秒，看骨盆控制与身体晃动
4. **提踵测试** —— 连续 10 次，看左右小腿发力是否一致

**力量类（自动计数）**

5. **俯卧撑** —— 侧面拍，看下压深度、身体是否塌腰、左右是否同步
6. **引体向上** —— 正面拍，看拉起幅度、身体晃动、左右对称
7. **仰卧起坐** —— 侧面拍，看起身幅度、回落是否到位、节奏是否稳定

力量类会逐个数出有效次数，并给出屈肘角/躯干角随时间的曲线。

### 报告

把跑步结果和已完成的测试合在一起，写成一份普通人能看懂的报告：关键关节状态、姿态表现、风险点、原因、接下来怎么做。可以存成 PDF 打印，也可以导出文字版。

### 记录

自动保存最近 12 次分析，点开可以重新载入对比。只存在这台设备上。

---

## 在微信里打开时

微信 / QQ 的内置浏览器对 `<video>` 加载本地视频限制较多（iPhone 的 HEVC 尤其容易失败），
「导入视频」经常打不开。点右上角「⋯」→「在浏览器打开」，用 Safari / Chrome 就正常；
或者直接用「拍摄视频」，它走摄像头，不经过文件解码。

## 拍摄建议

- 手机横放或竖放都行，但**别手持**，靠墙或放地上
- 侧面拍摄：镜头垂直于跑动方向，看跨步、落地、上身角度
- 正面拍摄：镜头正对跑者，看膝盖内扣、骨盆是否水平
- 全身入镜，头顶到脚底留一点余量，距离 4–6 米
- 光线均匀，别逆光；宽松裤子会影响识别

一次只能看一个面：侧面看不了膝内扣，正面看不了跨步。想都看到就拍两次。

---

## 技术说明

- 姿态识别用浏览器内的 MediaPipe BlazePose（33 个关键点），与 freeMoCap 使用的姿态骨干同源
- 模型用 lite 版（5.5 MB）而不是 full 版：下载与推理都更快，全身姿态精度足够
- 模型与推理引擎内置在 `vendor/mediapipe/`（合计约 14 MB），**不依赖任何外部 CDN**：
  - 下载时带真实进度，并按字节写入 Cache Storage
  - Service Worker（`sw.js`）对 `vendor/` 走缓存优先，二次打开直接读盘
  - 首屏渲染完成后在空闲时预热，点「拍摄 / 导入视频」时通常已经就绪
- 视频解析走「1.5× 播放 + 按时间采样」：逐帧 seek 每帧都要重新解码，10 秒片段要 90 秒以上；
  解析期间请保持页面在前台，后台标签页会被浏览器暂停播放（此时会自动退回较慢的逐帧定位）
- 所有长度指标以「腿长」为单位做归一化，因此不受拍摄距离影响
- 膝关节负荷（KLI / PFI / IMP）是**基于运动学的估算指数**，100 代表参考跑姿，用于同一个人不同跑姿之间的比较，不是测力台的实测值
- 由视频估算关节受力，绝对数值会有误差，请当作趋势参考

`tools/` 下有 freeMoCap（`.npz`）与 OpenCap（`.trc`）的转换脚本：

```bash
pip install numpy
python3 tools/convert_freemocap.py --npz path/to/mediapipe_body_3d_XYZ.npz --view sagittal --axes z,y -o my.json
python3 tools/convert_opencap.py -i Session1.trc --view sagittal -o my.json
```

自检：

```bash
node tools/test-all.mjs            # 4 组跑姿 + 7 项动作测试
node tools/video-pipeline-test.mjs # 视频解析链路（12 项，含"不卡死"的异常场景）
```

---

## 目录

```
runform/
├── index.html
├── css/app.css
├── js/
│   ├── app.js              界面与交互
│   ├── core/               纯计算，可在 Node 里单独跑
│   │   ├── landmarks.js    关键点、尺度归一化、行进方向
│   │   ├── kinematics.js   关节角与参考区间
│   │   ├── gait.js         触地检测与步态周期
│   │   ├── analyze.js      跑步分析主流程
│   │   ├── loadModel.js    负荷估算模型
│   │   ├── faults.js       问题识别与建议
│   │   ├── tests.js        四项动作测试
│   │   └── demoGait.js / demoTest.js  示例数据
│   ├── io/                 摄像头、视频、文件读写
│   └── ui/                 骨骼绘制、图表、报告
├── tools/                  命令行自检与数据转换
└── samples/                可直接导入的示例文件
```

---

## 隐私

视频只在浏览器里处理，不上传。历史记录存在本机 localStorage，清空即删除。

## 免责声明

本应用提供的是运动姿态参考，不是医疗诊断。关节或身体持续疼痛，请及时就医。


---

## 部署

### 已上线地址

**<https://achen4314.github.io/Running-World/>**（GitHub Pages，公开可访问）

备用：<https://achen-running.app.workbuddy.host/?sharecode=4THRNVXZMM>

页面为纯静态，任意静态托管都能跑（GitHub Pages / 对象存储 / Nginx）。

> 设备排查：在网址后加 `&probe=1`，页面标题会显示 `PROBE OK local`（模型可加载）或
> `PROBE FAIL …`（该设备/网络无法加载模型，此时仍可用「示例」与「导入文件」）。

### GitHub Pages

已配置完成：Pages 从 `gh-pages` 分支根目录发布。

改完代码后同步上线（一条命令）：

```bash
git push origin main:gh-pages
```

约 1 分钟后线上更新。注意：
- 私有仓库无法使用 GitHub Pages，改回私有线上地址会失效
- 仓库的 Actions 默认令牌是只读的，所以没有用 CI 自动同步；如需自动化，
  可在 Settings → Actions → General 把 Workflow permissions 改成 Read and write，
  再加一个 `peaceiris/actions-gh-pages` 的 workflow

### 自建服务器

```bash
# 任意静态服务器指向仓库根目录即可，无需构建
python3 -m http.server 8080
```

注意两点：
- 必须通过 **HTTP(S)** 访问，`file://` 下模块与摄像头都不可用
- 服务器需要给 `.wasm` 返回 `Content-Type: application/wasm`（Nginx 默认已包含；旧版 Python 需手动加）

### 上线前自检

```bash
node tools/test-all.mjs     # 跑姿 4 组 + 动作测试 7 项，53 项断言
node tools/analyze.mjs --self-test
```
