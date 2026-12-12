# cfnew-node

一个 Node 进程，只依赖 `ws`，跑 VLESS + WS。订阅格式和优选地址跟 CFnew 面板一个路子，变量名也一样。

我是在 Enzonic Deploy 的免费档上搭的。平台给 HTTPS 和 `<项目名>.enzonic.dev` 域名，前面就是 Cloudflare，所以优选 IP 直接能用。

## 部署

1. 把仓库打成 zip，或者整个文件夹拖进 New project 的 Upload 页。平台会认出 Node.js Server，启动命令是 `node server.js`。
2. 环境变量加一个 `u`，值是你的 UUID，在终端执行 `uuidgen` 就能生成一个。
3. 起个项目名，部署。

别的平台只要能跑 `npm start`、给 HTTPS 域名、支持 WebSocket，做法一样。端口读平台注入的 `PORT`，没有就用 3000。

## 订阅

先用浏览器打开 `https://<域名>/<UUID>`，页面上会列出下面三条地址：

- `https://<域名>/<UUID>/sub`：base64，v2rayN、Shadowrocket 用
- 后面加 `?target=clash`：Clash Verge、FlClash 这类 mihomo 客户端用，带「自动选择」分组
- 后面加 `?target=singbox`：sing-box 用

节点路径是 `/?ed=2048`，开了 early data。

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
| `dkby` | 默认 `yes`。填 `no` 会多出 80 这类明文端口的节点 |
| `yxby` | 填 `yes` 关掉优选，只留原生地址 |
| `SUB_HOST` | 订阅里写的域名，默认从请求头里取 |
| `WS_PATH` | WebSocket 路径，默认 `/` |
| `HY2_ENABLED` | 填 `yes` 启用 Hysteria2 入站节点，默认关 |
| `HY2_PORT` | HY2 UDP 端口，默认 `8443` |
| `HY2_PASSWORD` | HY2 密码，默认使用 UUID |
| `HY2_HOST` | 订阅里的 HY2 服务地址，默认使用请求域名 |
| `HY2_INSECURE` | 订阅里是否允许自签名证书，默认 `yes` |
| `HY2_CERT` `HY2_KEY` | 可选，指定正式 TLS 证书和私钥；不填则自动生成临时自签名证书 |
| `HY2_BINARY` | 可选，指定 Hysteria2 可执行文件路径 |
| `HY2_DOWNLOAD_URL` | 可选，指定二进制下载地址 |
| `HY2_AUTO_DOWNLOAD` | 找不到二进制时是否自动下载，默认 `yes` |

别用 `HOST` 这个名字。Enzonic 会把它设成监听地址 `0.0.0.0`，自己加同名变量也盖不住。我第一次就是这样拿到一份全是 `0.0.0.0` 的订阅。

## 测过什么

2026-12-07 部署在 Enzonic Deploy 免费档上，从一台日本 VPS 用 sing-box 1.14.8 拉订阅，每个节点单独测 `generate_204`，39 个 TLS 节点全通。当时明文节点也开着，加上它们一共 78 个，也全通。

出口是美国俄勒冈的 OVH，单线程下 50MB 大约 5MB/s。

Clash 格式只用 mihomo 1.19.34 做过配置检查，没真跑流量。v2rayN、Shadowrocket 没测。

## 已知限制

- UDP 只转发 53 端口的 DNS，别的 UDP 不转发。
- 2026 年 12 月部署时，Enzonic 免费档每月 150GB 流量。闲置多久会被停、冷启动要多久，还没测。
- 2026 年 12 月看 Enzonic 的 [服务条款](https://enzonic.com/terms)，里面写着允许跑代理，但免费机器不许装哪吒探针，也不许把程序改个名字藏起来。
- 换别的平台，先去看它的条款允不允许跑代理。

## 许可

优选和订阅部分移植自 [cfnew-panel](https://github.com/byJoey/cfnew-panel)，许可证跟它一样，见 [LICENSE](LICENSE)。
