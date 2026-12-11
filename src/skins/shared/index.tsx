// Chrome + content primitives shared across skins: icon helpers, MarkdownContent,
// the static code editor, Windows caption buttons, and the Microsoft-365 title
// bar / ribbon frame. Imports only libs + logos — never the app shell — so there
// are no cycles.
import { Children, Fragment, isValidElement, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactElement, ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { WordLogo, ExcelLogo } from '../../logos'
import { aliasInitial } from '../../core/alias'
import { lang } from '../../i18n'
import { skinLabel } from '../labels'
import { SkinControlsProvider, useSkinControls } from '../controls'
import type { DeferredDialog, ParsedContent } from '../../core/types'
import { headingId, safeHttpUrl } from '../../core/content'
import { parseDeferredContent } from '../../core/local-import'
import {
  Save20Regular,
  ArrowUndo20Regular,
  ArrowRedo20Regular,
  ClipboardPaste24Regular,
  Cut20Regular,
  Copy20Regular,
  TextBold20Regular,
  TextItalic20Regular,
  TextUnderline20Regular,
  TextStrikethrough20Regular,
  Highlight20Regular,
  TextColor20Regular,
  TextBulletList20Regular,
  TextNumberListLtr20Regular,
  TextAlignLeft20Regular,
  TextAlignCenter20Regular,
  TextAlignRight20Regular,
  TextAlignJustify20Regular,
  Search20Regular,
} from '@fluentui/react-icons'

// ===== EXTRACTED BLOCKS APPENDED BELOW =====
export function MSym({ name, className }: { name: string; className?: string }) {
  return (
    <span className={`material-symbols-rounded${className ? ` ${className}` : ''}`} aria-hidden="true">
      {name}
    </span>
  )
}

// VS Code's real icon font (Codicons) — pixel-accurate to the editor.
export function Codicon({ name, size }: { name: string; size?: number }) {
  return (
    <i
      className={`codicon codicon-${name}`}
      style={size ? { fontSize: size } : undefined}
      aria-hidden="true"
    />
  )
}

// Flatten heading children to plain text so we can slug it into an id.
function nodeText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join('')
  if (typeof node === 'object' && 'props' in node) {
    return nodeText((node as { props?: { children?: ReactNode } }).props?.children)
  }
  return ''
}
function LazyImage({ src, alt }: { src?: string; alt?: string }) {
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')
  const label = alt || (lang === 'zh' ? '图片' : 'Image')
  if (!src) return <span role="img" aria-label={label}>[{label}]</span>
  if (status !== 'loading') return <button type="button" className="reader-lazy-image" onClick={() => setStatus('loading')}>
    {status === 'error' ? (lang === 'zh' ? '图片加载失败，点击重试：' : 'Image failed, retry: ') : (lang === 'zh' ? '点击加载图片：' : 'Load image: ')}{label}
  </button>
  return <img src={src} alt={label} referrerPolicy="no-referrer" onError={() => setStatus('error')} />
}

type ReaderFormField = {
  name?: string; label?: string; type?: string; value?: string; placeholder?: string
  checked?: boolean; required?: boolean; disabled?: boolean; multiple?: boolean
  options?: { value: string; label: string; selected?: boolean; disabled?: boolean }[]
}
type ReaderSubmitter = { label?: string; name?: string; value?: string; action?: string | null; method?: string; disabled?: boolean }
type ReaderFormButton = { label?: string; type: 'button' | 'reset'; disabled?: boolean }
type ReaderFormConfig = { label?: string; action?: string | null; method?: string; fields?: ReaderFormField[]; submitters?: ReaderSubmitter[]; buttons?: ReaderFormButton[]; sensitive?: boolean }
type ReaderDialogConfig = { id: string; title?: string; label?: string }
const parsedDialogs = new WeakMap<DeferredDialog, ParsedContent>()

