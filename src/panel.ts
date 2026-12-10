import { RequestFailure, type Change, type DraftRequest, type Prompt, type RequestResult, type SpecifiedTarget } from './protocol'
import { localize, type Message } from './i18n'

const search = document.querySelector<HTMLInputElement>('#search')!
const favorites = document.querySelector<HTMLInputElement>('#favorites')!
const add = document.querySelector<HTMLButtonElement>('#add')!
const status = document.querySelector<HTMLParagraphElement>('#status')!
const list = document.querySelector<HTMLElement>('#prompts')!
const viewButtons = document.querySelectorAll<HTMLButtonElement>('#view-switch button')
const language = document.querySelector<HTMLSelectElement>('#language')!
const template = document.querySelector<HTMLTemplateElement>('#card')!
const editor = document.querySelector<HTMLFormElement>('#editor')!
const title = document.querySelector<HTMLInputElement>('#title')!
const text = document.querySelector<HTMLTextAreaElement>('#text')!
const picker = document.querySelector<HTMLFormElement>('#picker')!
const agent = document.querySelector<HTMLSelectElement>('#agent')!
const fillDraft = document.querySelector<HTMLButtonElement>('#fill-draft')!
const remove = document.querySelector<HTMLFormElement>('#remove')!
const systemLanguage = localize(orca.locale || navigator.language).language
let locale = localize(systemLanguage)
let m = locale.messages

let prompts: Prompt[] = []
let editingId: string | null = null
let choosing: { id: string; targets: SpecifiedTarget[] } | null = null
let removingId: string | null = null
let busy = false
let loaded = false
let viewWrite = Promise.resolve()
let languageWrite = Promise.resolve()
let notice: { message: Message } | null = { message: 'loading' }

const VIEW_KEY = 'prompt-view'
const LANGUAGE_KEY = 'prompt-language'
type View = 'cards' | 'list'
type Language = 'zh-CN' | 'en'

function applyLanguage(preference: Language): void {
  locale = localize(preference)
  m = locale.messages
  document.documentElement.lang = locale.language
  document.title = m.plugin
  language.value = preference
  for (const root of [document, template.content]) {
    for (const element of root.querySelectorAll<HTMLElement>('[data-text]')) {
      element.textContent = m[element.dataset.text as Message]
    }
    for (const element of root.querySelectorAll<HTMLElement>('[data-label]')) {
      element.setAttribute('aria-label', m[element.dataset.label as Message])
    }
  }
  search.placeholder = m.search
  for (const button of viewButtons) {
    const label = button.dataset.view === 'list' ? m.list : m.cards
    button.setAttribute('aria-label', label)
    button.dataset.tooltip = label
  }
  document.querySelector('#editor-heading')!.textContent = editingId === null ? m.addPrompt : m.editPrompt
  const removing = prompts.find(({ id }) => id === removingId)
  if (removing) document.querySelector('#remove-heading')!.textContent = m.deletePrompt.replace('{title}', () => removing.title)
  const placeholder = agent.querySelector('option[value=""]')
  if (placeholder) placeholder.textContent = m.choose
  for (const group of agent.querySelectorAll<HTMLOptGroupElement>('optgroup[data-local-workspace]')) {
    group.label = group.dataset.localWorkspace + ' · ' + m.local
  }
  showNotice(notice)
  render()
}

function showNotice(next: typeof notice): void {
  notice = next
  status.textContent = next ? m[next.message] : ''
}

function showView(view: View): void {
  list.dataset.view = view
  for (const button of viewButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view))
  }
}

function render(): void {
  const query = search.value.trim().toLowerCase()
  const visible = prompts.filter((prompt) =>
    (!favorites.checked || prompt.favorite) &&
    (prompt.title.toLowerCase().includes(query) || prompt.text.toLowerCase().includes(query))
  ).sort((a, b) => Number(b.favorite) - Number(a.favorite))

  list.replaceChildren()
  if (loaded && !visible.length) {
    const empty = document.createElement('p')
    empty.textContent = query || favorites.checked ? m.noMatch : m.empty
    list.append(empty)
  }
  for (const prompt of visible) {
    const card = template.content.cloneNode(true) as DocumentFragment
    card.querySelector('h2')!.textContent = prompt.title
    card.querySelector('.preview')!.textContent = prompt.text
    const favorite = card.querySelector<HTMLButtonElement>('[data-action="favorite"]')!
    favorite.textContent = prompt.favorite ? '★' : '☆'
    favorite.setAttribute('aria-label', prompt.favorite ? m.unfavorite : m.favorite)
    favorite.setAttribute('aria-pressed', String(prompt.favorite))
    for (const button of card.querySelectorAll<HTMLButtonElement>('button')) {
      button.dataset.id = prompt.id
    }
    list.append(card)
  }
}

