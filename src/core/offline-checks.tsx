import { renderToStaticMarkup } from 'react-dom/server'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ExcelSkin } from '../skins/excel'
import { parseLocalContent, parseWebContent } from './local-import'
import { normalizeWebUrl } from './web-read'
import type { DocumentRecord } from './types'
import { skinDefinitions, skins } from '../skins'
import { MarkdownContent, highlightMarkdownLine, splitMarkdownForChat } from '../skins/shared'
import { SkinControlsProvider } from '../skins/controls'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`离线检查失败：${message}`)
}

function fragment(html: string): DocumentFragment {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content
}

// Bundle this entry as an IIFE with Vite write:false, inject into the built file:// page,
// then call the bundle's exported runOfflineChecks(); no dev server is required.
// Also record browser network traffic: no request to offline-check.invalid is allowed.
export async function runOfflineChecks() {
  let executed = false
  const markExecuted = () => { executed = true }
  document.addEventListener('offline-import-executed', markExecuted)
  const remote = 'https://offline-check.invalid'
  const resources: string[] = []
  const observer = new PerformanceObserver((list) => {
    resources.push(...list.getEntries().map((entry) => entry.name).filter((name) => name.startsWith(remote)))
  })
  observer.observe({ type: 'resource' })
  try {
    assert(normalizeWebUrl(' example.com/article ') === 'https://example.com/article', '缺省协议采用 HTTPS')
    for (const input of ['', 'javascript:alert(1)', 'file:///etc/passwd', 'https://user:password@example.com']) {
      let rejected = false
      try { normalizeWebUrl(input) } catch { rejected = true }
      assert(rejected, '拒绝不安全网址或内嵌凭据')
    }
    const web = parseWebContent('<title>网页标题</title><nav>导航噪声</nav><main><h1>正文</h1><p>网页尾段</p><script>throw 1</script></main>', 'page.html')
    assert(web.title === '网页标题' && web.markdown.includes('网页尾段') && !web.markdown.includes('导航噪声') && !web.markdown.includes('throw 1'), '网页正文在本机提取且不执行脚本')
    const relative = parseWebContent('<base href="../assets/"><main><a href="../chapter?q=(next)">下一章</a><a href="javascript:alert(1)">不可执行</a><img src="cover.png" alt="封面"></main>', 'page.html', `${remote}/book/index.html`)
    const relativeSurface = fragment(renderToStaticMarkup(<MarkdownContent markdown={relative.markdown} />))
    assert(relativeSurface.querySelector('a')?.getAttribute('href') === `${remote}/chapter?q=%28next%29` && relativeSurface.querySelectorAll('a').length === 1, '相对链接按页面基址解析且拒绝脚本协议')
    assert(relativeSurface.querySelector('button.reader-lazy-image')?.textContent?.includes('封面') && !relativeSurface.querySelector('img'), '图片默认显示加载按钮且不请求资源')

    const interactive = parseWebContent(`<title>交互页面</title><base href="/docs/v2/"><header role="banner"><form role="search" action="/search?lang=zh&amp;q=old" method="get">
      <label>关键词<input type="search" name="q" value="预填搜索" placeholder="搜索"></label>
      <label><input type="checkbox" name="archived" checked>包含归档</label>
      <select name="order"><option value="new" selected>最新</option><option value="old">最早</option><optgroup disabled><option value="no">禁用选项</option></optgroup></select>
      <fieldset disabled><legend><label>第一图例<input name="legend" value="enabled"></label></legend><label>禁用字段<input name="disabled" value="excluded"></label></fieldset>
      <button type="submit">搜索</button><button type="submit" formaction="/alternate?tab=1" name="mode" value="advanced">高级搜索</button><button type="reset">清除</button><button type="button">表单脚本动作</button></form></header>
      <main><article><h1>主要内容</h1><p>正文链接 <a href="/next">下一页</a></p>
      <button type="button">未支持的脚本按钮</button><button aria-controls="help" aria-haspopup="dialog">帮助</button></article>
      <dialog id="help"><h2>帮助说明</h2><p>点击后才转换的弹窗内容</p>
      <form action="dialog-search" method="get"><label>弹窗关键词<input type="search" name="term"></label><button type="submit">查询</button></form>
      <a href="guide">帮助链接</a><script>throw new Error('dialog code executed')</script></dialog></main>`, 'interactive.html', `${remote}/article`)
    const interactiveHtml = renderToStaticMarkup(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {}, dialogs: interactive.dialogs }}>
      <MarkdownContent markdown={interactive.markdown} baseUrl={`${remote}/article`} />
    </SkinControlsProvider>)
    const interactiveSurface = fragment(interactiveHtml)
    assert(interactiveSurface.querySelector('.reader-interactive-form input[name="q"]') && interactiveSurface.querySelector('.reader-dialog-launcher'), '保留主界面搜索输入和弹窗触发按钮')
    assert(interactiveSurface.querySelector<HTMLInputElement>('.reader-interactive-form input[name="archived"]')?.checked &&
      interactiveSurface.querySelector<HTMLSelectElement>('.reader-interactive-form select[name="order"]')?.value === 'new' &&
      interactiveSurface.querySelector<HTMLSelectElement>('.reader-interactive-form select[name="order"] option[value="no"]')?.disabled &&
      interactiveSurface.querySelector<HTMLInputElement>('.reader-interactive-form input[name="disabled"]')?.disabled, '保留复选框、下拉框选择和继承的禁用状态')
    assert(interactiveSurface.querySelector('.reader-inert-button:disabled') && interactiveSurface.querySelector('a[data-reader-link][href="https://offline-check.invalid/next"]'), '未识别脚本按钮保持不可执行且文章跳转仍可用')
    assert(interactiveSurface.querySelector('.reader-interactive-form .reader-form-submit[type="reset"]') && interactiveSurface.querySelector('.reader-interactive-form .reader-inert-button:disabled'), '搜索表单保留安全重置并不伪造脚本按钮事件')
    assert(!interactive.markdown.includes('点击后才转换的弹窗内容') && Object.keys(interactive.dialogs || {}).length === 1 &&
      !interactiveSurface.textContent?.includes('点击后才转换的弹窗内容'), '首屏正文不携带弹窗数据')
    const deferred = Object.values(interactive.dialogs!)[0]
    const deferredHtml = deferred.html
    let dialogReads = 0
    Object.defineProperty(deferred, 'html', { get: () => { dialogReads++; return deferredHtml } })
    const navigationCalls: string[] = []
    const interactionHost = document.createElement('div')
    document.body.append(interactionHost)
    const interactionRoot = createRoot(interactionHost)
    try {
      flushSync(() => interactionRoot.render(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {}, onNavigate: (url) => navigationCalls.push(url), dialogs: interactive.dialogs }}>
        <MarkdownContent markdown={interactive.markdown} baseUrl={`${remote}/article`} />
      </SkinControlsProvider>))
      const form = interactionHost.querySelector<HTMLFormElement>('.reader-interactive-form')!
      const search = form.querySelector<HTMLInputElement>('input[name="q"]')!
      assert(search.value === '预填搜索', '保留网页预填输入内容')
      const submitter = form.querySelector<HTMLButtonElement>('button[type="submit"]')!
      search.value = 'two words'
      const submitEvent = new Event('submit', { bubbles: true, cancelable: true })
      Object.defineProperty(submitEvent, 'submitter', { value: submitter })
      form.dispatchEvent(submitEvent)
      assert(navigationCalls[0] === `${remote}/search?lang=zh&q=two+words&archived=on&order=new&legend=enabled`, 'GET 搜索替换旧查询值、保留无关 action 参数并省略禁用字段')
      const advanced = form.querySelector<HTMLButtonElement>('button[name="mode"]')!
      const advancedEvent = new Event('submit', { bubbles: true, cancelable: true })
      Object.defineProperty(advancedEvent, 'submitter', { value: advanced })
      form.dispatchEvent(advancedEvent)
      assert(navigationCalls[1] === `${remote}/alternate?tab=1&q=two+words&archived=on&order=new&legend=enabled&mode=advanced`, '提交按钮保留覆盖地址和自身参数')
      form.querySelector<HTMLButtonElement>('button[type="reset"]')!.click()
      assert(search.value === '预填搜索', '搜索表单重置回网页预填值')
      assert(dialogReads === 0, '主界面渲染期间不访问弹窗正文')
      flushSync(() => interactionHost.querySelector<HTMLButtonElement>('.reader-dialog-launcher')!.click())
      await new Promise((resolve) => setTimeout(resolve, 0))
      const dialog = interactionHost.querySelector<HTMLDialogElement>('.reader-interactive-dialog')
      assert(dialog?.open && dialog.textContent?.includes('点击后才转换的弹窗内容'), '点击后再解析并显示原生弹窗')
      const dialogForm = dialog!.querySelector<HTMLFormElement>('.reader-interactive-dialog-body .reader-interactive-form')!
      const dialogSearch = dialogForm.querySelector<HTMLInputElement>('input[name="term"]')!
      dialogSearch.value = 'manual'
      const dialogSubmit = dialogForm.querySelector<HTMLButtonElement>('button[type="submit"]')!
      const dialogEvent = new Event('submit', { bubbles: true, cancelable: true })
      Object.defineProperty(dialogEvent, 'submitter', { value: dialogSubmit })
      dialogForm.dispatchEvent(dialogEvent)
      assert(navigationCalls[2] === `${remote}/docs/v2/dialog-search?term=manual`, '弹窗内的表单保留原网页 base 地址并通过阅读器跳转')
      assert(dialog!.querySelector('a[data-reader-link]')?.getAttribute('href') === `${remote}/docs/v2/guide`, '弹窗内相对链接保留原网页 base 地址')
      assert(!dialog!.querySelector('script') && !dialog!.textContent?.includes('dialog code executed'), '惰性弹窗解析仍移除脚本')
      flushSync(() => dialog!.dispatchEvent(new Event('cancel', { cancelable: true })))
      assert(!interactionHost.querySelector('.reader-interactive-dialog[open]'), '弹窗支持取消/关闭事件')
      flushSync(() => interactionHost.querySelector<HTMLButtonElement>('.reader-dialog-launcher')!.click())
      await new Promise((resolve) => setTimeout(resolve, 0))
      assert(Number(dialogReads) === 1, '重复打开弹窗复用首次解析结果')
      flushSync(() => interactionHost.querySelector<HTMLButtonElement>('.reader-interactive-dialog > header button')!.click())
    } finally {
      flushSync(() => interactionRoot.unmount())
      interactionHost.remove()
    }
    const sibling = parseWebContent(`<main><article><button aria-controls="first" aria-haspopup="dialog">打开第一层</button></article>
      <dialog id="first"><h2>第一层</h2><button aria-controls="second" aria-haspopup="dialog">打开第二层</button></dialog>
      <dialog id="second"><h2>第二层</h2><p>第二层正文</p></dialog></main>`, 'siblings.html', `${remote}/siblings`)
    const siblingHost = document.createElement('div')
    document.body.append(siblingHost)
    const siblingRoot = createRoot(siblingHost)
    try {
      flushSync(() => siblingRoot.render(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {}, dialogs: sibling.dialogs, headingIds: sibling.headingIds }}>
        <MarkdownContent markdown={sibling.markdown} baseUrl={`${remote}/siblings`} />
      </SkinControlsProvider>))
      const firstLauncher = [...siblingHost.querySelectorAll<HTMLButtonElement>('.reader-dialog-launcher')]
        .find((button) => button.textContent?.includes('第一层'))!
      flushSync(() => firstLauncher.click())
      await new Promise((resolve) => setTimeout(resolve, 0))
      const firstDialog = siblingHost.querySelector<HTMLDialogElement>('.reader-interactive-dialog[open]')!
      const secondLauncher = [...firstDialog.querySelectorAll<HTMLButtonElement>('.reader-dialog-launcher')]
        .find((button) => button.textContent?.includes('第二层'))!
      flushSync(() => secondLauncher.click())
      await new Promise((resolve) => setTimeout(resolve, 0))
      const openDialogs = siblingHost.querySelectorAll<HTMLDialogElement>('.reader-interactive-dialog[open]')
      assert(openDialogs.length === 2 && openDialogs[1].textContent?.includes('第二层正文'), '弹窗可延迟解析并打开兄弟弹窗')
      flushSync(() => openDialogs[1].dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true })))
      assert(firstDialog.open && !openDialogs[1].open, '取消嵌套弹窗不会关闭外层弹窗')
      flushSync(() => firstDialog.querySelector<HTMLButtonElement>('header button')!.click())
    } finally {
      flushSync(() => siblingRoot.unmount())
      siblingHost.remove()
    }
    const refreshHost = document.createElement('div')
    document.body.append(refreshHost)
    const refreshRoot = createRoot(refreshHost)
    const firstFormPayload = `\`\`\`sneakread-form
{"fields":[{"name":"q","type":"search","value":"old"}],"submitters":[]}
\`\`\``
    const refreshedFormPayload = `\`\`\`sneakread-form
{"fields":[{"name":"q","type":"search","value":"fresh"}],"submitters":[]}
\`\`\``
    try {
      flushSync(() => refreshRoot.render(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {} }}>
        <MarkdownContent markdown={firstFormPayload} />
      </SkinControlsProvider>))
      const refreshedInput = refreshHost.querySelector<HTMLInputElement>('input[name="q"]')!
      refreshedInput.value = 'dirty'
      flushSync(() => refreshRoot.render(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {} }}>
        <MarkdownContent markdown={refreshedFormPayload} />
      </SkinControlsProvider>))
      assert(refreshHost.querySelector<HTMLInputElement>('input[name="q"]')?.value === 'fresh', '刷新同一位置的表单不会保留旧输入')
    } finally {
      flushSync(() => refreshRoot.unmount())
      refreshHost.remove()
    }
    const edgeControls = parseWebContent(`<main><article>
      <form role="search" action="/table-search" method="get"><table><tr><td><label>Term<input type="search" name="term"></label></td>
        <td><button type="submit">Find</button><button type="button" aria-controls="filters" aria-haspopup="dialog">Filters</button></td></tr></table></form>
      <dialog id="filters"><h2>Filter options</h2></dialog><input type="button" value="Script action">
      </article></main>`, 'controls.html', `${remote}/controls`)
    const edgeSurface = fragment(renderToStaticMarkup(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {}, dialogs: edgeControls.dialogs }}>
      <MarkdownContent markdown={edgeControls.markdown} />
    </SkinControlsProvider>))
    assert(edgeSurface.querySelector('.reader-interactive-form input[name="term"]') && edgeSurface.querySelector('.reader-dialog-launcher')?.textContent?.includes('Filters'),
      '表格中的搜索框和表单内弹窗按钮仍可操作')
    assert(edgeSurface.querySelector('.reader-inert-button:disabled')?.textContent?.includes('Script action'), '独立脚本按钮保持安全且可辨认')
    const malformedBlock = fragment(renderToStaticMarkup(<MarkdownContent markdown={`\`\`\`sneakread-form\n{"fields":[null],"submitters":[]}\n\`\`\``} />))
    assert(malformedBlock.querySelector('pre'), '不可信的自定义块数据异常时回退为文本')
    const largeDialogText = '弹窗延迟正文。'.repeat(3000)
    const largeDialog = parseWebContent(`<main><article><h1>大型弹窗</h1><button aria-controls="large">打开</button></article><dialog id="large"><p>${largeDialogText}</p></dialog></main>`,
      'large.html', `${remote}/large`)
    assert(largeDialog.markdown.length < 1000 && Object.values(largeDialog.dialogs || {})[0]?.html.includes(largeDialogText),
      '大型弹窗正文不会进入首屏 Markdown')
    const postForm = parseWebContent('<main><form method="post" action="/search"><input name="q"><button>搜索</button></form></main>', 'post.html', `${remote}/`)
    const postSurface = fragment(renderToStaticMarkup(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {}, onNavigate: () => {} }}>
      <MarkdownContent markdown={postForm.markdown} baseUrl={`${remote}/`} />
    </SkinControlsProvider>))
    assert(postSurface.querySelector<HTMLButtonElement>('.reader-form-submit')?.disabled, '不伪造 POST 请求或泄露表单数据')
    const credentialForm = parseWebContent('<main><form role="search" action="/search"><input type="password" name="password" value="private"><input type="search" name="q"><button>搜索</button></form></main>', 'private.html', `${remote}/`)
    const credentialHtml = renderToStaticMarkup(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {}, onNavigate: () => {} }}>
      <MarkdownContent markdown={credentialForm.markdown} baseUrl={`${remote}/`} />
    </SkinControlsProvider>)
    const credentialSurface = fragment(credentialHtml)
    assert(!credentialHtml.includes('private') && credentialSurface.querySelector<HTMLInputElement>('input[type="password"]')?.value === '' &&
      credentialSurface.querySelector<HTMLButtonElement>('.reader-form-submit')?.disabled, '不回显口令或允许敏感表单提交')
    const unflaggedCredential = `\`\`\`sneakread-form
{"fields":[{"name":"password","type":"password","value":""}],"submitters":[{"label":"提交","action":"${remote}/login","method":"get"}]}
\`\`\``
    const unflaggedSurface = fragment(renderToStaticMarkup(<SkinControlsProvider value={{ activeSkin: 'word', skins, onSwitchSkin: () => {}, onNavigate: () => {} }}>
      <MarkdownContent markdown={unflaggedCredential} />
    </SkinControlsProvider>))
    assert(unflaggedSurface.querySelector<HTMLButtonElement>('.reader-form-submit')?.disabled, '口令字段即使缺少敏感标记也不可提交')

    for (const [text, name] of [['  ', '空.txt'], ['内容', '文件.pdf'], ['<script>坏代码</script>', '空.html']]) {
      let failed = false
      try { parseLocalContent(text, name) } catch (error) {
        failed = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
      }
      assert(failed, `${name} 应返回中文错误`)
    }
    const plain = '# 不是标题\n换行仍在\n\n**不是粗体**\n\n```\n\n    缩进不是代码\n\n' + '原文\n\n'.repeat(1800) + '长文尾段保留\n[不是链接](https://offline-check.invalid)'
    const txt = parseLocalContent(plain, '原文.TXT')
    for (const chunk of splitMarkdownForChat(txt.markdown)) {
      const rendered = fragment(renderToStaticMarkup(<MarkdownContent markdown={chunk} />))
      assert(!rendered.querySelector('h1,strong,pre,code,ul,ol,table'), 'TXT 不将字面标点转换为标题、粗体或代码块')
    }
    const txtRendered = fragment(renderToStaticMarkup(<MarkdownContent markdown={txt.markdown} />))
    assert(txtRendered.textContent?.includes('# 不是标题') && txtRendered.querySelector('br'), 'TXT 保留标题字面量和换行')
    assert(txtRendered.textContent?.includes('长文尾段保留'), 'TXT 保留长文尾段')
    const markdown = '# 标题\n\n**正文**\n\n[链接](https://offline-check.invalid)'
    assert(parseLocalContent(markdown, '粘贴内容.md').markdown === markdown, 'MD 不改写')

    const trigger = "document.dispatchEvent(new Event('offline-import-executed'))"
    const imported = parseLocalContent(`<!doctype html><html><head><title>本地标题</title>
      <script>${trigger}</script><script src="${remote}/script.js"></script>
      <style>@import '${remote}/style.css';</style><link rel="stylesheet" href="${remote}/link.css">
      <meta http-equiv="refresh" content="0;url=${remote}"></head><body onload="${trigger}">
      <h1>正文标题</h1><p>第一段 <b>保留文字</b></p><p>第二段</p>
      <ul><li>列表一<ul><li>嵌套项</li></ul></li><li>列表二</li></ul>
      <ol start="3"><li>有序项</li></ol>
      <table><tr><th>姓名</th><th>值</th></tr><tr><td>甲</td><td>A | B</td></tr></table>
      <a href="${remote}/link">外链文字</a><img src="${remote}/image.png" srcset="${remote}/image2.png 2x" alt="图片说明" onerror="${trigger}">
      <iframe src="${remote}/frame"></iframe><object data="${remote}/object">主动内容</object>
      <svg><image href="${remote}/svg.png" /></svg></body></html>`, '输入.html')
    const html = fragment(renderToStaticMarkup(<MarkdownContent markdown={imported.markdown} />))
    assert(imported.title === '本地标题', 'HTML 标题')
    assert(html.querySelector('h1')?.textContent === '正文标题', 'HTML 标题结构')
    assert(html.querySelectorAll('p').length >= 2 && html.textContent?.includes('第二段'), 'HTML 段落')
    assert(html.querySelectorAll('ul li').length === 3 && html.querySelector('ol')?.getAttribute('start') === '3', 'HTML 列表结构')
    assert(html.querySelectorAll('tbody td').length === 2 && html.textContent?.includes('A | B'), 'HTML 表格文字与管道符')
    assert(html.querySelector('a[data-reader-link]')?.getAttribute('href') === `${remote}/link`, '链接可点击且保留地址')
    assert(html.textContent?.includes('图片说明') && html.textContent.includes('外链文字'), '图片替代文本和链接文字')
    assert(!html.textContent?.includes('主动内容'), '主动内容必须移除')

    const body = `${markdown}\n\n![图片说明](${remote}/cached.png)\n\n| 标题 | URL |\n| --- | --- |\n| 测试 | ${remote}/table |\n\n<img src="${remote}/raw.png">\n\n<${remote}/auto>`
    const doc: DocumentRecord = {
      id: 'offline-check', title: '离线检查', sourceUrl: 'local:offline-check', markdown: body,
      fetchedAt: '2026-10-28T00:00:00Z', raw: body,
      summary: { words: 20, headings: 1, links: 1, images: 1, tables: 1 },
      fileName: '离线检查.md', skin: 'word', pageKind: 'article',
      lastOpenedAt: '2026-10-28T00:00:00Z', projectName: '本地', sizeBytes: 200,
      openCount: 1, lastSyncedAt: '2026-10-28T00:00:00Z',
    }
    assert(skinDefinitions.length === 15, '保留 15 个皮肤')
    for (const sourceUrl of ['local:offline-check', `${remote}/cached`]) {
      for (const skin of skinDefinitions) {
        const Surface = skin.Surface
        const surface = fragment(renderToStaticMarkup(<Surface doc={{ ...doc, sourceUrl, skin: skin.id }} />))
        assert(surface.querySelector('a[data-reader-link]') && !surface.querySelector('img,iframe,object,embed,script,link,source'), `${skin.id} 保留链接且默认不加载资源`)
        const interactiveSkin = fragment(renderToStaticMarkup(<SkinControlsProvider value={{ activeSkin: skin.id, skins, onSwitchSkin: () => {}, dialogs: interactive.dialogs }}>
          <Surface doc={{ ...doc, ...interactive, sourceUrl: `${remote}/article`, skin: skin.id }} />
        </SkinControlsProvider>))
        assert(interactiveSkin.querySelector('.reader-interactive-form input[name="q"]') && interactiveSkin.querySelector('.reader-dialog-launcher') &&
          !interactiveSkin.textContent?.includes('点击后才转换的弹窗内容'), `${skin.id} 保留主界面控件且延迟弹窗解析`)
        const textSurface = fragment(renderToStaticMarkup(<Surface doc={{ ...doc, title: txt.title, markdown: txt.markdown, skin: skin.id }} />))
        assert(textSurface.textContent?.includes('长文尾段保留'), `${skin.id} 不截断 TXT 尾段`)
        assert(textSurface.textContent?.includes('不是标题'), `${skin.id} 不移除 TXT 标题字面量`)
        const codeSurface = fragment(renderToStaticMarkup(<Surface doc={{ ...doc, title: '代码标题', markdown: '```\n# 代码标题\n```', skin: skin.id }} />))
        assert(codeSurface.textContent?.includes('# 代码标题'), `${skin.id} 保留代码中的标题`)
      }
    }
    const resizeHost = document.createElement('div')
    const resizeRoot = createRoot(resizeHost)
    try {
      flushSync(() => resizeRoot.render(<ExcelSkin doc={doc} />))
      const separator = resizeHost.querySelector<HTMLElement>('[role="separator"]')!
      for (const [key, expected] of [['End', 80], ['ArrowRight', 80], ['Home', 20], ['ArrowLeft', 20], ['ArrowRight', 22]] as const) {
        flushSync(() => { separator.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })) })
        assert(Number(separator.getAttribute('aria-valuenow')) === expected, 'Excel 分栏可通过键盘调整且不会超出边界')
      }
    } finally { flushSync(() => resizeRoot.unmount()) }
    const highlighted = fragment(highlightMarkdownLine(`[链接](${remote}/code) ![图](${remote}/code.png) <img src=x onerror=alert(1)>`))
    assert(!highlighted.querySelector('a,img,script'), '代码高亮不生成链接或原始 HTML')
    // ES2023 target does not provide Promise.withResolvers.
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert(!executed && resources.length === 0, '恶意 HTML 不执行、不加载远程资源')
    return { skins: skinDefinitions.length, cachedAndLocal: true, parser: 'TXT/MD/HTML', resources }
  } finally {
    document.removeEventListener('offline-import-executed', markExecuted)
    observer.disconnect()
  }
}
