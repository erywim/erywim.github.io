/**
 * 勇者档案结构化编辑器（技能 / 冒险历程 / 状态效果 / 联系方式）+ 实时预览。
 *
 * 数据流：编辑器把结构化值维护在 DOM 控件里，`getEditorValue()` 在保存或刷新预览时
 * 现场读回，不再让管理员手写 JSON。技能标签用原生 HTML5 拖拽：可在不同技能类别间
 * 移动排序，拖进「回收站」或点 × 删除，双击可改名。
 */
import { el, esc, pixelIcon } from './admin-dom'

/** 结构化编辑器根节点（挂在 [data-json-editor] 上）。 */
export interface JsonEditor extends HTMLElement {
  getEditorValue?: () => unknown
  /** 返回错误文案：保存前做一次本地校验，避免白跑一趟服务端。 */
  validateEditor?: () => string | null
}

interface HeroSkill {
  title: string
  chips: string[]
}

interface HeroTimelineEntry {
  date: string
  title: string
  desc: string
}

interface HeroBuff {
  icon: string
  name: string
  kind: string
  width: number
  val: string
}

interface HeroContact {
  icon: string
  label: string
  value: string
  href: string
}

const BUFF_ICONS = [
  { id: 'coffee', label: '咖啡', sprite: 'pix-buff-coffee' },
  { id: 'moon', label: '月亮', sprite: 'pix-buff-moon' },
  { id: 'wrench', label: '扳手', sprite: 'pix-buff-wrench' }
] as const
const BUFF_KINDS = [
  { id: 'good', label: '增益' },
  { id: 'bad', label: '减益' },
  { id: 'doing', label: '进行中' }
] as const
const CONTACT_ICONS = [
  { id: 'github', label: 'GitHub', sprite: 'pix-contact-github' },
  { id: 'mail', label: '邮箱', sprite: 'pix-contact-mail' },
  { id: 'rss', label: 'RSS', sprite: 'pix-contact-rss' },
  { id: 'mug', label: '伙伴酒馆', sprite: 'pix-contact-mug' }
] as const

/* —— 通用小部件 —— */

function editorHead(hint: string): { head: HTMLElement; count: HTMLElement } {
  const count = el('span', { class: 'adm-je-count' })
  const head = el(
    'div',
    { class: 'adm-je-head' },
    el('span', { class: 'adm-je-hint' }, hint),
    count
  )
  return { head, count }
}

function actionBtn(
  label: string,
  title: string,
  extraClass: string,
  onClick: () => void
): HTMLButtonElement {
  const btn = el(
    'button',
    { type: 'button', class: `adm-je-btn ${extraClass}`, title, 'aria-label': title },
    label
  )
  btn.addEventListener('click', onClick)
  return btn
}

/** 首/末项的 ↑ ↓ 置灰，避免点了没反应。 */
function syncMoveButtons(container: HTMLElement, selector: string): void {
  const items = [...container.querySelectorAll<HTMLElement>(selector)]
  items.forEach((item, i) => {
    const up = item.querySelector<HTMLButtonElement>('.adm-je-up')
    const down = item.querySelector<HTMLButtonElement>('.adm-je-down')
    if (up) up.disabled = i === 0
    if (down) down.disabled = i === items.length - 1
  })
}

function moveItem(container: HTMLElement, item: HTMLElement, selector: string, dir: -1 | 1): void {
  const items = [...container.querySelectorAll<HTMLElement>(selector)]
  const i = items.indexOf(item)
  const j = i + dir
  if (i < 0 || j < 0 || j >= items.length) return
  if (dir < 0) container.insertBefore(item, items[j])
  else container.insertBefore(items[j], item)
}

function labelWrap(text: string, control: HTMLElement, extraClass = ''): HTMLElement {
  return el('label', { class: `adm-je-label ${extraClass}`.trim() }, el('span', {}, text), control)
}

function addButton(text: string, onClick: () => void): HTMLButtonElement {
  const btn = el('button', { type: 'button', class: 'adm-je-add' }, text)
  btn.addEventListener('click', onClick)
  return btn
}

