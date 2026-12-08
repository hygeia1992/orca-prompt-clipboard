const en = {
  plugin: 'Prompt Clipboard',
  search: 'Search prompts',
  add: 'Add',
  favoritesOnly: 'Favorites only',
  view: 'Prompt view',
  cards: 'Card view',
  list: 'List view',
  loading: 'Loading prompts…',
  addPrompt: 'Add prompt',
  editPrompt: 'Edit prompt',
  title: 'Title',
  prompt: 'Prompt',
  save: 'Save',
  cancel: 'Cancel',
  selectAgent: 'Select a terminal agent',
  terminalAgent: 'Terminal agent',
  fillDraft: 'Fill draft',
  confirmDelete: 'Delete prompt',
  prompts: 'Prompts',
  supportedAgents: 'Draft filling currently supports Codex, Claude, and Antigravity terminals only.',
  copy: 'Copy',
  current: 'Fill current agent',
  specified: 'Choose an agent',
  edit: 'Edit',
  delete: 'Delete',
  noMatch: 'No matching prompts.',
  empty: 'Select Add to save your first prompt.',
  favorite: 'Add to favorites',
  unfavorite: 'Remove from favorites',
  copied: 'Copied. Paste into Chat or a terminal.',
  filled: 'Draft filled. Review it in the terminal before submitting.',
  findingAgents: 'Finding agents across workspaces…',
  incomplete: 'Some workspaces are temporarily unavailable.',
  noAgentsIncomplete: 'No available Codex, Claude, or Antigravity terminals found. Some workspaces are temporarily unavailable.',
  noAgents: 'No idle Codex, Claude, or Antigravity terminals found. You can copy and paste the prompt.',
  choose: 'Select an agent',
  local: 'This device',
  language: 'Language',
  languageSaveFailed: 'Language switched, but the preference could not be saved.',
  viewSaveFailed: 'View switched, but the preference could not be saved.',
  saved: 'Saved.',
  deleted: 'Deleted.',
  deletePrompt: 'Delete “{title}”?'
}

const zh: Record<keyof typeof en, string> = {
  plugin: '提示词剪贴板',
  search: '搜索提示词',
  add: '新增',
  favoritesOnly: '仅看收藏',
  view: '提示词展示方式',
  cards: '卡片视图',
  list: '列表视图',
  loading: '正在读取提示词…',
  addPrompt: '新增提示词',
  editPrompt: '编辑提示词',
  title: '标题',
  prompt: '提示词',
  save: '保存',
  cancel: '取消',
  selectAgent: '选择终端 Agent',
  terminalAgent: '终端 Agent',
  fillDraft: '填入草稿',
  confirmDelete: '确认删除',
  prompts: '提示词列表',
  supportedAgents: '草稿填入目前仅支持 Codex、Claude 和 Antigravity 终端。',
  copy: '复制',
  current: '填入当前 Agent',
  specified: '填入指定 Agent',
  edit: '编辑',
  delete: '删除',
  noMatch: '没有匹配的提示词。',
  empty: '点击「新增」保存第一条提示词。',
  favorite: '收藏',
  unfavorite: '取消收藏',
  copied: '已复制，可粘贴到 Chat 或终端。',
  filled: '已填入终端草稿。请到终端确认后提交。',
  findingAgents: '正在查找各工作区的 Agent…',
  incomplete: '部分工作区暂时无法列出。',
  noAgentsIncomplete: '未找到可填入的 Codex、Claude 或 Antigravity 终端，部分工作区暂时无法列出。',
  noAgents: '未找到空闲的 Codex、Claude 或 Antigravity 终端。可复制后手动粘贴。',
  choose: '请选择',
  local: '本机',
  language: '语言',
  languageSaveFailed: '语言已切换，无法保存语言偏好。',
  viewSaveFailed: '视图已切换，无法保存视图偏好。',
  saved: '已保存。',
  deleted: '已删除。',
  deletePrompt: '删除「{title}」？'
}

const errorTranslations = new Map([
  ['提示词库无法读取。', 'The prompt library could not be read.'],
  ['请填写标题和提示词。', 'Enter a title and a prompt.'],
  ['请输入 120 字以内的标题和 16000 字以内的提示词。', 'Use up to 120 characters for the title and 16,000 for the prompt.'],
  ['这条提示词已被删除。', 'This prompt has been deleted.'],
  ['未知的提示词操作。', 'Unknown prompt action.'],
  ['提示词含制表符或终端控制字符，请复制后手动粘贴。', 'This prompt contains tabs or terminal control characters. Copy and paste it manually.'],
  ['当前没有打开的工作区。', 'No workspace is open.'],
  ['当前终端没有可填入的空闲 Agent。请使用「填入指定 Agent」或复制。', 'No supported idle agent in the current terminal. Choose an agent or copy the prompt.'],
  ['终端未接受草稿，请复制后手动粘贴。', 'The terminal did not accept the draft. Copy and paste it manually.'],
  ['无法读取 Orca 的 Agent 列表。', 'Could not read the Orca agent list.'],
  ['无法连接所选 Orca 工作区，请重新选择。', 'Could not connect to the selected Orca workspace. Choose again.'],
  ['终端已关闭或 Agent 状态已变化，请重新选择。', 'The terminal closed or the agent state changed. Choose again.'],
  ['无法确认草稿是否已填入，请先检查目标终端。', 'Could not confirm that the draft was filled. Check the target terminal first.']
])

export type Message = keyof typeof en

export function localize(locale: string): {
  language: 'zh-CN' | 'en'
  messages: Record<Message, string>
  error(message: string): string
} {
  const chinese = /^zh(?:-|$)/i.test(locale)
  return {
    language: chinese ? 'zh-CN' : 'en',
    messages: chinese ? zh : en,
    error(message: string): string {
      if (chinese) return message
      for (const [original, translated] of errorTranslations) {
        if (message.includes(original)) return translated
      }
      return message
    }
  }
}
