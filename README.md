# 提示词剪贴板

在 Orca 侧栏新增、编辑、搜索、收藏和复制提示词。提示词保存于插件自己的本地存储。

搜索框下方的图标可切换卡片和列表视图，悬停可查看名称。语言下拉可选择 English 或中文。首次打开时识别系统语言，缺少对应翻译时使用 English。插件会记住手动选择的语言和视图。

- 原生 Chat：点「复制」，再到 Chat 输入区粘贴。
- 「填入当前 Agent」直接填入当前选中的空闲 Codex、Claude 或 Antigravity 终端。「填入指定 Agent」按工作区和主机列出本机与已配对主机上这三种 Agent 的空闲终端。两个入口都只填入草稿，由你确认后提交。
- Orca 的终端布局有多个分栏组时，请用「填入指定 Agent」明确选中目标。
- 其他终端 Agent、运行中的 Agent 和含终端控制字符的提示词可用复制粘贴。

需要 Orca 1.4.293 或以上版本。安装时，Orca 会列出侧栏、插件存储、读取工作区和 Agent、写入终端的权限，请在确认后启用。

```sh
orca plugin install hygeia1992/orca-prompt-clipboard@v0.1.2
```

本地开发时，可用以下命令检查并加载插件目录。

```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin dev load . --json
orca plugin open local.prompt-clipboard --panel prompt-clipboard --json
```