function jumpTo(target: HTMLElement | null | undefined): void {
  target?.focus()
  target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

/* —— 技能：拖拽标签板 —— */

export function skillsEditorBlock(value: unknown): HTMLElement {
  const initial: HeroSkill[] = Array.isArray(value)
    ? (value as { title?: unknown; chips?: unknown }[]).map((s) => ({
        title: typeof s?.title === 'string' ? s.title : '',
        chips: Array.isArray(s?.chips)
          ? s.chips.filter((c): c is string => typeof c === 'string')
          : []
      }))
    : []

  const root = el('div', { class: 'adm-json-editor adm-skillz', 'data-json-editor': '' })
  const { head, count } = editorHead(
    '拖动标签可在不同技能类别间移动、排序；拖到下方「回收站」删除；双击标签可改名。'
  )
  const grid = el('div', { class: 'adm-skillz-grid' })
  const trash = el('div', { class: 'adm-skillz-trash' }, '🗑 松开删除标签')
  // 槽位始终占高，拖动时回收站浮到视口底部（不引起列表跳动）
  const trashSlot = el('div', { class: 'adm-skillz-trash-slot' }, trash)
  const foot = el('div', { class: 'adm-je-foot' })
  root.append(head, grid, trashSlot, foot)

  let dragChip: HTMLElement | null = null
  let dragMoved = false

  const refreshMeta = (): void => {
    const cards = grid.querySelectorAll('.adm-skill-card').length
    const chips = grid.querySelectorAll('.adm-skill-tag').length
    count.textContent = cards > 0 ? `${cards} 个类别 · ${chips} 个标签` : ''
    syncMoveButtons(grid, '.adm-skill-card')
  }

  const notify = (): void => {
    refreshMeta()
    root.dispatchEvent(new CustomEvent('adm-field-change', { bubbles: true }))
  }

  /** 双击标签改文案：就地换成输入框，回车/失焦保存，Esc 放弃。 */
  const editChip = (chip: HTMLElement): void => {
    if (chip.classList.contains('is-editing')) return
    const oldText = chip.dataset.tag ?? ''
    const textEl = chip.querySelector<HTMLElement>('.adm-skill-tag-tx')
    const delBtn = chip.querySelector<HTMLElement>('.adm-skill-tag-x')
    if (!textEl || !delBtn) return

    chip.classList.add('is-editing')
    chip.draggable = false
    textEl.hidden = true
    delBtn.hidden = true
    const input = el('input', {
      type: 'text',
      class: 'adm-skill-tag-input',
      value: oldText,
      maxlength: '80'
    })
    chip.prepend(input)
    input.focus()
    input.select()

    let done = false
    const finish = (save: boolean): void => {
      if (done) return
      done = true
      const text = input.value.trim()
      input.remove()
      textEl.hidden = false
      delBtn.hidden = false
      chip.classList.remove('is-editing')
      chip.draggable = true
      if (save && text !== oldText) {
        if (text) {
          chip.dataset.tag = text
          textEl.textContent = text
        } else {
          chip.remove()
        }
        notify()
      }
    }
    input.addEventListener('keydown', (ev) => {
      // 中文输入法选词的回车不算确认
      if (ev.isComposing) return
      if (ev.key === 'Enter') {
        ev.preventDefault()
        finish(true)
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        finish(false)
      }
    })
    input.addEventListener('blur', () => finish(true))
  }

  const makeChip = (text: string): HTMLElement => {
    const chip = el('span', {
      class: 'adm-skill-tag',
      draggable: 'true',
      title: '拖动移动 · 双击改名'
    })
    chip.dataset.tag = text
    const textEl = el('span', { class: 'adm-skill-tag-tx' }, text)
    const delBtn = el(
      'button',
      {
        type: 'button',
        class: 'adm-skill-tag-x',
        title: '删除标签',
        'aria-label': `删除标签 ${text}`
      },
      '×'
    )
    delBtn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      chip.remove()
      notify()
    })
    chip.addEventListener('dblclick', () => editChip(chip))
    chip.append(textEl, delBtn)
    return chip
  }

  /** 类别底部「＋ 标签」：就地出现输入框，支持一次输入多个（逗号分隔），同类去重。 */
  const openTagInput = (tags: HTMLElement): void => {
    if (tags.querySelector('.adm-skill-tag-input-wrap')) return
    const wrap = el('span', { class: 'adm-skill-tag-input-wrap' })
    const input = el('input', {
      type: 'text',
      class: 'adm-skill-tag-input',
      placeholder: '标签名，回车确认'
    })
    wrap.append(input)
    tags.append(wrap)
    input.focus()

    let done = false
    const finish = (save: boolean): void => {
      if (done) return
      done = true
      const parts = input.value
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean)
      wrap.remove()
      if (!save || parts.length === 0) return
      for (const part of parts) {
        const exists = [...tags.querySelectorAll<HTMLElement>('.adm-skill-tag')].some(
          (c) => (c.dataset.tag ?? '').toLowerCase() === part.toLowerCase()
        )
        if (!exists) tags.append(makeChip(part))
      }
      notify()
    }
    input.addEventListener('keydown', (ev) => {
      // 中文输入法选词的回车不算确认
      if (ev.isComposing) return
      if (ev.key === 'Enter') {
        ev.preventDefault()
        finish(true)
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        finish(false)
      }
    })
    input.addEventListener('blur', () => finish(true))
  }

  const makeCard = (skill: HeroSkill): HTMLElement => {
    const card = el('section', { class: 'adm-skill-card' })
    const titleInput = el('input', {
      type: 'text',
      class: 'adm-skill-title',
      value: skill.title,
      maxlength: '60',
      placeholder: '技能类别名称（如：Agent 应用框架）',
      'aria-label': '技能类别名称'
    })
    titleInput.addEventListener('input', () => {
      titleInput.classList.remove('is-invalid')
      notify()
    })
    const headRow = el(
      'div',
      { class: 'adm-skill-card-head' },
      titleInput,
      el(
        'div',
        { class: 'adm-je-row-actions' },
        actionBtn('↑', '上移类别', 'adm-je-up', () => {
          moveItem(grid, card, '.adm-skill-card', -1)
          notify()
        }),
        actionBtn('↓', '下移类别', 'adm-je-down', () => {
          moveItem(grid, card, '.adm-skill-card', 1)
          notify()
        }),
        actionBtn('✕', '删除类别', 'adm-je-del', () => {
          card.remove()
          notify()
        })
      )
    )

    const tags = el('div', { class: 'adm-skill-tags' })
    for (const chip of skill.chips) tags.append(makeChip(chip))
    const addTag = el('button', { type: 'button', class: 'adm-je-add-ghost' }, '＋ 标签')
    addTag.addEventListener('click', () => openTagInput(tags))
    card.append(headRow, tags, addTag)
    return card
  }

  /* —— HTML5 拖拽：标签跨类别移动 + 回收站删除 —— */
  const clearDropMarks = (): void => {
    grid.querySelectorAll('.is-drop').forEach((n) => n.classList.remove('is-drop'))
    trash.classList.remove('is-over')
  }

  const endDrag = (): void => {
    const moved = dragMoved
    dragMoved = false
    if (dragChip) dragChip.classList.remove('is-dragging')
    dragChip = null
    root.classList.remove('is-dragging')
    clearDropMarks()
    // 拖动过程中的排序会即时改变 DOM；结束时统一刷新计数/预览
    if (moved) notify()
  }

  /** 根据指针位置计算插入锚点：先按行（y），同一行再按左半边（x）。 */
  const chipAnchor = (zone: HTMLElement, x: number, y: number): HTMLElement | null => {
    const chips = [...zone.querySelectorAll<HTMLElement>(':scope > .adm-skill-tag')].filter(
      (c) => c !== dragChip
    )
    for (const chip of chips) {
      const rect = chip.getBoundingClientRect()
      if (y < rect.top + rect.height / 2) return chip
      if (y <= rect.bottom && x < rect.left + rect.width / 2) return chip
    }
    return null
  }

  grid.addEventListener('dragstart', (ev) => {
    const chip = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.adm-skill-tag')
    if (!chip || !grid.contains(chip)) return
    dragChip = chip
    dragMoved = false
    chip.classList.add('is-dragging')
    root.classList.add('is-dragging')
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move'
      ev.dataTransfer.setData('text/plain', chip.dataset.tag ?? '')
    }
  })

  grid.addEventListener('dragend', endDrag)

  /** 让类别卡片成为合法放置目标（dragenter 也要放行，部分浏览器只在 enter 时判定可放性）。 */
  const allowCardDrop = (ev: DragEvent): HTMLElement | null => {
    if (!dragChip) return null
    const card = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.adm-skill-card')
    if (!card) return null
    ev.preventDefault()
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
    return card
  }

  grid.addEventListener('dragenter', allowCardDrop)

  grid.addEventListener('dragover', (ev) => {
    const card = allowCardDrop(ev)
    if (!card || !dragChip) return
    grid.querySelectorAll<HTMLElement>('.adm-skill-card.is-drop').forEach((n) => {
      if (n !== card) n.classList.remove('is-drop')
    })
    card.classList.add('is-drop')
    const tags = card.querySelector<HTMLElement>('.adm-skill-tags')
    if (!tags) return
    const anchor = chipAnchor(tags, ev.clientX, ev.clientY)
    if (anchor) {
      if (anchor !== dragChip) {
        tags.insertBefore(dragChip, anchor)
        dragMoved = true
      }
    } else if (tags.lastElementChild !== dragChip) {
      tags.append(dragChip)
      dragMoved = true
    }
  })

  grid.addEventListener('dragleave', (ev) => {
    const card = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.adm-skill-card')
    if (card && !card.contains(ev.relatedTarget as Node | null)) card.classList.remove('is-drop')
  })

  grid.addEventListener('drop', (ev) => {
    if (!dragChip) return
    const card = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.adm-skill-card')
    if (!card) return
    ev.preventDefault()
    endDrag()
  })

  /** 回收站同样是放置目标；拖动中它浮在视口底部。 */
  const allowTrashHover = (ev: DragEvent): void => {
    if (!dragChip) return
    if (!(ev.target as HTMLElement | null)?.closest('.adm-skillz-trash')) return
    ev.preventDefault()
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move'
    trash.classList.add('is-over')
  }
  root.addEventListener('dragenter', allowTrashHover)
  root.addEventListener('dragover', allowTrashHover)

  trash.addEventListener('dragleave', (ev) => {
    if (!trash.contains(ev.relatedTarget as Node | null)) trash.classList.remove('is-over')
  })

  trash.addEventListener('drop', (ev) => {
    if (!dragChip) return
    ev.preventDefault()
    dragMoved = true
    const chip = dragChip
    dragChip = null
    chip.remove()
    endDrag()
  })

  grid.addEventListener('click', (ev) => {
    // 点类别里的空白区域聚焦名称，减少一次点击
    const tags = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.adm-skill-tags')
    const card = tags?.closest<HTMLElement>('.adm-skill-card')
    if (tags && card && ev.target === tags)
      card.querySelector<HTMLInputElement>('.adm-skill-title')?.focus()
  })

  const addCard = (skill: HeroSkill, focus = false): void => {
    const card = makeCard(skill)
    grid.append(card)
    notify()
    if (focus) jumpTo(card.querySelector<HTMLInputElement>('.adm-skill-title'))
  }

  foot.append(addButton('＋ 新增技能类别', () => addCard({ title: '', chips: [] }, true)))

  if (initial.length === 0) grid.append(makeCard({ title: '', chips: [] }))
  else initial.forEach((skill) => grid.append(makeCard(skill)))
  refreshMeta()

  const getValue = (): HeroSkill[] =>
    [...grid.querySelectorAll<HTMLElement>('.adm-skill-card')]
      .map((card) => ({
        title: (card.querySelector<HTMLInputElement>('.adm-skill-title')?.value ?? '').trim(),
        chips: [...card.querySelectorAll<HTMLElement>('.adm-skill-tag')].map(
          (chip) => chip.dataset.tag ?? ''
        )
      }))
      .filter((skill) => skill.title || skill.chips.length > 0)

  const validate = (): string | null => {
    for (const card of grid.querySelectorAll<HTMLElement>('.adm-skill-card')) {
      const title = card.querySelector<HTMLInputElement>('.adm-skill-title')
      const hasChips = card.querySelector('.adm-skill-tag') !== null
      if (!title?.value.trim() && hasChips) {
        title?.classList.add('is-invalid')
        jumpTo(title)
        return '有标签的技能类别需要先填写名称。'
      }
      title?.classList.remove('is-invalid')
    }
    return null
  }

  const editor = root as JsonEditor
  editor.getEditorValue = getValue
  editor.validateEditor = validate
  return root
}

