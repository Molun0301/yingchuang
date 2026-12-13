<div align="center">

<img src="build/icon.png" width="96" alt="映窗">

# 映窗

**把 Wallpaper Engine 壁纸搬上小米背屏**

完整特效 · 逐层视差 · 背屏组件 · 一键导出

[![版本](https://img.shields.io/github/v/release/Molun0301/yingchuang?label=%E7%89%88%E6%9C%AC&color=4f8cff)](https://github.com/Molun0301/yingchuang/releases/latest)
![平台](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Windows%20%7C%20Linux%20%7C%20macOS-7a6cff)
[![许可证](https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-MIT-2ea44f)](LICENSE)

[下载](#下载) · [功能](#功能) · [三步上手](#三步上手) · [常见问题](#常见问题) · [▶ 宣传片](https://www.bilibili.com/video/BV1uGyVzmEh1/)

<a href="https://www.bilibili.com/video/BV1uGyVzmEh1/"><img src="docs/assets/preview.webp" width="880" alt="逐层烘焙与随时间变化演示"></a>

[▶ 在 B 站观看完整宣传片](https://www.bilibili.com/video/BV1uGyVzmEh1/)

</div>

## 功能

[0.7.3](docs/公开文档/版本说明-0.7.3.md) 新增昼夜壁纸和 X-ray 自动识别、文字昼夜配色。支持[圆形羽化透视](docs/公开文档/版本说明-0.7.2.md)。另见 [0.7.0 预览功能](docs/公开文档/版本说明-0.7.0.md)，包括视频轻触控制、手动动画周期、X-ray 底图透视和低负载预览。新增 Apple 芯片和 Intel Mac 的独立应用包。

| | |
| --- | --- |
| 🎬 **完整特效** | 编辑器用 WebGL（网页图形接口）实时渲染壁纸的特效、粒子与脚本，预览即电脑上的效果 |
| 🧩 **逐层视差** | 图层逐个烘焙特效后分层导出，背屏上每层独立随手机倾斜；动画按各层自己的周期循环 |
| 🌗 **随时段变化** | 打开“随时间变化”（实验）后，晨昏昼夜切换的壁纸导出后照样按系统时间切换，渐变时段保留过渡；预览时拖动时间条查看各时段 |
| 🕒 **背屏组件** | 数字与指针时钟、农历、步数环、天气、电量等组件，在预览上直接点选拖动，带吸附参考线；字体、字号、颜色、阴影和描边自由调整，文字可选中文或英文，排版可存为模板批量套用 |
| 🎨 **画面与装饰** | 调整亮度、对比度、饱和度和冷暖；从预览取色，叠加分隔线、圆形、边框、渐变或透明图片 |
| 🖌️ **组件样式** | 为时、分、秒单独配色，搭配描边、阴影与圆角底板，也能把样式存下来给其他壁纸使用 |
| 📷 **真机镜头** | 镜头位置取自小米官方背屏主题，四款机型逐一核对；主体被挡住时可水平翻转画面 |
| 📦 **自动压缩** | 按背屏实际分辨率裁切缩小 2K/4K 素材，包体通常缩小一半以上 |
| ⚡ **硬件加速** | 多个壁纸同时导出、多窗口并行渲染图层，视频优先使用显卡硬件编码（NVENC / QSV / AMF） |
| 🪟 **玻璃界面** | 磨砂玻璃与参照 iOS 26 的液态玻璃两种材质，浅色、深色或跟随系统 |
| ✏️ **随改随存** | 编辑器改动自动保存，可撤销重做；转换时留在编辑器看进度，完成后有系统通知 |
| 🗂️ **成品管理** | 成品页保留每张壁纸在各机型上最近一次导出，可回放、查看还原差异；导出目录只放 `.mrc` |
| 🔄 **在线更新** | 启动时检查新版本，下载校验后自动安装 |

<table>
  <tr>
    <td><img src="docs/assets/editor-effects.jpg" alt="完整特效预览"></td>
    <td><img src="docs/assets/editor-time.jpg" alt="随时段变化预览"></td>
  </tr>
  <tr>
    <td align="center">完整特效与逐层视差</td>
    <td align="center">拖动“预览时刻”查看各时段画面</td>
  </tr>
  <tr>
    <td><img src="docs/assets/editor-clock.jpg" alt="组件设置"></td>
    <td><img src="docs/assets/library-liquid.jpg" alt="液态玻璃浅色界面"></td>
  </tr>
  <tr>
    <td align="center">组件字体、颜色与文字效果</td>
    <td align="center">液态玻璃 · 浅色</td>
  </tr>
</table>

<sub>演示中的壁纸：《Dome 4k》壁纸作者 Drioyard、原画 WLOP；《窗旁の伊蕾娜》《闲憩微息》壁纸作者 夜莺Night、原画 あずーる azure；《Lost Cat.》壁纸作者 NorthWay、原画 aeuna._；《Starry sky》壁纸作者 ryuu、原画 防人；《Horizon（Blue Sky）》壁纸作者 Max、原画 Y_Y；《Pastel Bloom》壁纸作者 Saikeiga、原画 HioRi；《Calm Place》壁纸作者 Viwwe、原画 RicoDZ。壁纸来自 Steam 创意工坊，版权归各自作者所有。动图中的手机模型基于 Shyam Vignesh 的 [xiaomi 17 pro max](https://sketchfab.com/3d-models/xiaomi-17-pro-max-6f5ab10697614ab0b82fdc1275d4aac5)（CC BY 4.0），改为小米 18 Pro Max 白色。</sub>

## 下载

| 系统 | 下载 | 使用方式 |
| --- | --- | --- |
| Windows 10/11 x64 | [映窗免安装包（最新版）](https://github.com/Molun0301/yingchuang/releases/latest/download/yingchuang-Windows-x64.zip) | 完整解压后打开“映窗.exe” |
| Linux x86_64 | [映窗 AppImage（最新版）](https://github.com/Molun0301/yingchuang/releases/latest/download/yingchuang-Linux-x86_64.AppImage) | 赋予执行权限后运行 |
| macOS · Apple 芯片 | [映窗 arm64](https://github.com/Molun0301/yingchuang/releases/latest/download/yingchuang-macOS-arm64.zip) | 解压后将映窗移到「应用程序」 |
| macOS · Intel | [映窗 x64](https://github.com/Molun0301/yingchuang/releases/latest/download/yingchuang-macOS-x64.zip) | 解压后将映窗移到「应用程序」 |

macOS 包采用本地签名，未经 Apple 开发者签名与公证，系统可能限制打开。Mac 版请通过发布页手动更新。

链接始终指向最新正式版。国内下载慢可以用 [夸克网盘](https://pan.quark.cn/s/320e0f140cf6)。安装包已包含转换运行时与 FFmpeg，无需另装 Python。[全部版本](https://github.com/Molun0301/yingchuang/releases) · [最新版本说明](https://github.com/Molun0301/yingchuang/releases/latest)

## 三步上手

1. 打开映窗，自动读取 Steam 中的 Wallpaper Engine 壁纸，也可以手动添加目录。
2. 在设置里选好机型，点开壁纸调整画面、组件和壁纸设置，改动自动保存。
3. 点击“转换壁纸”得到 `.mrc` 背屏主题包，按 [使用说明](docs/公开文档/背屏导入指南.md) 替换到手机上，未 root 和已 root 都能用。

支持机型：小米 17 Pro、17 Pro Max、18 Pro、18 Pro Max（澎湃 OS 4）。

### 两种导出方式

| | 图层模式（默认） | 录制模式 |
| --- | --- | --- |
| 做法 | 逐层渲染特效，背屏逐层绘制 | 录制完整画面为循环视频 |
| 感应视差 | 每层独立 | 整幅平移 |
| 随时段变化 | 保留 | 按录制时刻固定 |
| 适合 | 场景壁纸 | 网页、应用和透视三维壁纸 |

## 常见问题

<details>
<summary>Linux 上 AppImage 双击没反应？</summary>

AppImage 需要 FUSE 2。Ubuntu 24.04 及以上运行 `sudo apt install libfuse2t64`，更早的版本运行 `sudo apt install libfuse2`。
</details>

<details>
<summary>哪些效果无法还原？</summary>

作用于整幅画面的后期层（如胶片颗粒）、鼠标交互和实时音频频谱无法拆到图层。成品页每个成品的“还原差异”会列出具体差异。需要整幅画面完全一致时可改用录制模式。
</details>

<details>
<summary>没有 root 能用吗？</summary>

可以。用 Shizuku 授权的文件管理器，把导出的 `.mrc` 替换进妙享背屏“AI 生图”的模板，步骤见 [使用说明](docs/公开文档/背屏导入指南.md)。
</details>

<details>
<summary>步数、天气组件在手机上显示为 0？</summary>

这些数据由手机系统提供：步数类组件需要安装小米健康，天气类组件需要安装小米天气并允许定位。电脑预览显示的是示例数据。
</details>

<details>
<summary>导出很慢怎么办？</summary>

首次打开壁纸时需要逐层渲染特效，结果会缓存，之后修改设置只重新渲染变化的图层。带 4K 视频的壁纸转码耗时较长，有 NVIDIA、Intel 或 AMD 显卡时会自动使用硬件编码。
</details>

## 项目统计

[![Star History Chart](https://api.star-history.com/svg?repos=Molun0301/yingchuang&type=Date)](https://www.star-history.com/#Molun0301/yingchuang&Date)

## 友情链接

- [LINUX DO](https://linux.do)：新的理想型社区

## 从源码构建

环境要求、构建与测试步骤见 [项目说明](docs/公开文档/项目说明.md)。

## 许可证

映窗源码以 [MIT 许可证](LICENSE) 发布。随应用分发的第三方组件保留各自的许可，见 [许可目录](build/licenses/)；其中 FFmpeg 可执行程序按 GPL-3.0 授权，由映窗以独立进程调用。

Wallpaper Engine 创意工坊壁纸及其素材的版权归壁纸作者与原画作者所有，不在本许可范围内；演示画面中的壁纸仅用于展示功能，作者见上方截图下的说明与宣传片片尾。
