# Peek Pop · 社区分支

基于 [u-Sir/peek-pop](https://github.com/u-Sir/peek-pop) 开发的浏览器扩展。双击链接，在独立预览窗口里查看网页，原标签页保留当前阅读位置。

[下载开发版 ZIP](https://github.com/wu0ming/peek-pop/archive/refs/heads/main.zip) · [中文使用说明](docs/preview-next.md)

## 安装

1. 下载 ZIP 并解压到固定目录。
2. 打开浏览器的扩展管理页。Vivaldi 使用 `vivaldi://extensions`，Chrome 使用 `chrome://extensions`，Edge 使用 `edge://extensions`。
3. 开启开发者模式，点击「加载已解压的扩展程序」，选择解压目录下的 `source_code/chromium`。
4. Firefox 可从 `about:debugging` 临时加载 `source_code/firefox/manifest.json`。

这是开发版。解压目录是浏览器加载扩展的来源，安装后请保留该目录。

## 这个分支改了什么

| 能力 | 使用方法 |
|---|---|
| 预览窗口复用 | 默认保留 5 分钟，可设为 0–60 分钟。通过扩展收起后，同源链接可复用窗口。系统关闭按钮会直接关闭窗口。 |
| 目标域名规则 | 点击预览窗工具栏里的 Peek Pop 图标，查看当前配置和命中规则，保存全局默认、精确域名或通配符规则。 |
| 独立扩展组合 | Windows Chromium 版可配合 [Windows 助手](native/README.md)。工具栏的「管理预览扩展」直接打开独立配置，例如 `light`。保存规则后，匹配的预览使用这组扩展。 |
| 界面与性能 | 更新了设置页、工具栏菜单和预览设置面板，支持明暗主题与减少动态效果。链接规则会缓存编译结果。 |

## 与上游的关系

本仓库是 [u-Sir/peek-pop](https://github.com/u-Sir/peek-pop) 的 GitHub fork。`main` 是本仓库的默认分支，存放本项目维护的版本。`preview-next` 保留二次开发的分支历史。上游更新需要维护者主动合并，本仓库的提交也不会自动进入上游。

原项目作者为 u-Sir，原有贡献者与鸣谢见 [上游项目](https://github.com/u-Sir/peek-pop#acknowledgements)。本项目沿用 [MPL-2.0](LICENSE)。

---

**English** · This is an independently maintained fork of [Peek Pop](https://github.com/u-Sir/peek-pop). It adds configurable preview-window reuse, per-domain preview profiles on Windows Chromium, and a redesigned settings interface. Download and unzip `main`, then load `source_code/chromium` as an unpacked extension. Upstream changes are merged manually.
