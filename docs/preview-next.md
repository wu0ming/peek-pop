# Peek Pop 二次开发

## 安装测试版

1. 下载 [preview-next 分支](https://github.com/wu0ming/peek-pop/archive/refs/heads/preview-next.zip) 并解压。
2. 在 Chrome、Edge 或 Vivaldi 的扩展页面打开开发者模式，选择「加载已解压的扩展程序」，指向 `source_code/chromium`。Firefox 可以在 `about:debugging` 临时加载 `source_code/firefox/manifest.json`。
3. 在扩展的「通用 → 预览行为」查看窗口保留时间，默认 5 分钟，可填 0–60。

## 按域名选择扩展组合

在 Windows 的 Chromium 版中，可以继续使用当前浏览器配置，也可以给每组扩展建立独立配置。按 [Windows 助手安装说明](../native/README.md) 安装后，在每个独立配置的扩展管理页安装和启停扩展。预览根据目标链接域名打开相应配置，例如普通站用 `current`，文档站用 `reading`。每个独立配置各自保存扩展、Cookie 和站点数据。

| 规则 | 行为 |
|---|---|
| 全局默认 | 没有匹配规则时采用。 |
| 精确域名 | 如 `docs.example.com`，优先使用。 |
| 通配符 | 如 `*.example.com`，同时覆盖 `example.com` 和它的子域名。多条命中时采用后缀最具体的一条。 |

在使用当前浏览器配置的预览窗里，点击工具栏的 Peek Pop 图标，即可查看当前域名、实际使用的配置和命中的规则，并按全局默认、精确域名或通配符保存。通配符会自动填入，可以编辑。面板右上角的「全部设置」在单独页面打开。

「管理预览扩展」始终打开独立配置的管理页。遇到沿用主浏览器的页面，面板会预选 `light` 供你设置。扩展开关只作用于打开的独立配置。第一次使用时，在浏览器提示中授权连接已安装的 Windows 助手。保存域名规则后重新预览，目标网页就会在对应的独立配置中打开。

## 窗口复用

通过扩展的关闭方式收起预览，例如在启用相应设置时将焦点切回原窗口或按 Esc。扩展将单标签的预览窗口切到空白页并最小化。保留时间内，下一次访问同源页面可恢复窗口。这里的同源指协议、主机名和端口相同。浏览器窗口自带的关闭按钮会关闭窗口。无痕预览、后台打开的预览和 Windows 助手打开的独立预览采用各自的窗口生命周期。

## PeekLink 与性能

| 项目 | PeekLink 5.8.6 | Peek Pop 二次开发 |
|---|---|---|
| 预览方式 | 在原页面渲染浮层，目标页面主要加载在 iframe 中，兼容模式可打开独立窗口。 | 默认在浏览器原生窗口加载顶层页面，保持站点登录和扩展的顶层页面行为。 |
| 速度侧重点 | 浮层可以先出现，目标网页继续加载。 | 减少预览触发路径上的重复工作，并在短时间内复用同源窗口。 |
| 扩展 | 目标页面在子框架，已安装扩展能否运行取决于其框架和站点权限。 | 当前配置沿用浏览器权限。Windows 下可以用独立配置管理实际扩展组合。 |

[PeekLink 官网](https://nil-byte.github.io/peeklink/) · [上游 Peek Pop](https://github.com/u-Sir/peek-pop) · [Fast Anything](https://github.com/EL4CTEO/fast-anything)

用 Fast Anything 1.7.0 对上游链接规则匹配做了 Node.js 采样。对相同的 12 种输入共执行 60 万次匹配，优化前后断言结果一致。三次无采样运行的墙钟时间中位数约为 1.46 秒和 0.14 秒，包含 Node.js 启动时间。测量对象是域名规则匹配函数。网页加载和原生窗口打开速度需要另外测量。

## 开发验证

```powershell
node --test tests/*.test.mjs
powershell.exe -NoProfile -File .\native\tests\Test-Companion.ps1
```

Node 测试覆盖域名优先级、隔离配置路由、窗口复用和关闭边界。Windows 助手测试通过替代浏览器程序检查调用及启动参数。真实站点、浏览器版本差异和 Windows 助手的端到端效果需在实际安装后验证。