/* —— 冒险历程 —— */

export function timelineEditorBlock(value: unknown): HTMLElement {
  const initial: HeroTimelineEntry[] = Array.isArray(value)
    ? (value as { date?: unknown; title?: unknown; desc?: unknown }[]).map((t) => ({
        date: typeof t?.date === 'string' ? t.date : '',
        title: typeof t?.title === 'string' ? t.title : '',
        desc: typeof t?.desc === 'string' ? t.desc : ''
      }))
    : []

  const root = el('div', { class: 'adm-json-editor adm-timeline', 'data-json-editor': '' })
  const { head, count } = editorHead(
    '从上到下就是「冒险历程」的展示顺序，用 ↑ ↓ 调整；建议最新的在最上面。'
  )
  const list = el('div', { class: 'adm-timeline-list' })
  const foot = el('div', { class: 'adm-je-foot' })
  root.append(head, list, foot)

  const refreshMeta = (): void => {
    const rows = [...list.querySelectorAll<HTMLElement>('.adm-tl-row')]
    rows.forEach((row, i) => {
      const num = row.querySelector<HTMLElement>('.adm-tl-num')
      if (num) num.textContent = `#${i + 1}`
    })
    count.textContent = rows.length > 0 ? `${rows.length} 段历程` : ''
    syncMoveButtons(list, '.adm-tl-row')
  }

  const notify = (): void => {
    refreshMeta()
    root.dispatchEvent(new CustomEvent('adm-field-change', { bubbles: true }))
  }

  const makeRow = (entry: HeroTimelineEntry): HTMLElement => {
    const row = el('div', { class: 'adm-tl-row' })
    const dateInput = el('input', {
      type: 'text',
      class: 'adm-je-input',
      'data-k': 'date',
      value: entry.date,
      placeholder: '如 2025.09 - 2026.08'
    })
    const titleInput = el('input', {
      type: 'text',
      class: 'adm-je-input',
      'data-k': 'title',
      value: entry.title,
      placeholder: '标题，如：某 AI 科技公司 · AI 全栈'
    })
    const descInput = el('textarea', {
      class: 'adm-je-textarea',
      'data-k': 'desc',
      rows: '2',
      placeholder: '一句话描述，如：第二章：勇者习得魔法'
    })
    descInput.value = entry.desc
    for (const input of [dateInput, titleInput, descInput]) input.addEventListener('input', notify)

    row.append(
      el(
        'div',
        { class: 'adm-tl-row-head' },
        el('span', { class: 'adm-tl-num' }, '#'),
        el(
          'div',
          { class: 'adm-je-row-actions' },
          actionBtn('↑', '上移这段历程', 'adm-je-up', () => {
            moveItem(list, row, '.adm-tl-row', -1)
            notify()
          }),
          actionBtn('↓', '下移这段历程', 'adm-je-down', () => {
            moveItem(list, row, '.adm-tl-row', 1)
            notify()
          }),
          actionBtn('✕', '删除这段历程', 'adm-je-del', () => {
            row.remove()
            notify()
          })
        )
      ),
      el(
        'div',
        { class: 'adm-tl-fields' },
        labelWrap('时间', dateInput),
        labelWrap('标题', titleInput),
        labelWrap('描述', descInput, 'adm-tl-desc')
      )
    )
    return row
  }

  const addRow = (entry: HeroTimelineEntry, focus = false): void => {
    const row = makeRow(entry)
    list.append(row)
    notify()
    if (focus) jumpTo(row.querySelector<HTMLInputElement>('[data-k="date"]'))
  }

  foot.append(addButton('＋ 添加一段历程', () => addRow({ date: '', title: '', desc: '' }, true)))

  if (initial.length === 0) list.append(makeRow({ date: '', title: '', desc: '' }))
  else initial.forEach((entry) => list.append(makeRow(entry)))
  refreshMeta()

  const getValue = (): HeroTimelineEntry[] =>
    [...list.querySelectorAll<HTMLElement>('.adm-tl-row')]
      .map((row) => ({
        date: (row.querySelector<HTMLInputElement>('[data-k="date"]')?.value ?? '').trim(),
        title: (row.querySelector<HTMLInputElement>('[data-k="title"]')?.value ?? '').trim(),
        desc: (row.querySelector<HTMLTextAreaElement>('[data-k="desc"]')?.value ?? '').trim()
      }))
      .filter((entry) => entry.date || entry.title || entry.desc)

  const editor = root as JsonEditor
  editor.getEditorValue = getValue
  return root
}