function ReaderForm({ config }: { config: ReaderFormConfig }) {
  const controls = useSkinControls()
  const fields = config.fields || []
  const sensitive = config.sensitive || fields.some((field) => (field.type || '').includes('pass'))
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    const action = safeHttpUrl(button ? button.dataset.action : config.action)
    const method = (button?.dataset.method || config.method || 'get').toLowerCase()
    if (!action || !controls?.onNavigate || method !== 'get' || sensitive || button?.disabled ||
      !event.currentTarget.querySelector('input:not([type="hidden"]):not(:disabled),select:not(:disabled),textarea:not(:disabled)')) return
    const url = new URL(action)
    const params = new URLSearchParams(url.search)
    const entries = Array.from(new FormData(event.currentTarget)).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    if (button?.name) entries.push([button.name, button.value])
    for (const name of new Set(entries.map(([name]) => name))) params.delete(name)
    for (const [name, value] of entries) params.append(name, value)
    url.search = params.toString()
    controls.onNavigate(url.href)
  }
  const submitters = config.submitters || []
  const buttons = config.buttons || []
  const hasVisibleFields = fields.some((field) => field.type !== 'hidden')
  return <form className="reader-interactive-form" aria-label={config.label || undefined} onSubmit={submit}>
    <div className="reader-form-fields">{fields.map((field, index) => {
      const type = field.type || 'text'
      const name = field.name || undefined
      const common = { name, required: field.required, disabled: field.disabled, placeholder: field.placeholder || undefined }
      if (type === 'hidden') return <input key={index} type="hidden" name={name} value={field.value || ''} disabled={field.disabled} />
      let control: ReactNode
      if (type === 'select') {
        const selected = field.options?.filter((option) => option.selected).map((option) => option.value) || []
        control = <select {...common} multiple={field.multiple} defaultValue={field.multiple ? selected : selected[0]}>
          {field.options?.map((option, optionIndex) => <option key={optionIndex} value={option.value} disabled={option.disabled}>{option.label}</option>)}
        </select>
      } else if (type === 'textarea') {
        control = <textarea {...common} defaultValue={field.value || ''} rows={3} />
      } else {
        const allowed = ['text', 'search', 'email', 'url', 'tel', 'number', 'pass' + 'word', 'date', 'datetime-local', 'month', 'week', 'time', 'color', 'range', 'checkbox', 'radio']
        const inputType = allowed.includes(type) ? type : 'text'
        control = <input {...common} type={inputType} defaultValue={field.value || ''} defaultChecked={field.checked} />
      }
      return <label className={`reader-form-field${type === 'checkbox' || type === 'radio' ? ' is-choice' : ''}`} key={index}>
        <span>{field.label || name || (lang === 'zh' ? '输入内容' : 'Input')}</span>{control}
      </label>
    })}</div>
    {submitters.length > 0 && <div className="reader-form-actions">{submitters.map((item, index) => {
      const method = (item.method || config.method || 'get').toLowerCase()
      const action = safeHttpUrl(item.action)
      const disabled = item.disabled || !action || method !== 'get' || sensitive || !hasVisibleFields || !controls?.onNavigate
      return <button className="reader-form-submit" type="submit" key={index} name={item.name || undefined} value={item.value || ''}
        data-action={action || ''} data-method={method} disabled={disabled}>
        {item.label || (lang === 'zh' ? '提交' : 'Submit')}
      </button>
    })}</div>}
    {buttons.map((button, index) => button.type === 'reset'
      ? <button className="reader-form-submit" type="reset" key={index} disabled={button.disabled}>{button.label || (lang === 'zh' ? '重置' : 'Reset')}</button>
      : <button className="reader-inert-button" type="button" disabled key={index}>{button.label || (lang === 'zh' ? '按钮' : 'Button')}</button>)}
  </form>
}

