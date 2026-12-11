import { headingId, safeHttpUrl, samePageFragment } from './content'
import type { DeferredDialog, ParsedContent } from './types'

function literalMarkdown(text: string): string {
  return text.replace(/[!-/:-@[-`{-~]/g, '\\$&')
}

function fencedText(text: string): string {
  let size = 3
  for (const match of text.matchAll(/`+/g)) size = Math.max(size, match[0].length + 1)
  const fence = '`'.repeat(size)
  return `${fence}\n${text}${text.endsWith('\n') ? '' : '\n'}${fence}`
}

const blockTags: Record<string, true> = {
  ADDRESS: true, ARTICLE: true, ASIDE: true, DIV: true, DL: true, DT: true, DD: true,
  FIGCAPTION: true, FIGURE: true, FOOTER: true, HEADER: true, MAIN: true, NAV: true,
  P: true, SECTION: true,
}

const articleSelector = 'article,[itemprop~="articleBody"]'
const headingSelector = 'h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]'
const dialogSelector = 'dialog,[role="dialog"],[aria-modal="true"],[popover]'
const dialogTriggerSelector = '[aria-controls],[aria-haspopup="dialog"],[data-target],[data-bs-target],[popovertarget],a[href^="#"]'

function uiBlock(kind: string, data: Record<string, unknown>) {
  return `\n\n\`\`\`sneakread-${kind}\n${JSON.stringify(data)}\n\`\`\`\n\n`
}

function isSearchForm(form: Element) {
  return form.matches('[role="search"]') || Boolean(form.querySelector('[type="search"]')) ||
    (form.getAttribute('method') || 'get').toLowerCase() === 'get' &&
    Array.from(form.querySelectorAll('input[name]')).some((input) => /^(?:q|query|search|keyword|wd)$/i.test(input.getAttribute('name') || ''))
}

type DialogReference = { id: string; title: string }
type ParsedDialog = DialogReference & { html: string; element: Element; triggers: Element[] }

function fieldFromControl(control: Element) {
  const tag = control.tagName.toLowerCase()
  let type = 'text'
  if (tag === 'select') type = 'select'
  else if (tag === 'textarea') type = 'textarea'
  else type = (control.getAttribute('type') || 'text').toLowerCase()
  if (['button', 'submit', 'reset', 'image'].includes(type)) return null
  const label = control.getAttribute('aria-label') || control.closest('label')?.textContent?.trim() ||
    (control as HTMLInputElement).labels?.[0]?.textContent?.trim() || control.getAttribute('placeholder') || control.getAttribute('name') || ''
  const field: Record<string, unknown> = {
    name: control.getAttribute('name') || '', label, type,
    value: String(type).includes('pass') ? '' : tag === 'textarea' ? control.textContent || '' : control.getAttribute('value') ||
      (['checkbox', 'radio'].includes(type) ? 'on' : ''),
    placeholder: control.getAttribute('placeholder') || '',
    checked: control.hasAttribute('checked'), required: control.hasAttribute('required'),
    disabled: control.matches(':disabled'), multiple: control.hasAttribute('multiple'),
  }
  if (tag === 'select') field.options = Array.from(control.querySelectorAll('option'), (option) => ({
    value: option.getAttribute('value') ?? option.textContent?.trim() ?? '',
    label: option.textContent?.trim() || option.getAttribute('value') || '',
    selected: option.selected, disabled: option.matches(':disabled'),
  }))
  return field
}

function formBlock(form: Element, documentUrl?: string, dialogTriggers = new Map<Element, DialogReference>()) {
  const fields = Array.from(form.querySelectorAll('input,select,textarea'))
    .filter((control) => control.closest('form') === form)
    .map((control) => fieldFromControl(control))
    .filter((field): field is Record<string, unknown> => field !== null)
  const action = safeHttpUrl(form.getAttribute('action') || documentUrl, documentUrl)
  const method = (form.getAttribute('method') || 'get').toLowerCase()
  const submitters = Array.from(form.querySelectorAll('button:not([type]),button[type="submit"],input[type="submit"],input[type="image"]'))
    .filter((control) => control.closest('form') === form && !dialogTriggers.has(control))
    .map((control) => ({
      label: controlLabel(control),
      name: control.getAttribute('name') || '', value: control.getAttribute('value') || '',
      action: control.hasAttribute('formaction') ? safeHttpUrl(control.getAttribute('formaction') || documentUrl, documentUrl) : action,
      method: (control.getAttribute('formmethod') || method).toLowerCase(),
      disabled: control.matches(':disabled'),
    }))
  const buttons = Array.from(form.querySelectorAll('button[type="button"],button[type="reset"],input[type="button"],input[type="reset"]'))
    .filter((control) => control.closest('form') === form && !dialogTriggers.has(control))
    .map((control) => ({
      type: (control.getAttribute('type') || 'button').toLowerCase() === 'reset' ? 'reset' as const : 'button' as const,
      label: controlLabel(control), disabled: control.matches(':disabled'),
    }))
  if (!submitters.length) submitters.push({ label: '', name: '', value: '', action, method, disabled: false })
  const launches = Array.from(form.querySelectorAll(dialogTriggerSelector)).flatMap((control) => {
    const dialog = dialogTriggers.get(control)
    return dialog ? [uiBlock('dialog', { id: dialog.id, title: dialog.title, label: controlLabel(control) })] : []
  })
  return uiBlock('form', { label: form.getAttribute('aria-label') || form.querySelector('legend')?.textContent?.trim() || '', action, method, fields, submitters, buttons, sensitive: fields.some((field) => String(field.type).includes('pass')) }) + launches.join('')
}

function controlLabel(element: Element) {
  return element.textContent?.trim() || element.getAttribute('aria-label') || element.getAttribute('value') || element.getAttribute('alt') || element.getAttribute('title') || ''
}

function webBody(content: DocumentFragment) {
  const hasContent = (node: Element) => Boolean(node.textContent?.trim() || node.querySelector('img[src],img[data-src]'))
  const scope = Array.from(content.querySelectorAll('main,[role="main"]')).find(hasContent) || content
  // shortcut: rely on semantic landmarks rather than guessing from site-specific classes.
  const articles = Array.from(scope.querySelectorAll(articleSelector)).filter((node) =>
    !node.parentElement?.closest(articleSelector) && hasContent(node))
  return articles.length === 1 ? articles[0] : scope
}

function cleanWebContent(content: DocumentFragment, documentUrl?: string, sourceUrl?: string) {
  const hasReaderUi = (node: Element) => node.matches(dialogSelector) || Boolean(
    node.querySelector(`${dialogSelector},[role="search"],[aria-haspopup="dialog"],[aria-controls],[data-target],[data-bs-target],[popovertarget],a[href^="#"]`) ||
    Array.from(node.querySelectorAll('form')).some(isSearchForm),
  )
  content.querySelectorAll('[hidden],[role="banner"],[role="contentinfo"]').forEach((node) => {
    if (!hasReaderUi(node)) node.remove()
  })
  content.querySelectorAll('aside,[role="complementary"]').forEach((node) => {
    if (!node.closest(articleSelector) && !hasReaderUi(node)) node.remove()
  })
  const headings = new Set(Array.from(content.querySelectorAll(headingSelector), (node) => node.id))
  content.querySelectorAll('nav,[role="navigation"]').forEach((node) => {
    const isOutline = sourceUrl && Array.from(node.querySelectorAll('a[href]')).some((link) => {
      const url = safeHttpUrl(link.getAttribute('href'), documentUrl)
      return url !== null && headings.has(samePageFragment(url, sourceUrl) || '')
    })
    if (!isOutline && !hasReaderUi(node)) node.remove()
  })
}

function htmlMarkdown(text: string, articleOnly = false, baseUrl?: string, availableDialogs?: Record<string, DeferredDialog>, knownHeadingIds?: Record<string, string>): ParsedContent {
  // Parse in the template's inert document. Never mount or adopt the parsed nodes.
  const inertDocument = document.createElement('template').content.ownerDocument
  const range = inertDocument.createRange()
  range.selectNodeContents(inertDocument.createElement('template'))
  const content = range.createContextualFragment(text)
  const documentUrl = safeHttpUrl(content.querySelector('base[href]')?.getAttribute('href'), baseUrl) || baseUrl
  const headingIds = new Map(Object.entries(knownHeadingIds || {}))
  for (const heading of content.querySelectorAll(headingSelector)) headingIds.set(heading.id, headingId(heading.textContent || ''))
  const modalNodes = Array.from(content.querySelectorAll(dialogSelector))
    .filter((node) => !node.parentElement?.closest(dialogSelector))
  const contentIds = new Map(Array.from(content.querySelectorAll('[id]'), (node) => [node.id, node]))
  const dialogs: ParsedDialog[] = modalNodes.map((element) => {
    const labelledBy = element.getAttribute('aria-labelledby')?.split(/\s+/)
      .map((id) => contentIds.get(id)?.textContent?.trim())
      .filter(Boolean).join(' ')
    const dialog = {
      id: `dialog-${crypto.randomUUID()}`,
      title: element.getAttribute('aria-label') || labelledBy || element.querySelector('h1,h2,h3')?.textContent?.trim() || element.getAttribute('title') || '',
      html: element.innerHTML, element, triggers: [],
    }
    // Keep only a placeholder in the main pass; convert the saved subtree on demand.
    element.replaceChildren()
    return dialog
  })
  const dialogsById = new Map<string, DialogReference>()
  for (const dialog of dialogs) if (dialog.element.id) dialogsById.set(dialog.element.id, dialog)
  for (const [id, dialog] of Object.entries(availableDialogs || {})) {
    if (dialog.sourceId && !dialogsById.has(dialog.sourceId)) dialogsById.set(dialog.sourceId, { id, title: dialog.title })
  }
  const triggerDialogs = new Map<Element, DialogReference>()
  for (const trigger of content.querySelectorAll(dialogTriggerSelector)) {
    if (trigger.closest(dialogSelector)) continue
    const ids = [
      ...(trigger.getAttribute('aria-controls') || '').split(/\s+/),
      ...['data-target', 'data-bs-target', 'popovertarget'].map((name) => trigger.getAttribute(name)?.match(/^#?(.+)$/)?.[1] || ''),
      ...(trigger.tagName === 'A' ? [(trigger.getAttribute('href') || '').slice(1)] : []),
    ]
    const dialog = ids.map((id) => dialogsById.get(id)).find((item) => item !== undefined) ||
      (trigger.getAttribute('aria-haspopup') === 'dialog' && dialogs.length === 1 ? dialogs[0] : undefined)
    if (dialog) {
      dialogs.find((candidate) => candidate.id === dialog.id)?.triggers.push(trigger)
      triggerDialogs.set(trigger, dialog)
    }
  }
  content.querySelectorAll(
    'script,style,iframe,frame,frameset,object,embed,link,meta,base,svg,math,template,noscript,audio,video,source,track,canvas',
  ).forEach((node) => node.remove())
  const pageTitle = content.querySelector('title')?.textContent?.trim()
  content.querySelectorAll('title').forEach((node) => node.remove())
  if (articleOnly) cleanWebContent(content, documentUrl, baseUrl)
  const body = articleOnly ? webBody(content) : content
  const externalUi = Array.from(content.querySelectorAll(`form,[role="search"],${dialogTriggerSelector}`))
    .filter((node) => !body.contains(node) && !node.closest(dialogSelector))
    .filter((node) => node.tagName === 'FORM' ? isSearchForm(node) : node.matches('[role="search"]')
      ? !node.querySelector(`form,${dialogTriggerSelector}`) : !node.closest('form') && triggerDialogs.has(node))
    .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)
  const visibleDialogs = new Set(dialogs.filter((dialog) => dialog.triggers.some((trigger) =>
    (body.contains(trigger) || externalUi.includes(trigger) || Boolean(trigger.closest('form') && externalUi.includes(trigger.closest('form')!))))))
  const extraDialogs = dialogs.filter((dialog) => !visibleDialogs.has(dialog) && !body.contains(dialog.element))
  const title = (pageTitle || body.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim()
  const fragments = new Map(headingIds)
  for (const heading of body.querySelectorAll(headingSelector)) fragments.set(heading.id, headingId(heading.textContent || ''))

  function children(node: Node): string {
    return Array.from(node.childNodes, render).join('')
  }

  function render(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return literalMarkdown((node.textContent || '').replace(/\s+/g, ' '))
    if (node.nodeType !== Node.ELEMENT_NODE) return ''
    const element = node as Element
    const tag = element.tagName
    if (element.matches(dialogSelector)) {
      const dialog = dialogs.find((item) => item.element === element)
      if (dialog && visibleDialogs.has(dialog)) return ''
      return dialog ? uiBlock('dialog', { id: dialog.id, title: dialog.title }) : ''
    }
    const targetDialog = triggerDialogs.get(element)
    if (targetDialog) return uiBlock('dialog', { id: targetDialog.id, title: targetDialog.title, label: controlLabel(element) })
    if (tag === 'FORM') return element.querySelector('input,select,textarea,button') ? formBlock(element, documentUrl, triggerDialogs) : children(element)
    if (tag === 'BUTTON' || tag === 'INPUT' && ['button', 'submit', 'reset', 'image'].includes((element.getAttribute('type') || '').toLowerCase())) {
      return uiBlock('button', { label: controlLabel(element) })
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) {
      const field = fieldFromControl(element)
      return !field || field.type === 'hidden' ? '' : uiBlock('form', { fields: [field], submitters: [] })
    }
    if (tag === 'BR') return '  \n'
    if (tag === 'HR') return '\n\n---\n\n'
    if (tag === 'A') {
      let absolute = safeHttpUrl(element.getAttribute('href'), documentUrl)
      if (absolute && baseUrl) {
        const fragment = samePageFragment(absolute, baseUrl)
        const targetId = fragment === null ? undefined : fragments.get(fragment)
        if (targetId) absolute = `${absolute.split('#')[0]}#${encodeURIComponent(targetId)}`
      }
      const body = children(element).trim()
      return absolute && body ? `[${body}](${absolute.replace(/[()<>]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)})` : body
    }
    if (tag === 'IMG') {
      const absolute = safeHttpUrl(element.getAttribute('src') || element.getAttribute('data-src'), documentUrl)
      const alt = element.getAttribute('alt')?.trim() || '图片'
      return absolute ? `![${literalMarkdown(alt)}](${absolute.replace(/[()<>]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)})` : literalMarkdown(`[${alt}]`)
    }
    if (tag === 'PRE') return `\n\n${fencedText(element.textContent || '')}\n\n`
    if (tag === 'TABLE') {
      if (element.querySelector('form,input,select,textarea,button,dialog,[role="dialog"],[popover]')) return `\n\n${children(element).trim()}\n\n`
      const rows = Array.from(element.querySelectorAll('tr'))
        .filter((row) => row.closest('table') === element)
        .map((row) => Array.from(row.children)
          .filter((cell) => cell.tagName === 'TH' || cell.tagName === 'TD')
          .map((cell) => children(cell).trim().replace(/\s+/g, ' ')))
        .filter((row) => row.length)
      if (!rows.length) return `\n\n${children(element).trim()}\n\n`
      const width = Math.max(...rows.map((row) => row.length))
      const line = (row: string[]) => `| ${Array.from({ length: width }, (_, index) => row[index] || '').join(' | ')} |`
      const caption = Array.from(element.children).find((child) => child.tagName === 'CAPTION')
      return `\n\n${caption ? `${children(caption).trim()}\n\n` : ''}${[
        line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line),
      ].join('\n')}\n\n`
    }
    if (tag === 'UL' || tag === 'OL') {
      const start = Number.parseInt(element.getAttribute('start') || '1', 10)
      const items = Array.from(element.children).filter((child) => child.tagName === 'LI')
      return `\n\n${items.map((item, index) => {
        const marker = tag === 'OL' ? `${Number.isFinite(start) ? start + index : index + 1}. ` : '- '
        return marker + children(item).trim().replace(/\n/g, `\n${' '.repeat(marker.length)}`)
      }).join('\n')}\n\n`
    }
    const body = children(element)
    if (/^H[1-6]$/.test(tag)) return `\n\n${'#'.repeat(Number(tag[1]))} ${body.trim()}\n\n`
    if (tag === 'BLOCKQUOTE') return `\n\n${body.trim().replace(/^/gm, '> ')}\n\n`
    if (blockTags[tag] || ['TR', 'TH', 'TD', 'CAPTION'].includes(tag)) return `\n\n${body.trim()}\n\n`
    return body
  }

  return {
    title,
    markdown: [...externalUi.map(render), children(body).trim(), ...extraDialogs.map((dialog) =>
      uiBlock('dialog', { id: dialog.id, title: dialog.title }))].filter(Boolean).join('\n\n').trim(),
    ...(dialogs.length ? { dialogs: Object.fromEntries(dialogs.map((dialog) => [dialog.id, {
      title: dialog.title, html: dialog.html, baseUrl: documentUrl,
      ...(dialog.element.id ? { sourceId: dialog.element.id } : {}),
    }])) } : {}),
    ...(headingIds.size ? { headingIds: Object.fromEntries(headingIds) } : {}),
  }
}

export function parseDeferredContent(text: string, baseUrl?: string, dialogs?: Record<string, DeferredDialog>, headingIds?: Record<string, string>) {
  return htmlMarkdown(text, false, baseUrl, dialogs, headingIds)
}

export function parseLocalContent(text: string, fileName: string): ParsedContent {
  const extension = fileName.match(/\.([^.]+)$/)?.[1].toLowerCase()
  if (!extension || !['txt', 'md', 'markdown', 'html', 'htm'].includes(extension)) {
    throw new Error('不支持的文件类型，请选择 TXT、MD 或 HTML 文件。')
  }
  if (!text.trim()) throw new Error('网页未包含可读取的正文。')
  const fileTitle = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim() || '本地文档'
  if (extension === 'txt') {
    const markdown = text.split(/\r\n?|\n/).map((line) => line.trim()
      ? literalMarkdown(line).replace(/^[ \t]+/, (indent) => indent.replace(/ /g, '&#32;').replace(/\t/g, '&#9;')) + '  '
      : '').join('\n').trimEnd()
    return { title: fileTitle, markdown }
  }
  if (extension === 'md' || extension === 'markdown') {
    return { title: text.match(/^#\s+(.+?)\s*#*\s*$/m)?.[1] || fileTitle, markdown: text }
  }
  const parsed = htmlMarkdown(text)
  if (!parsed.markdown) throw new Error('HTML 中没有可读取的正文。')
  return { ...parsed, title: parsed.title || fileTitle }
}

export function parseWebContent(text: string, fileName: string, sourceUrl?: string) {
  if (!fileName.endsWith('.html')) return parseLocalContent(text, fileName)
  const parsed = htmlMarkdown(text, true, sourceUrl)
  if (!parsed.markdown) throw new Error('网页未包含可读取的正文；目标页可能仍在加载、需要验证码，或正文需要点击/滚动后才出现。')
  return { ...parsed, title: parsed.title || '网页文章' }
}
