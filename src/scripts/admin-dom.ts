/**
 * 后台客户端共享的轻量 DOM 助手。
 * 从 admin-app.ts 拆出，供结构化内容编辑器（admin-hero-editors.ts）复用。
 */

/** 创建元素：attrs 中函数值视为事件监听；boolean 值 true 时设置空属性。 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | ((e: Event) => void)> = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === 'function')
      node.addEventListener(k.replace(/^on/, ''), v as (e: Event) => void)
    else if (typeof v === 'boolean') {
      if (v) node.setAttribute(k, '')
    } else node.setAttribute(k, v)
  }
  for (const c of children)
    if (c != null) node.append(typeof c === 'string' ? document.createTextNode(c) : c)
  return node
}

/** HTML 转义（预览面板往 innerHTML 里拼数据时用）。 */
export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 复用站点 FamicomLayout 内联 sprite 的像素图标（例如 pix-buff-coffee）。
 * 后台页同样渲染 FamicomLayout，所以 <use> 能取到符号。
 */
export function pixelIcon(sprite: string, size = 18): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('viewBox', '0 0 10 10')
  svg.setAttribute('shape-rendering', 'crispEdges')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
  use.setAttribute('href', `#${sprite}`)
  svg.append(use)
  return svg
}
