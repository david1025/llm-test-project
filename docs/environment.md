# 测试环境与数据边界

目前覆盖 WorkBuddy、豆包共享网页以及 ChatGPT 生成的本地 HTML/项目，但具体客户端与硬件须以逐条 run.json 为准；未知为 null。原始生成环境与验证环境分开。

2026-12-23 仓库独立核验：Node.js/Python 标准库云端运行，1200步固定0.25秒，实际用时随设备而变，不作为模型生成速度排名。DeepSeek记录包含1200个步末帧，Kimi/GPT包含1201帧（含初始）。WebGL视觉验收必须使用支持硬件/软件WebGL的同一浏览器；尚未验证不标通过。

沉淀 MP4 等大文件采用经授权的 GitHub Releases/对象存储，当前 public_url=null 即未上传，不能伪造下载链接。