/* —— 状态效果（BUFF） —— */

export function buffsEditorBlock(value: unknown): HTMLElement {
  const initial: HeroBuff[] = Array.isArray(value)
    ? (
        value as {
          icon?: unknown
          name?: unknown
          kind?: unknown
          width?: unknown
          val?: unknown
        }[]
      ).map((b) => ({
        icon: BUFF_ICONS.some((icon) => icon.id === b?.icon) ? String(b.icon) : 'coffee',
        name: typeof b?.name === 'string' ? b.name : '',
        kind: BUFF_KINDS.some((kind) => kind.id === b?.kind) ? String(b.kind) : 'good',
        width: Number.isFinite(Number(b?.width)) ? Math.max(0, Math.min(100, Number(b.width))) : 50,
        val: typeof b?.val === 'string' ? b.val : ''
      }))
    : []

  const root = el('div', { class: 'adm-json-editor adm-buffs', 'data-json-editor': '' })
  const { head, count } = editorHead(
    '图标 / 类型 / 名称 / 强度条 / 数值——对应首页「状态效果」面板。'
  )
  const list = el('div', { class: 'adm-buffs-list' })
  const foot = el('div', { class: 'adm-je-foot' })
  root.append(head, list, foot)

  const refreshMeta = (): void => {
    const rows = list.querySelectorAll('.adm-buff-row').length
    count.textContent = rows > 0 ? `${rows} 项状态` : ''
    syncMoveButtons(list, '.adm-buff-row')
  }

  const notify = (): void => {
    refreshMeta()
    root.dispatchEvent(new CustomEvent('adm-field-change', { bubbles: true }))
  }

  const makeRow = (buff: HeroBuff): HTMLElement => {
    const row = el('div', { class: 'adm-buff-row' })

    const pix = el('span', { class: 'adm-je-pix' })
    const iconSelect = el('select', {
      class: 'adm-je-select',
      'data-k': 'icon',
      'aria-label': '状态图标'
    })
    for (const icon of BUFF_ICONS) iconSelect.append(el('option', { value: icon.id }, icon.label))
    iconSelect.value = buff.icon
    const syncPix = (): void => {
      const icon = BUFF_ICONS.find((item) => item.id === iconSelect.value) ?? BUFF_ICONS[0]
      pix.replaceChildren(pixelIcon(icon.sprite, 18))
    }
    syncPix()
    iconSelect.addEventListener('change', () => {
      syncPix()
      notify()
    })

    const kindSelect = el('select', {
      class: 'adm-je-select adm-buff-kind',
      'data-k': 'kind',
      'aria-label': '效果类型'
    })
    for (const kind of BUFF_KINDS) kindSelect.append(el('option', { value: kind.id }, kind.label))
    kindSelect.value = buff.kind
    const syncKind = (): void => {
      kindSelect.dataset.kind = kindSelect.value
    }
    syncKind()
    kindSelect.addEventListener('change', () => {
      syncKind()
      notify()
    })

    const nameInput = el('input', {
      type: 'text',
      class: 'adm-je-input',
      'data-k': 'name',
      value: buff.name,
      placeholder: '名称，如：咖啡因'
    })
    nameInput.addEventListener('input', notify)

    const valInput = el('input', {
      type: 'text',
      class: 'adm-je-input adm-buff-val',
      'data-k': 'val',
      value: buff.val,
      placeholder: '数值，如：+30%'
    })
    valInput.addEventListener('input', notify)

    const range = el('input', {
      type: 'range',
      class: 'adm-buff-range',
      'data-k': 'width',
      min: '0',
      max: '100',
      value: String(buff.width)
    })
    const power = el('output', { class: 'adm-buff-power' }, `${buff.width}%`)
    range.addEventListener('input', () => {
      power.textContent = `${range.value}%`
      notify()
    })

    row.append(
      el(
        'div',
        { class: 'adm-buff-top' },
        pix,
        iconSelect,
        kindSelect,
        nameInput,
        el(
          'div',
          { class: 'adm-je-row-actions' },
          actionBtn('↑', '上移状态', 'adm-je-up', () => {
            moveItem(list, row, '.adm-buff-row', -1)
            notify()
          }),
          actionBtn('↓', '下移状态', 'adm-je-down', () => {
            moveItem(list, row, '.adm-buff-row', 1)
            notify()
          }),
          actionBtn('✕', '删除状态', 'adm-je-del', () => {
            row.remove()
            notify()
          })
        )
      ),
      el(
        'div',
        { class: 'adm-buff-bottom' },
        el('span', { class: 'adm-je-sub' }, '强度'),
        range,
        power,
        el('span', { class: 'adm-je-sub' }, '数值'),
        valInput
      )
    )
    return row
  }

  const addRow = (buff: HeroBuff, focus = false): void => {
    const row = makeRow(buff)
    list.append(row)
    notify()
    if (focus) jumpTo(row.querySelector<HTMLInputElement>('[data-k="name"]'))
  }

  foot.append(
    addButton('＋ 添加状态效果', () =>
      addRow({ icon: 'coffee', name: '', kind: 'good', width: 50, val: '' }, true)
    )
  )

  if (initial.length === 0)
    list.append(makeRow({ icon: 'coffee', name: '', kind: 'good', width: 50, val: '' }))
  else initial.forEach((buff) => list.append(makeRow(buff)))
  refreshMeta()

  const getValue = (): HeroBuff[] =>
    [...list.querySelectorAll<HTMLElement>('.adm-buff-row')]
      .map((row) => ({
        icon: row.querySelector<HTMLSelectElement>('[data-k="icon"]')?.value ?? 'coffee',
        kind: row.querySelector<HTMLSelectElement>('[data-k="kind"]')?.value ?? 'good',
        name: (row.querySelector<HTMLInputElement>('[data-k="name"]')?.value ?? '').trim(),
        width: Number(row.querySelector<HTMLInputElement>('[data-k="width"]')?.value ?? 0),
        val: (row.querySelector<HTMLInputElement>('[data-k="val"]')?.value ?? '').trim()
      }))
      .filter((buff) => buff.name || buff.val)

  const editor = root as JsonEditor
  editor.getEditorValue = getValue
  return root
}