function openEditor(prompt?: Prompt): void {
  picker.hidden = true
  editingId = prompt?.id ?? null
  document.querySelector('#editor-heading')!.textContent = prompt ? m.editPrompt : m.addPrompt
  title.value = prompt?.title ?? ''
  text.value = prompt?.text ?? ''
  editor.hidden = false
  title.focus()
}

async function run(action: () => Promise<void>): Promise<void> {
  if (busy) return
  busy = true
  showNotice(null)
  try {
    await action()
  } catch (error) {
    if (error instanceof RequestFailure) {
      showNotice({ message: error.code })
    } else {
      console.error(error)
      showNotice({ message: 'unexpectedError' })
    }
  } finally {
    busy = false
  }
}

function unwrap<T>(result: RequestResult<T>): T {
  if (!result.ok) throw new RequestFailure(result.error)
  return result.value
}

async function change(input: Change): Promise<void> {
  prompts = unwrap(await orca.plugin.request('prompts.change', input))
  render()
}

async function copy(prompt: Prompt): Promise<void> {
  // The synchronous copy runs during the person's click, including in isolated frames.
  const field = document.createElement('textarea')
  field.value = prompt.text
  field.readOnly = true
  field.style.position = 'fixed'
  field.style.opacity = '0'
  const focused = document.activeElement
  document.body.append(field)
  field.focus({ preventScroll: true })
  field.select()
  let copied: boolean
  try {
    copied = document.execCommand('copy')
  } finally {
    field.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
  if (!copied) await navigator.clipboard.writeText(prompt.text)
  showNotice({ message: 'copied' })
}

async function fill(request: DraftRequest): Promise<void> {
  const { target } = unwrap(await orca.plugin.request('draft.fill', request, { timeoutMs: 30000 }))
  picker.hidden = true
  choosing = null
  showNotice({ message: 'filled' })
  if (target) status.textContent += ' → ' + target
}

async function fillCurrent(prompt: Prompt): Promise<void> {
  // Drop a picker left over from another workspace before deciding anything.
  picker.hidden = true
  choosing = null
  try {
    await fill({ id: prompt.id, mode: 'current' })
  } catch (error) {
    if (!(error instanceof RequestFailure) || error.code !== 'chooseAgent') throw error
    // The host cannot report the focused terminal; fall back to the explicit picker.
    await chooseTarget(prompt, true)
  }
}

async function chooseTarget(prompt: Prompt, currentWorkspace = false): Promise<void> {
  picker.hidden = true
  choosing = null
  showNotice({ message: 'findingAgents' })
  const { options, incomplete } = unwrap(await orca.plugin.request('draft.targets', currentWorkspace ? { currentWorkspace } : undefined, { timeoutMs: 30000 }))
  showNotice(currentWorkspace ? { message: 'chooseAgent' } : incomplete ? { message: 'incomplete' } : null)
  if (!options.length) {
    showNotice({ message: incomplete ? 'noAgentsIncomplete' : 'noAgents' })
    return
  }
  choosing = { id: prompt.id, targets: options }
  const placeholder = document.createElement('option')
  placeholder.textContent = m.choose
  placeholder.value = ''
  placeholder.selected = true
  placeholder.disabled = true
  const groups = new Map<string, HTMLOptGroupElement>()
  options.forEach((target, index) => {
    const key = target.environment + '/' + target.workspaceId
    let group = groups.get(key)
    if (!group) {
      group = document.createElement('optgroup')
      group.label = target.workspace + ' · ' + (target.environment === 'local' ? m.local : target.host)
      if (target.environment === 'local') group.dataset.localWorkspace = target.workspace
      groups.set(key, group)
    }
    const option = document.createElement('option')
    option.textContent = (index + 1) + '. ' + target.label
    option.value = String(index)
    group.append(option)
  })
  agent.replaceChildren(placeholder, ...groups.values())
  agent.value = ''
  fillDraft.disabled = true
  picker.hidden = false
  agent.focus()
}

search.addEventListener('input', render)
favorites.addEventListener('change', render)
language.addEventListener('change', () => {
  const preference = language.value === 'zh-CN' ? 'zh-CN' : 'en'
  applyLanguage(preference)
  languageWrite = languageWrite.then(() => orca.storage.set(LANGUAGE_KEY, preference)).catch(() => {
    showNotice({ message: 'languageSaveFailed' })
  })
})
for (const button of viewButtons) {
  button.addEventListener('click', () => {
    const view = button.dataset.view === 'list' ? 'list' : 'cards'
    if (view === list.dataset.view) return
    showView(view)
    viewWrite = viewWrite.then(() => orca.storage.set(VIEW_KEY, view)).catch(() => {
      showNotice({ message: 'viewSaveFailed' })
    })
  })
}
add.addEventListener('click', () => { if (!busy) openEditor() })
document.querySelector('#cancel-edit')!.addEventListener('click', () => {
  if (!busy) editor.hidden = true
})
document.querySelector('#cancel-pick')!.addEventListener('click', () => {
  if (busy) return
  picker.hidden = true
  choosing = null
})
document.querySelector('#cancel-remove')!.addEventListener('click', () => {
  if (busy) return
  remove.hidden = true
  removingId = null
})

editor.addEventListener('submit', (event) => {
  event.preventDefault()
  void run(async () => {
    await change({ kind: 'save', id: editingId, title: title.value, text: text.value })
    editor.hidden = true
    showNotice({ message: 'saved' })
  })
})

agent.addEventListener('change', () => {
  fillDraft.disabled = !agent.value
})

picker.addEventListener('submit', (event) => {
  event.preventDefault()
  const selection = choosing
  if (!selection || !agent.value) return
  const target = selection.targets[Number(agent.value)]
  if (!target) return
  const { environment, workspaceId, terminalId } = target
  void run(() => fill({ id: selection.id, environment, workspaceId, terminalId, mode: 'specified' }))
})

remove.addEventListener('submit', (event) => {
  event.preventDefault()
  const id = removingId
  if (!id) return
  void run(async () => {
    await change({ kind: 'delete', id })
    if (editingId === id) editor.hidden = true
    if (choosing?.id === id) {
      picker.hidden = true
      choosing = null
    }
    remove.hidden = true
    removingId = null
    showNotice({ message: 'deleted' })
  })
})

list.addEventListener('click', (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>('button[data-action]')
  const prompt = prompts.find((item) => item.id === button?.dataset.id)
  if (!prompt || !button || busy) return
  switch (button.dataset.action) {
    case 'edit': openEditor(prompt); break
    case 'copy': void run(() => copy(prompt)); break
    case 'current': void run(() => fillCurrent(prompt)); break
    case 'specified': void run(() => chooseTarget(prompt)); break
    case 'favorite': void run(() => change({ kind: 'favorite', id: prompt.id })); break
    case 'delete':
      removingId = prompt.id
      document.querySelector('#remove-heading')!.textContent = m.deletePrompt.replace('{title}', () => prompt.title)
      remove.hidden = false
      document.querySelector<HTMLButtonElement>('#cancel-remove')!.focus()
      break
  }
})

orca.plugin.on('prompts.changed', (event) => {
  prompts = event.prompts
  render()
})
applyLanguage(systemLanguage)
void run(async () => {
  showNotice({ message: 'loading' })
  const [view, preferredLanguage] = await Promise.all([
    orca.storage.get(VIEW_KEY).catch(() => null),
    orca.storage.get(LANGUAGE_KEY).catch(() => null)
  ])
  applyLanguage(preferredLanguage === 'zh-CN' || preferredLanguage === 'en' ? preferredLanguage : systemLanguage)
  language.disabled = false
  prompts = unwrap(await orca.plugin.request('prompts.list'))
  showView(view === 'list' ? 'list' : 'cards')
  for (const button of viewButtons) button.disabled = false
  loaded = true
  add.disabled = false
  showNotice(null)
  render()
})
