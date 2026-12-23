# 涡旋
使用 Chrome 或 Edge 直接打开 Domino.html。起点在左侧高台。右击或 Shift + 左击可在开始前移除骨牌，重置会恢复完整路线。跟随模式按实测倾倒进度选取镜头目标，手动拖动或缩放会退出跟随。

## 从源码构建
在本目录执行以下命令，使用 Node.js 22 和 npm。
```
npm ci
mkdir -p ../outputs
sh pack
```
app.js 负责画面和交互，sim.js 定义路线、刚体和铰链。page 是 HTML 外壳。打包结果在 ../outputs/Domino.html。

## 物理复测
```
node_modules/.bin/esbuild verify.js --bundle --platform=node --format=esm --outfile=verify.mjs
node verify.mjs
node verify.mjs 4
```
命令行可传一个或多个从 0 起算的移除编号。每步为 1/120 秒。以骨牌本地竖轴与世界竖轴夹角超过约 50.2° 为倒下。最后一次新增倾倒后继续计算 5 秒，复核最终倾角。网页在连续 3 秒没有新增倾倒时自动暂停。