/* —— 联系方式 —— */

export function contactsEditorBlock(value: unknown): HTMLElement {
  const initial: HeroContact[] = Array.isArray(value)
    ? (value as { icon?: unknown; label?: unknown; value?: unknown; href?: unknown }[]).map(
        (c) => ({
          icon: CONTACT_ICONS.some((icon) => icon.id === c?.icon) ? String(c.icon) : 'github',
          label: typeof c?.label === 'string' ? c.label : '',
          value: typeof c?.value === 'string' ? c.value : '',
          href: typeof c?.href === 'string' ? c.href : ''
        })
      )
    : []

  const root = el('div', { class: 'adm-json-editor adm-contacts', 'data-json-editor': '' })
  const { head, count } = editorHead(
    '显示在「联系方式」面板；链接可填站内路径（如 /links）或完整 https 地址。'
  )
  const list = el('div', { class: 'adm-contacts-list' })
  const foot = el('div', { class: 'adm-je-foot' })
  root.append(head, list, foot)

  const refreshMeta = (): void => {
    const rows = list.querySelectorAll('.adm-contact-row').length
    count.textContent = rows > 0 ? `${rows} 个联系方式` : ''
    syncMoveButtons(list, '.adm-contact-row')
  }

  const notify = (): void => {
    refreshMeta()
    root.dispatchEvent(new CustomEvent('adm-field-change', { bubbles: true }))
  }

  const makeRow = (contact: HeroContact): HTMLElement => {
    const row = el('div', { class: 'adm-contact-row' })

    const pix = el('span', { class: 'adm-je-pix' })
    const iconSelect = el('select', {
      class: 'adm-je-select',
      'data-k': 'icon',
      'aria-label': '联系方式图标'
    })
    for (const icon of CONTACT_ICONS)
      iconSelect.append(el('option', { value: icon.id }, icon.label))
    iconSelect.value = contact.icon
    const syncPix = (): void => {
      const icon = CONTACT_ICONS.find((item) => item.id === iconSelect.value) ?? CONTACT_ICONS[0]
      pix.replaceChildren(pixelIcon(icon.sprite, 18))
    }
    syncPix()
    iconSelect.addEventListener('change', () => {
      syncPix()
      notify()
    })

    const labelInput = el('input', {
      type: 'text',
      class: 'adm-je-input',
      'data-k': 'label',
      value: contact.label,
      placeholder: '标签，如：GITHUB'
    })
    const valueInput = el('input', {
      type: 'text',
      class: 'adm-je-input',
      'data-k': 'value',
      value: contact.value,
      placeholder: '显示值，如：github.com/erywim'
    })
    const hrefInput = el('input', {
      type: 'text',
      class: 'adm-je-input',
      'data-k': 'href',
      value: contact.href,
      placeholder: '链接，如：https://github.com/erywim 或 /links'
    })
    for (const input of [labelInput, valueInput, hrefInput]) input.addEventListener('input', notify)

    row.append(
      el(
        'div',
        { class: 'adm-contact-top' },
        pix,
        iconSelect,
        labelInput,
        el(
          'div',
          { class: 'adm-je-row-actions' },
          actionBtn('↑', '上移联系方式', 'adm-je-up', () => {
            moveItem(list, row, '.adm-contact-row', -1)
            notify()
          }),
          actionBtn('↓', '下移联系方式', 'adm-je-down', () => {
            moveItem(list, row, '.adm-contact-row', 1)
            notify()
          }),
          actionBtn('✕', '删除联系方式', 'adm-je-del', () => {
            row.remove()
            notify()
          })
        )
      ),
      el(
        'div',
        { class: 'adm-contact-bottom' },
        labelWrap('显示值', valueInput),
        labelWrap('链接', hrefInput)
      )
    )
    return row
  }

  const addRow = (contact: HeroContact, focus = false): void => {
    const row = makeRow(contact)
    list.append(row)
    notify()
    if (focus) jumpTo(row.querySelector<HTMLInputElement>('[data-k="label"]'))
  }

  foot.append(
    addButton('＋ 添加联系方式', () =>
      addRow({ icon: 'github', label: '', value: '', href: '' }, true)
    )
  )

  if (initial.length === 0) list.append(makeRow({ icon: 'github', label: '', value: '', href: '' }))
  else initial.forEach((contact) => list.append(makeRow(contact)))
  refreshMeta()

  const getValue = (): HeroContact[] =>
    [...list.querySelectorAll<HTMLElement>('.adm-contact-row')]
      .map((row) => ({
        icon: row.querySelector<HTMLSelectElement>('[data-k="icon"]')?.value ?? 'github',
        label: (row.querySelector<HTMLInputElement>('[data-k="label"]')?.value ?? '').trim(),
        value: (row.querySelector<HTMLInputElement>('[data-k="value"]')?.value ?? '').trim(),
        href: (row.querySelector<HTMLInputElement>('[data-k="href"]')?.value ?? '').trim()
      }))
      .filter((contact) => contact.label || contact.value || contact.href)

  const editor = root as JsonEditor
  editor.getEditorValue = getValue
  return root
}