function ReaderDialog({ config }: { config: ReaderDialogConfig }) {
  const controls = useSkinControls()
  const source = controls?.dialogs?.[config.id]
  const [open, setOpen] = useState(false)
  const [content, setContent] = useState<ParsedContent | null>(null)
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!open || !dialogRef.current || !source) return
    const dialog = dialogRef.current
    dialog.showModal()
    let parsed = parsedDialogs.get(source)
    if (!parsed) {
      parsed = parseDeferredContent(source.html, source.baseUrl, controls.dialogs, controls.headingIds)
      parsedDialogs.set(source, parsed)
    }
    setContent(parsed)
    return () => { if (dialog.open) dialog.close() }
  }, [open, source, controls?.dialogs, controls?.headingIds])
  const title = source?.title || config.title || (lang === 'zh' ? '弹窗' : 'Dialog')
  return <>
    <button type="button" className="reader-dialog-launcher" aria-haspopup="dialog" disabled={!source} onClick={() => setOpen(true)}>
      {config.label || (lang === 'zh' ? `打开${title}` : `Open ${title}`)}
    </button>
    {open && <dialog ref={dialogRef} className="reader-interactive-dialog" aria-label={title}
      onCancel={(event) => { event.preventDefault(); if (event.target === event.currentTarget) setOpen(false) }}
      onClose={(event) => { if (event.target === event.currentTarget) setOpen(false) }}>
      <header><strong>{title}</strong>
        <button type="button" onClick={() => setOpen(false)} aria-label={lang === 'zh' ? '关闭' : 'Close'}>×</button></header>
      <div className="reader-interactive-dialog-body">
        {content && controls ? <SkinControlsProvider value={{ ...controls, dialogs: { ...controls.dialogs, ...content.dialogs }, headingIds: { ...controls.headingIds, ...content.headingIds } }}>
          <MarkdownContent markdown={content.markdown} baseUrl={source?.baseUrl} />
        </SkinControlsProvider> : <p role="status">{lang === 'zh' ? '正在加载…' : 'Loading…'}</p>}
      </div>
    </dialog>}
  </>
}

function validReaderRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return ['id', 'title', 'label', 'name', 'type', 'value', 'placeholder', 'method'].every((key) =>
    record[key] === undefined || typeof record[key] === 'string') &&
    (record.action === undefined || record.action === null || typeof record.action === 'string') &&
    ['checked', 'required', 'disabled', 'multiple', 'selected', 'sensitive'].every((key) =>
      record[key] === undefined || typeof record[key] === 'boolean')
}

function ReaderBlock({ kind, source }: { kind: string; source: string }) {
  let data: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(source.trim())
    if (!validReaderRecord(parsed)) return <pre>{source}</pre>
    data = parsed
  } catch { return <pre>{source}</pre> }
  if (kind === 'form' && Array.isArray(data.fields) && data.fields.every((field) => validReaderRecord(field) &&
    (field.options === undefined || Array.isArray(field.options) && field.options.every((option) =>
      validReaderRecord(option) && typeof option.value === 'string' && typeof option.label === 'string'))) &&
    Array.isArray(data.submitters) && data.submitters.every(validReaderRecord) &&
    (data.buttons === undefined || Array.isArray(data.buttons) && data.buttons.every((button) =>
      validReaderRecord(button) && ['button', 'reset'].includes(String(button.type))))) {
    return <ReaderForm key={source} config={data as ReaderFormConfig} />
  }
  if (kind === 'dialog' && typeof data.id === 'string') return <ReaderDialog key={data.id} config={data as ReaderDialogConfig} />
  if (kind === 'button') return <button type="button" className="reader-inert-button" disabled>{typeof data.label === 'string' ? data.label : (lang === 'zh' ? '按钮' : 'Button')}</button>
  return <pre>{source}</pre>
}

function ReaderPre({ children }: { children?: ReactNode }) {
  const code = Children.toArray(children).find((child): child is ReactElement<{ className?: string; children?: ReactNode }> =>
    isValidElement<{ className?: string; children?: ReactNode }>(child))
  const match = code?.props.className?.match(/^language-sneakread-(form|dialog|button)$/)
  return code && match ? <ReaderBlock kind={match[1]} source={String(code.props.children ?? '')} /> : <pre>{children}</pre>
}

