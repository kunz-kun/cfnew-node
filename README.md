# cfnew-node

一个 Node 服务，通过 Xray-core 提供 VLESS + XHTTP。订阅格式和优选地址跟 CFnew 面板一个路子，变量名也一样。

Node 负责订阅和健康检查；Xray-core 负责实际的 VLESS/XHTTP 连接。客户端通过平台提供的 HTTPS 域名连接，Node 再把 XHTTP 请求流转发到本机 Xray。

## 部署

1. 把仓库打成 zip，或者整个文件夹拖进 New project 的 Upload 页。平台会认出 Node.js Server，启动命令是 `node server.js`。
2. 环境变量加一个 `u`，值是你的 UUID，在终端执行 `uuidgen` 就能生成一个。
3. 仓库已内置 Linux amd64 的 Xray-core，启动时优先运行 `bin/xray`，不需要在 `/tmp` 或只读项目目录中下载、解压。若内置文件不存在，程序才回退到自动下载流程；也可以通过 `XHTTP_BINARY` 指定其他二进制。

平台需要提供 HTTPS 域名，并支持将 HTTPS 请求体和长连接流式转发给 Node 服务。端口读平台注入的 `PORT`，没有就用 3000。平台不需要开放 UDP 或支持 WebSocket。

## 订阅

先用浏览器打开 `https://<域名>/<UUID>`，页面上会列出下面三条地址：

- `https://<域名>/<UUID>/sub`：base64，v2rayN、Shadowrocket 用
- 后面加 `?target=clash`：Clash Verge、FlClash 这类 mihomo 客户端用，带「自动选择」分组
- 后面加 `?target=singbox`：sing-box 用

传输协议是 VLESS + XHTTP，默认路径为 `/xhttp`，模式为 `auto`。客户端需要支持 XHTTP。

## 优选地址

默认和 CFnew 面板一样，订阅里有三类地址：

- 原生地址，就是你的项目域名
- 8 个直连优选域名
- 微测网站上按移动、联通、电信分好的优选 IP，IPv4、IPv6 各 15 条，节点名是「移动-HKG-01」这种

这份 IP 读的是 cfnew-panel 仓库 `preferred-data` 分支里的快照，最多 5 分钟读一次，读不到就用仓库里带的 `preferred-catalog.json`。同一份快照里还有 VPS789 网站的优选榜单，默认不用，要的话在 `yxURL` 里切。

默认只出 TLS 节点，没写端口的地址走 443。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `u` | 必填，你的 UUID。写成 `UUID` 也认 |
| `yx` | 手填优选，逗号分隔，格式 `地址[:端口][#备注]`。填了就只用手填的 |
| `yxURL` | 在线优选列表的地址，逗号分隔。写 `cfnew:ip=20&domain=10` 换成 VPS789 榜单，档位有 10、20、100 |
| `epd` `epi` `egi` | 优选域名、优选 IP、在线优选列表三个开关，默认开，填 `no` 关 |
| `ipv4` `ipv6` | 微测优选 IP 里要不要 IPv4、IPv6，默认都要 |
| `ispMobile` `ispUnicom` `ispTelecom` | 微测优选 IP 里要不要移动、联通、电信，默认都要 |
| `yxby` | 填 `yes` 关掉优选，只留原生地址 |
| `SUB_HOST` | 订阅里写的域名，默认从请求头里取 |
| `XHTTP_PATH` | XHTTP 路径，默认 `/xhttp` |
| `XHTTP_MODE` | XHTTP 模式：`auto`、`packet-up`、`stream-up` 或 `stream-one`，默认 `auto` |
| `XHTTP_BINARY` | 可选，指定 Xray-core 可执行文件路径；也可将二进制放在项目根目录并命名为 `xray` |
| `XHTTP_DOWNLOAD_URL` | 可选，指定 Xray-core ZIP 下载地址 |
| `XHTTP_AUTO_DOWNLOAD` | 找不到 Xray-core 时是否自动下载，默认 `yes` |

别用 `HOST` 这个名字。Enzonic 会把它设成监听地址 `0.0.0.0`，自己加同名变量也盖不住。我第一次就是这样拿到一份全是 `0.0.0.0` 的订阅。

## 已知限制

- 部署平台必须允许启动 Xray-core 子进程；如果平台禁止执行外部二进制或不允许下载，请自行提供 `XHTTP_BINARY`。
- 部署平台的 HTTPS 反向代理必须支持长连接和请求体流式转发，否则 XHTTP 长连接可能中断。
- 客户端需要使用支持 VLESS + XHTTP 的较新版本；旧版客户端可能无法连接。
- 2026 年 12 月部署时，Enzonic 免费档每月 150GB 流量。闲置多久会被停、冷启动要多久，还没测。
- 部署前请查看平台的 [服务条款](https://enzonic.com/terms)，确认允许运行代理服务。
- 换别的平台，先去看它的条款允不允许跑代理。

## 许可

优选和订阅部分移植自 [cfnew-panel](https://github.com/byJoey/cfnew-panel)，许可证跟它一样，见 [LICENSE](LICENSE)。