/* —— 实时预览：复用展示页 CSS 类名，编辑表单时即时回显 —— */

interface HeroPreviewData {
  name: string
  class: string
  location: string
  status: string
  bio: string
  stats: Record<'hp' | 'mp' | 'exp', { value: number; max: number }>
  skills: HeroSkill[]
  timeline: HeroTimelineEntry[]
  buffs: HeroBuff[]
  contacts: HeroContact[]
}

export function buildHeroPreview(): HTMLElement {
  return el(
    'aside',
    { class: 'adm-hero-preview', 'aria-label': '勇者档案实时预览' },
    el(
      'div',
      { class: 'adm-hero-preview-bar' },
      el('span', { class: 't' }, '实时预览'),
      el('span', { class: 'sub' }, '编辑左侧表单，这里即时刷新')
    ),
    el('div', { class: 'adm-hero-preview-body', 'data-adm-preview-body': '' })
  )
}

function collectPreviewData(form: HTMLFormElement): HeroPreviewData {
  const text = (name: string): string =>
    (
      form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value ?? ''
    ).trim()
  const list = <T>(key: string): T[] => {
    const box = form.querySelector<JsonEditor>(`[data-field="${key}"] [data-json-editor]`)
    const value = box?.getEditorValue?.()
    return Array.isArray(value) ? (value as T[]) : []
  }
  const stats = {} as HeroPreviewData['stats']
  for (const key of ['hp', 'mp', 'exp'] as const) {
    const valueInput = form.querySelector<HTMLInputElement>(`[data-adm-stat="${key}.value"]`)
    const maxInput = form.querySelector<HTMLInputElement>(`[data-adm-stat="${key}.max"]`)
    stats[key] = { value: Number(valueInput?.value ?? 0), max: Number(maxInput?.value ?? 100) }
  }
  return {
    name: text('name'),
    class: text('class'),
    location: text('location'),
    status: text('status'),
    bio: text('bio'),
    stats,
    skills: list<HeroSkill>('skills'),
    timeline: list<HeroTimelineEntry>('timeline'),
    buffs: list<HeroBuff>('buffs'),
    contacts: list<HeroContact>('contacts')
  }
}