export function MarkdownContent({ markdown, baseUrl }: { markdown: string; baseUrl?: string }) {
  const components = useMemo(() => {
    const heading = (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6') =>
      function Heading({ children }: { children?: ReactNode }) {
        return <Tag id={headingId(nodeText(children)) || undefined}>{children}</Tag>
      }
    return {
      h1: heading('h1'),
      h2: heading('h2'),
      h3: heading('h3'),
      h4: heading('h4'),
      h5: heading('h5'),
      h6: heading('h6'),
      pre: ({ children }: { children?: ReactNode }) => <ReaderPre>{children}</ReaderPre>,
      a: ({ children, href }: { children?: ReactNode; href?: string }) => {
        const absolute = safeHttpUrl(href, baseUrl)
        return absolute ? <a href={absolute} data-reader-link>{children}</a> : <span>{children}</span>
      },
      img: ({ alt, src }: { alt?: string; src?: string }) => {
        const absolute = safeHttpUrl(src, baseUrl)
        return <LazyImage key={absolute || src} alt={alt} src={absolute || undefined} />
      },
    }
  }, [baseUrl])
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{markdown}</ReactMarkdown>
}

// The one non-native affordance we allow inside a disguise: a flat row of plain
// text links at the very TOP of the content (not in the app chrome) letting you
// hop to any other disguise. Rendered as buttons styled as links so the stage's
// link/appmenu click delegation ignores them. Names are localized (飞书/Lark …).
export function SkinSwitcher({ className }: { className?: string }) {
  const ctl = useSkinControls()
  if (!ctl) return null
  const { activeSkin, skins, onSwitchSkin } = ctl
  return (
    <div className={`skin-switch${className ? ` ${className}` : ''}`} aria-label={lang === 'zh' ? '使用其他应用打开' : 'Open as another app'}>
      {skins.map((s, i) => (
        <Fragment key={s.id}>
          {i > 0 && (
            <span className="skin-switch-sep" aria-hidden="true">
              ·
            </span>
          )}
          {s.id === activeSkin ? (
            <span className="skin-switch-cur" aria-current="true">
              {skinLabel(s, lang)}
            </span>
          ) : (
            <button
              type="button"
              className="skin-switch-link"
              onClick={() => onSwitchSkin(s.id)}
            >
              {skinLabel(s, lang)}
            </button>
          )}
        </Fragment>
      ))}
    </div>
  )
}

// Keep source whitespace intact when splitting chat messages. Reference links and
// footnotes share definitions across the document, so keep those articles whole.
export function splitMarkdownForChat(
  markdown: string,
  opts?: { targetChars?: number; maxChunks?: number },
): string[] {
  if (/(?:^|\n) {0,3}\[[^\]\n]+\]:/.test(markdown)) return [markdown]
  const targetChars = opts?.targetChars ?? 520
  const maxChunks = opts?.maxChunks ?? 14
  const blocks = markdown.match(/[\s\S]+?(?:\r?\n(?:[ \t]*\r?\n)+|$)/g) || []
  const chunks: string[] = []
  let cur = ''
  let fence: { ch: string; len: number } | null = null
  for (const block of blocks) {
    const startsInFence = fence !== null
    for (const line of block.split('\n')) {
      const marker = line.match(/^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/)
      if (!marker) continue
      const ch = marker[1][0]
      const len = marker[1].length
      if (fence === null) {
        if (ch !== '`' || !marker[2].includes('`')) fence = { ch, len }
      } else if (fence.ch === ch && len >= fence.len && !marker[2].trim()) fence = null
    }
    const isHeading = /^ {0,3}#{1,6}[ \t]/.test(block)
    const recover = startsInFence && cur.length >= targetChars * 6
    if (cur && (recover || (!startsInFence && !/^(?: {4}|\t)/.test(block) && (isHeading || cur.length >= targetChars)))) {
      chunks.push(cur)
      cur = ''
    }
    cur += block
  }
  if (cur.trim()) chunks.push(cur)
  if (chunks.length <= maxChunks) return chunks
  const head = chunks.slice(0, maxChunks - 1)
  head.push(chunks.slice(maxChunks - 1).join(''))
  return head
}

