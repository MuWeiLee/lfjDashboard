# 宏观流动性看板（看板01）

## 运行方式
需要先安装 Node.js（v18+）。

Windows：双击 `启动.bat`，或在本目录执行：

```
node serve.mjs
```

然后浏览器打开：http://localhost:8899

（默认端口 8899，可用环境变量 PORT 修改，如 `set PORT=9000 && node serve.mjs`）

## 刷新数据
页面右上角有「⟳ 刷新数据」按钮。点击后服务端会调用 Wind 重新拉取宏观/周期/美国数据并写回 `data/board_data.json`，完成后页面自动重载。

> 刷新依赖本机的 Wind MCP 取数环境（wind-mcp-skill）。若仅浏览、无需刷新最新数据，可直接查看现有数据。

## 目录结构
```
看板01_宏观流动性.html   页面
assets/style.css         样式
assets/common.js         共享组件库
data/board_data.json     数据
serve.mjs                静态服务 + /api/refresh 接口
refresh.mjs              Wind 取数刷新脚本
启动.bat                 Windows 一键启动
```