/** 预览里的链接只放行常见协议，避免把 javascript: 之类带进后台页面。 */
function safeHref(href: string): string {
  const value = href.trim()
  if (!value) return '#'
  return /^(https?:\/\/|mailto:|\/|#)/i.test(value) ? value : '#'
}

function renderPreviewHTML(hero: HeroPreviewData): string {
  const statRow = (key: 'hp' | 'mp' | 'exp', label: string): string => {
    const cell = hero.stats[key]
    const max = Number(cell?.max) || 100
    const value = Number(cell?.value) || 0
    const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)))
    return `<div class="stat-row"><span class="k">${label}</span><span class="v">${value}</span><span class="stat-bar ${key}"><i style="--w:${pct}%"></i></span></div>`
  }

  const skillsHTML =
    hero.skills.length > 0
      ? `<div class="skill-grid">${hero.skills
          .map(
            (skill) =>
              `<div class="skill-card"><h3>${esc(skill.title || '未命名类别')}</h3><div class="chips">${skill.chips
                .map((chip) => `<span>${esc(chip)}</span>`)
                .join('')}</div></div>`
          )
          .join('')}</div>`
      : '<p class="adm-pv-empty">暂无技能</p>'

  const timelineHTML =
    hero.timeline.length > 0
      ? `<ul class="timeline">${hero.timeline
          .map(
            (entry) =>
              `<li class="tl-item"><span class="tl-rail"><i class="tl-node"></i></span><div class="tl-body"><div class="tl-card"><span class="tl-date">${esc(entry.date)}</span><h3>${esc(entry.title)}</h3><p>${esc(entry.desc)}</p></div></div></li>`
          )
          .join('')}</ul>`
      : '<p class="adm-pv-empty">暂无历程</p>'

  const buffsHTML =
    hero.buffs.length > 0
      ? `<div class="adm-pv-buffs">${hero.buffs
          .map((buff) => {
            const width = Math.max(0, Math.min(100, Number(buff.width) || 0))
            return `<div class="fx-row"><svg class="fx-ic" width="18" height="18" viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true"><use href="#pix-buff-${esc(buff.icon)}"/></svg><span class="fx-name">${esc(buff.name)}</span><div class="fx-bar ${esc(buff.kind)}"><i style="width:${width}%"></i></div><span class="fx-val">${esc(buff.val)}</span></div>`
          })
          .join('')}</div>`
      : '<p class="adm-pv-empty">暂无状态效果</p>'

  const contactsHTML =
    hero.contacts.length > 0
      ? `<div class="contact-body">${hero.contacts
          .map(
            (contact) =>
              `<a class="contact-item" href="${esc(safeHref(contact.href))}" target="_blank" rel="noopener"><span class="ci-ic"><svg width="20" height="20" viewBox="0 0 10 10" shape-rendering="crispEdges" aria-hidden="true"><use href="#pix-contact-${esc(contact.icon)}"/></svg></span><span class="ci-label">${esc(contact.label)}</span><span class="ci-value">${esc(contact.value)}</span><span class="ci-arrow">→</span></a>`
          )
          .join('')}</div>`
      : '<p class="adm-pv-empty">暂无联系方式</p>'

  return `<div class="adm-pv-hero">
  <div class="adm-pv-name">${esc(hero.name || '（勇者名未填）')}</div>
  <div class="adm-pv-class">${esc(hero.class || '职业未填写')}</div>
  ${statRow('hp', 'HP')}
  ${statRow('mp', 'MP')}
  ${statRow('exp', 'EXP')}
  <div class="adm-pv-bio">${esc(hero.bio || '简介未填写')}</div>
  <div class="hero-tags">
    <span class="tag-chip loc"><span class="tag-label">坐标</span><b>${esc(hero.location || '—')}</b></span>
    <span class="tag-chip st"><span class="tag-label"><i class="led"></i>状态</span><b>${esc(hero.status || '—')}</b></span>
  </div>
</div>
<div class="adm-pv-sec">习得技能 <span>SKILLS</span></div>
${skillsHTML}
<div class="adm-pv-sec">冒险历程 <span>TIMELINE</span></div>
${timelineHTML}
<div class="adm-pv-sec">状态效果 <span>BUFF · 首页状态面板</span></div>
${buffsHTML}
<div class="adm-pv-sec">联系方式 <span>CONTACT</span></div>
${contactsHTML}`
}

/** 用当前表单值刷新右侧预览。 */
export function updateHeroPreview(form: HTMLFormElement, panel: HTMLElement): void {
  const body = panel.querySelector<HTMLElement>('[data-adm-preview-body]')
  if (!body) return
  body.innerHTML = renderPreviewHTML(collectPreviewData(form))
}
