# 牛来桌宠 · Wplace 版（Chrome/Edge 扩展）

把 [dsh-niulai-pet](https://github.com/whitefirer/dsh-niulai-pet)（MIT）的牛来桌宠做成浏览器扩展，
养在 [wplace.live](https://wplace.live)（Wplace - Paint the world 像素世界涂绘游戏）里：

- **墨水一用就喊**：监听游戏 `/me` 接口的 `charges.count`，发现墨水减少（用量超过阈值）→
  桌宠蹦出来喊「妈~~」（全员广播，与 dsh 插件任务完成庆祝同款行为）；
- **点击偶尔也喊**：点击页面元素时按概率喊一声（默认 20%，可调）；
- 完整桌宠功能：9 皮肤 / 多宠乐园 / 右键菜单 / 拖拽 / 物理碰撞 / 全家福 / 一起飞 /
  自定义角色包（.nlpack.zip 拖入即试玩）/ 语音停喊（喊「牛来」停循环）全部保留。

## 安装

1. 打开 `chrome://extensions`（Edge 是 `edge://extensions`），右上角打开 **开发者模式**；
2. 点 **加载已解压的扩展程序**，选择本目录（解压后的 `niulai-extension` 文件夹，
  里面有 `manifest.json`）；
3. 打开 https://wplace.live 刷新，右下角就出现牛了 🐮。

> **改代码后必须重载扩展**：扩展的 content script 文件是加载扩展时缓存的，
> 修改源码重新构建后要回扩展管理页点「重新加载」（或整个浏览器重启），刷新游戏页才会生效。

## 使用

| 交互 | 效果 |
|---|---|
| 戳一下牛 | 喊一声 + 动作（循环喊在跑时戳 = 停止） |
| 右键牛 | 菜单：声音 / 完成时喊 / 气泡 / 隐藏全部 / 皮肤 / 表演一下 / 全家福 / 自定义包 / 关于… |
| 拖拽牛 | 拎着走，松手坠落+惯性，位置记忆 |
| 左侧按钮列（🔊🎤👁📦🛫👪）| 静音 / 语音停喊 / 隐藏 / 自定义包 / 一起飞 / 全家福 |
| 扩展图标 → 弹窗 | 墨水/点击触发开关、墨水阈值、点击概率、测试喊一声、隐藏左侧按钮列 |

按钮为什么放左侧：wplace 四个角都被游戏控件占了（左上调色板、右上 Log in、
左下透明度/钉、右下帮助、底部 Paint 条），只有左右两条竖直边缘是空的；
按钮列放在 **左侧边缘（x=14，从上往下）**，半透明小按钮不挡游戏；也可以
在弹窗里直接隐藏整列，只用牛的右键菜单。

### 触发规则细节

- **墨水**：注入 fetch 拦截器（页面的 `window.fetch` 包装）捕获 JSON 响应，
  解析路径以 `/me` 结尾的接口 → 取 `charges.count`。首帧只记基线；之后每次
  `减少量 ≥ 阈值`（默认 0.1）就全员喊。已登录游戏自然产生 /me 请求即触发，
  无需任何额外操作。若你也装着 ink-monitor 油猴脚本，它的 `/me` 消息（source
  `ink-monitor`）同样会被识别，双保险。
- **点击**：捕获阶段监听页面 click，排除宠物自身与扩展 UI 层（z-index ≥ 99990），
  按弹窗里的概率触发（6 秒节流由宠物自带，不会连吼）。
- **声音解锁**：浏览器自动播放策略——第一次喊之前先用鼠标点一下页面任意位置激活声音。

## 本地调试

- 控制台对象：`window.__niulaiGame`（`getConfig/setConfig/shout/stats`）。
  隔离世界的统计同时镜像到 `<html>` 的 `data-niulai-stats`、喊叫记录
  `data-niulai-shout`（主世界可直接读）。
- **测试页**：`testpage.html` 本地模拟 /me 消息与点击（需临时把 `manifest.json`
  的 matches 加上 `file:///*` 并到扩展管理页勾选「允许访问文件网址」，
  或起个本地 http 服务把 matches 指向该地址）。
- **冒烟**：`smoke.mjs` 通过 CDP 驱动带扩展的浏览器实测挂载/墨水/点击三条链路
  （用法见文件头注释，需先以 `--remote-debugging-port=9222` 启动浏览器）。

## 重新构建

```sh
npm install
npm run build     # 产出 dist/content.js（iife 单文件，素材 dataurl 内联）
```

构建入口 `src/game-entry.ts` 直接引用上游仓库源码
（`../dsh-niulai-pet/src/client/*`，需与上游仓库同级目录），改动上游后
重新构建即可跟进。

## 已知限制

- **语音停喊的模型引擎不可用**：sherpa-onnx 模型文件由 dsh 宿主的
  `/niulai-kws/` 路由伺服，扩展环境没有该路由，自动回落**模板匹配引擎**
  （喊「牛来」停循环仍可用，只是识别精度略低）。
- 游戏本身有一个 z-index 99999 的浮层；我们的桌宠同为 99999，靠 DOM 顺序
  在其上，实际显示在最顶层（拎起/置顶时更高）。
- 声音/配置持久化走游戏页面的 localStorage（与油猴脚本互不干扰，键名不同）。

## 致谢

桌宠本体与全部素材来自 [whitefirer/dsh-niulai-pet](https://github.com/whitefirer/dsh-niulai-pet)
（MIT License）。本项目仅替换了任务驱动为游戏触发并打包为扩展。