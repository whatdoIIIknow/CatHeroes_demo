猫咪英雄demo —— 独立静态版

直接双击 index.html 即可游玩（无需 Node、无需本地服务器、无需联网）。
如果某些浏览器仍限制 file:// 的本地脚本，请用任意静态服务器托管本目录，
或在源项目根目录运行 node tools/serve.mjs 后访问 http://127.0.0.1:4173/。

部署到 GitHub Pages：把整个 dist 目录的内容发布到仓库的 Pages 分支（或使用
仓库自带的 .github/workflows/deploy.yml 自动构建发布），公网访问地址为
https://<用户名>.github.io/<仓库名>/，无需后端、无需环境变量。

开始界面只保留“开始游戏”按钮；本 demo 不再提供退出游戏按钮或退出页。
规则、数值与测试见源项目 README.md。