# SceneScore — DND 配乐 Agent

SceneScore 是一个由 Agent 控制 DND/TTRPG 现场配乐的开源项目，目前以 VS Code 扩展运行。DM 只需选中一段剧情，Agent 就会调用 VS Code 已配置的 GPT/Copilot 模型理解场景，再从用户自己的本地声音库中选择音乐、环境音和一次性音效。

Agent 默认不会擅自播放：它先展示建议，让 DM 应用、改选或保持当前。它不需要单独配置 OpenAI API Key，不上传或打包任何音乐，也不会在找不到 VS Code 模型时改用其他服务。产品与开发设计见 `docs/v0.2-development-spec.md`。

## 当前能力

- 选中文本；没有选区时读取光标所在 Markdown 段落；
- 固定携带团成员、队伍目标、故事背景、当前篇章与音乐策略；
- 通过 `vscode.lm.selectChatModels({ vendor: "copilot" })` 使用 VS Code 模型；
- 只允许模型从许可范围匹配的本地音轨 ID 中选择；
- 校验严格 JSON、音轨角色、连续性语义、对白音量和人声限制；
- 音乐库支持多文件导入、文件夹递归扫描、保存前试听、完整字段编辑、搜索和类型筛选；
- 支持情绪、地点、风格标签的词汇归一、自动提示和批量增删；
- Agent 只展示待确认建议，DM 可以应用、换一个本地备选或保持当前；
- Now Playing 提供主音量、总暂停、单轨暂停/音量/锁定/停止；
- 播放器以带 revision 的真实快照回报结果，扩展按请求 ID 提交状态；
- 紧急静音会抢占淡变并立即释放全部声音；
- 不覆盖已有配置，错误会显示具体文件、字段或模型错误码。

0.2 的分阶段状态、已完成项和剩余边界见 `docs/v0.2-development-spec.md`。当前尚未完成 `SceneQuery` + 大型曲库 Top-K 检索、逐轨可用性隔离和完整结构化错误恢复。

## 开发运行

要求：Node.js、npm、VS Code 1.100 或更高版本，以及在 VS Code 中可用的 GitHub Copilot/GPT 模型。

```bash
npm install
npm run check
```

然后在 VS Code 中打开 `scene-score` 文件夹，按 `F5` 启动 Extension Development Host。在新窗口中打开你的战役文件夹，并执行：

1. `SceneScore: 初始化战役配置`；
2. 编辑 `.scene-score/campaign.json`；
3. 执行 `SceneScore: 打开音乐库`，选择音频或扫描文件夹；
4. 在界面中试听、确认类型/标签/许可并保存；
5. 执行 `SceneScore: 校验战役与音乐库`；
6. 在笔记中选择一段剧情，执行 `SceneScore: 为选中剧情配乐`；
7. 在 Agent 建议卡中应用、换一首或保持当前。

首次调用 Copilot 模型时，VS Code 会显示模型访问授权。拒绝授权、配额不足或没有匹配模型时，SceneScore 会停止并报告原因。

可参考 `examples/campaign.json` 和 `examples/music-catalog.json`。示例只描述目录，不包含音频文件。

## 音轨目录约束

- `file` 必须是战役工作区内的相对路径，不能包含 `..`；
- 支持 `mp3`、`wav`、`ogg`、`m4a`、`aac`、`flac`；
- `music` 和 `ambience` 可以循环或单次播放，`stinger` 必须不循环；
- `allowedUses` 可填 `private_session`、`noncommercial_stream`、`commercial_stream`；
- 当前战役 `usageContext` 不在 `allowedUses` 中的音轨不会进入模型上下文；
- 需要署名时，`attributionText` 不能为空。

## 构建与验证

```bash
npm run typecheck
npm test
npm run build
```

仓库不提交 VSIX 或其他打包产物。自动测试不会调用真实语言模型：提示词生成和响应解释使用确定性测试，真实模型请求留给人工冒烟测试。

## 手工冒烟测试

- 首次模型访问会由一次明确的命令触发，并出现 VS Code 授权；
- “酒馆对话”到“继续对话”应倾向 `keep`，而不是重复换歌；
- “追逐开始”可以 `crossfade`，并保留仍适用的雨声；
- Agent 建议出现后不应自动发声；依次验证“换一首”“保持当前”和“应用建议”；
- 播放后验证主音量、总暂停、单轨音量、锁定和单轨停止；
- 目录外 ID、许可不匹配 ID、错误 role、Markdown 代码围栏都会被拒绝；
- 关闭播放器会停止声音并清空扩展内播放状态；
- 在 30 秒淡变期间点击“紧急静音”，应在 0.5 秒内停止所有声音。

## 项目结构

```text
src/                 扩展入口、面板连接器、配置与纯领域逻辑
webview/player.ts    本地多轨播放器与现场控制台
webview/library.ts   音乐库编辑、试听、搜索与批量标签
test/                不调用模型的确定性行为测试
examples/            战役与音乐目录示例
dist/                esbuild 输出
```

本项目使用 MIT License。音频文件的权利不由本项目许可证覆盖，使用者必须分别确认其来源和使用许可。