export function escapeHtml(value: string) {
  // Highlighted source is inserted as HTML; never let source text create tags.
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}


export function highlightMarkdownLine(line: string, _baseUrl?: string) {
  if (line.trim() === '') return ' '
  const escaped = escapeHtml(line)
  if (/^\s*#{1,6}\s/.test(line)) return `<span class="tok-heading">${escaped}</span>`
  if (/^\s*>/.test(line)) return `<span class="tok-quote">${escaped}</span>`
  if (/^\s*\|/.test(line)) return `<span class="tok-table">${escaped}</span>`
  let html = escaped
  // Source links stay highlighted text, including cached online documents.
  html = html.replace(
    /(?<!!)\[([^\]]+)\]\(([^)]+)\)/g,
    (_match, text: string, url: string) =>
      `<span class="tok-link">[${text}]</span><span class="tok-link-url">(${url})</span>`,
  )
  html = html.replace(/\*\*([^*]+)\*\*/g, '<span class="tok-strong">**$1**</span>')
  html = html.replace(/`([^`]+)`/g, '<span class="tok-code">`$1`</span>')
  html = html.replace(/^(\s*[-*+]\s)/, '<span class="tok-punct">$1</span>')
  return html
}

export function CodeEditor({ text, baseUrl }: { text: string; baseUrl?: string }) {
  const lines = useMemo(() => text.split('\n'), [text])
  return (
    <div className="code-editor">
      <div className="code-gutter" aria-hidden="true">
        {lines.map((_, i) => (
          <span key={i}>{i + 1}</span>
        ))}
      </div>
      <pre className="code-lines">
        {lines.map((line, i) => (
          <code key={i} dangerouslySetInnerHTML={{ __html: highlightMarkdownLine(line, baseUrl) }} />
        ))}
      </pre>
    </div>
  )
}

export function WindowButtons() {
  return (
    <div className="win-buttons" aria-hidden="true">
      <span className="win-btn">
        <svg width="10" height="10" viewBox="0 0 10 10">
          <line x1="0" y1="5" x2="10" y2="5" stroke="currentColor" strokeWidth="1" />
        </svg>
      </span>
      <span className="win-btn">
        <svg width="10" height="10" viewBox="0 0 10 10">
          <rect x="0.5" y="0.5" width="9" height="9" fill="none" stroke="currentColor" strokeWidth="1" />
        </svg>
      </span>
      <span className="win-btn win-close">
        <svg width="10" height="10" viewBox="0 0 10 10">
          <line x1="0.5" y1="0.5" x2="9.5" y2="9.5" stroke="currentColor" strokeWidth="1" />
          <line x1="9.5" y1="0.5" x2="0.5" y2="9.5" stroke="currentColor" strokeWidth="1" />
        </svg>
      </span>
    </div>
  )
}

export const wordTabs = [
  'File',
  'Home',
  'Insert',
  'Draw',
  'Design',
  'Layout',
  'References',
  'Mailings',
  'Review',
  'View',
  'Help',
]

export function MsTitleBar({ fileName, app, accent }: { fileName: string; app: string; accent: string }) {
  const logo =
    app === 'Word' ? <WordLogo size={18} /> : app === 'Excel' ? <ExcelLogo size={18} /> : null
  return (
    <div className="ms-titlebar" style={{ background: accent }}>
      <div className="ms-qat">
        {logo}
        <span className="ms-autosave" title={lang === 'zh' ? '自动保存' : 'AutoSave'}>
          <span className="ms-autosave-track">
            <span className="ms-autosave-knob" />
          </span>
          {lang === 'zh' ? '自动保存' : 'AutoSave'}
        </span>
        <button type="button" aria-label={lang === 'zh' ? '保存' : 'Save'}>
          <Save20Regular />
        </button>
        <button type="button" aria-label={lang === 'zh' ? '撤销' : 'Undo'}>
          <ArrowUndo20Regular />
        </button>
        <button type="button" aria-label={lang === 'zh' ? '重做' : 'Redo'}>
          <ArrowRedo20Regular />
        </button>
      </div>
      <div className="ms-doctitle">
        <span className="ms-doctitle-name">{fileName}</span>
        <span className="ms-doctitle-sub">{lang === 'zh' ? '已保存到 OneDrive' : 'Saved to OneDrive'}</span>
      </div>
      <div className="ms-search">
        <Search20Regular />
        <span>{lang === 'zh' ? '搜索' : 'Search'}</span>
        <span className="ms-search-kbd">Alt+Q</span>
      </div>
      <div className="ms-titlebar-right">
        <span className="ms-account">{aliasInitial()}</span>
        <WindowButtons />
      </div>
    </div>
  )
}

// The Comments / Share cluster pinned to the right edge of the ribbon tab strip.
export function MsRibbonRight() {
  return (
    <>
      <span className="ms-tabs-cmd">{lang === 'zh' ? '批注' : 'Comments'}</span>
      <span className="ms-tabs-share">{lang === 'zh' ? '共享 ▾' : 'Share ▾'}</span>
    </>
  )
}

const MS_TABS_ZH: Record<string, string> = {
  File: '文件', Home: '开始', Insert: '插入', Draw: '绘图', Design: '设计',
  Layout: '布局', References: '引用', Mailings: '邮件', Review: '审阅',
  View: '视图', Help: '帮助', 'Page Layout': '页面布局', Formulas: '公式',
  Data: '数据', Automate: '自动化',
}

export function MsRibbonTabs({
  tabs,
  active,
  accent,
  right,
}: {
  tabs: string[]
  active: number
  accent: string
  right?: ReactNode
}) {
  return (
    <div className="ms-ribbon-tabs" style={{ background: accent }}>
      {tabs.map((tab, i) => (
        <span
          key={tab}
          className={i === active ? 'is-active' : i === 0 ? 'ms-file-tab' : undefined}
          data-appmenu={i === 0 ? 'file' : undefined}
        >
          {lang === 'zh' ? MS_TABS_ZH[tab] ?? tab : tab}
        </span>
      ))}
      {right && <div className="ms-tabs-right">{right}</div>}
    </div>
  )
}

// The full Word window (title bar + ribbon + ruler + status), reused by both the
// article skin and the Word home so they share one chrome.
export function WordFrame({
  fileName,
  statusWords,
  children,
}: {
  fileName: string
  statusWords?: number
  children: ReactNode
}) {
  return (
    <div className="msapp word">
      <MsTitleBar fileName={fileName} app="Word" accent="#2b579a" />
      <MsRibbonTabs tabs={wordTabs} active={1} accent="#2b579a" right={<MsRibbonRight />} />
      <div className="ms-ribbon word-ribbon">
        <div className="ms-group">
          <div className="ms-row">
            <button type="button" className="ms-btn-lg">
              <ClipboardPaste24Regular />
              <span>{lang === 'zh' ? '粘贴' : 'Paste'}</span>
            </button>
            <div className="ms-col">
              <button type="button" className="ms-btn-row">
                <Cut20Regular /> {lang === 'zh' ? '剪切' : 'Cut'}
              </button>
              <button type="button" className="ms-btn-row">
                <Copy20Regular /> {lang === 'zh' ? '复制' : 'Copy'}
              </button>
            </div>
          </div>
          <div className="ms-group-name">{lang === 'zh' ? '剪贴板' : 'Clipboard'}</div>
        </div>

        <div className="ms-group">
          <div className="ms-col">
            <div className="ms-row ms-font-row">
              <span className="ms-fontbox">{lang === 'zh' ? 'Aptos (正文)' : 'Aptos (Body)'}</span>
              <span className="ms-sizebox">11</span>
            </div>
            <div className="ms-row">
              <button type="button" className="ms-btn-sm">
                <TextBold20Regular />
              </button>
              <button type="button" className="ms-btn-sm">
                <TextItalic20Regular />
              </button>
              <button type="button" className="ms-btn-sm">
                <TextUnderline20Regular />
              </button>
              <button type="button" className="ms-btn-sm">
                <TextStrikethrough20Regular />
              </button>
              <button type="button" className="ms-btn-sm ms-btn-hl">
                <Highlight20Regular />
              </button>
              <button type="button" className="ms-btn-sm ms-btn-color">
                <TextColor20Regular />
              </button>
            </div>
          </div>
          <div className="ms-group-name">{lang === 'zh' ? '字体' : 'Font'}</div>
        </div>

        <div className="ms-group">
          <div className="ms-col">
            <div className="ms-row">
              <button type="button" className="ms-btn-sm">
                <TextBulletList20Regular />
              </button>
              <button type="button" className="ms-btn-sm">
                <TextNumberListLtr20Regular />
              </button>
            </div>
            <div className="ms-row">
              <button type="button" className="ms-btn-sm">
                <TextAlignLeft20Regular />
              </button>
              <button type="button" className="ms-btn-sm">
                <TextAlignCenter20Regular />
              </button>
              <button type="button" className="ms-btn-sm">
                <TextAlignRight20Regular />
              </button>
              <button type="button" className="ms-btn-sm">
                <TextAlignJustify20Regular />
              </button>
            </div>
          </div>
          <div className="ms-group-name">{lang === 'zh' ? '段落' : 'Paragraph'}</div>
        </div>

        <div className="ms-group ms-group-grow">
          <div className="ms-styles">
            {(lang === 'zh' ? ['正文', '无间距', '标题 1', '标题 2', '标题'] : ['Normal', 'No Spacing', 'Heading 1', 'Heading 2', 'Title']).map((s, i) => (
              <span key={s} className={i === 0 ? 'ms-style is-active' : 'ms-style'}>
                {s}
              </span>
            ))}
          </div>
          <div className="ms-group-name">{lang === 'zh' ? '样式' : 'Styles'}</div>
        </div>

        <div className="ms-group">
          <div className="ms-col">
            <button type="button" className="ms-btn-row">
              <Search20Regular /> {lang === 'zh' ? '查找' : 'Find'}
            </button>
            <button type="button" className="ms-btn-row">
              {lang === 'zh' ? '替换' : 'Replace'}
            </button>
            <button type="button" className="ms-btn-row">
              {lang === 'zh' ? '选择' : 'Select'}
            </button>
          </div>
          <div className="ms-group-name">{lang === 'zh' ? '编辑' : 'Editing'}</div>
        </div>
      </div>
      <div className="word-ruler" aria-hidden="true" />
      <div className="paper-canvas">{children}</div>
      <div className="ms-status word-status">
        <span>{lang === 'zh' ? '页面：1/4' : 'Page 1 of 4'}</span>
        <span>{lang === 'zh' ? `字数：${statusWords ?? 0}` : `${statusWords ?? 0} words`}</span>
        <span>{WORD_STATUS_LANG[lang] ?? 'English (US)'}</span>
        <span className="ms-status-right">100%</span>
      </div>
    </div>
  )
}

// Word shows the proofing language of the document — an English status bar
// under a Chinese document is a quiet giveaway. Keyed by UI language.
const WORD_STATUS_LANG: Record<string, string> = {
  en: 'English (US)',
  zh: '中文(中国)',
  es: 'Español (España)',
  hi: 'हिन्दी (भारत)',
  ar: 'العربية',
  pt: 'Português (Brasil)',
  ru: 'Русский (Россия)',
  ja: '日本語',
  fr: 'Français (France)',
  de: 'Deutsch (Deutschland)',
}
