/** 抓取 wplace.live 的 UI 布局：固定定位控件盘点 + 截图。 */
const port = process.argv[2] || '9222'
const CDP = `http://127.0.0.1:${port}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  let tabs
  try { tabs = await (await fetch(`${CDP}/json/list`)).json() } catch (e) { console.log('CDP down:', e.message); return }
  // 找 wplace 标签页，没有就开一个
  let tab = tabs.find((t) => t.url?.includes('wplace.live') && t.type === 'page')
  if (!tab) {
    tab = await (await fetch(`${CDP}/json/new?${encodeURIComponent('https://wplace.live/')}`, { method: 'PUT' })).json()
    await sleep(4000)
  }
  console.log('tab:', tab.url, '| title:', tab.title)

  const ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0; const pending = new Map()
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
  const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })) })
  await send('Runtime.enable')
  await send('Page.enable')
  await sleep(2500)

  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true })
    return r.result?.result?.value
  }

  // 1) 扩展自身状态
  console.log('[ext] __niulaiGame:', await evalJs('typeof window.__niulaiGame'))
  console.log('[ext] __niulai:', await evalJs('typeof window.__niulai'))
  console.log('[ext] petRoots:', await evalJs(`[...document.querySelectorAll('div')].filter(d => d.style.zIndex === '99999').length`))

  // 2) 页面固定定位控件盘点（四角区域 + z-index + 尺寸 + 文本/图标线索）
  const inv = await evalJs(`(() => {
    const out = []
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el)
      if (cs.position !== 'fixed' && cs.position !== 'absolute') continue
      const r = el.getBoundingClientRect()
      if (r.width < 8 || r.height < 8) continue
      if (r.top > innerHeight || r.bottom < 0 || r.left > innerWidth || r.right < 0) continue
      const z = parseInt(cs.zIndex, 10)
      const region = r.top < 90 && r.left < 90 ? 'TL' : r.top < 90 && r.right > innerWidth - 90 ? 'TR' : r.bottom > innerHeight - 90 && r.left < 90 ? 'BL' : r.bottom > innerHeight - 90 && r.right > innerWidth - 90 ? 'BR' : r.top < 90 ? 'TOP' : r.bottom > innerHeight - 90 ? 'BOT' : r.left < 90 ? 'LEFT' : r.right > innerWidth - 90 ? 'RIGHT' : 'MID'
      out.push({
        region, z,
        x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
        cls: (el.className && typeof el.className === 'string') ? el.className.slice(0, 60) : '',
        tag: el.tagName.toLowerCase(),
        txt: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
      })
    }
    return out
  })()`)
  console.log('[ui] fixed/absolute 控件数:', inv?.length)
  const corners = (inv || []).filter((i) => ['TL','TR','BL','BR'].includes(i.region))
  console.log('[ui] 四角控件:')
  for (const c of corners) console.log('   ', JSON.stringify(c))
  const top = (inv || []).filter((i) => i.region === 'TOP')
  console.log('[ui] 顶边其余控件:', top.length)
  for (const c of top.slice(0, 12)) console.log('   ', JSON.stringify(c))
  const bot = (inv || []).filter((i) => i.region === 'BOT')
  console.log('[ui] 底边其余控件:', bot.length)
  for (const c of bot.slice(0, 12)) console.log('   ', JSON.stringify(c))

  // 3) viewport + 截图
  const vp = await evalJs(`({ w: innerWidth, h: innerHeight })`)
  console.log('[ui] viewport:', JSON.stringify(vp))
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  const { writeFileSync } = await import('node:fs')
  writeFileSync('E:/tmp/wplace-ui.png', Buffer.from(shot.result.data, 'base64'))
  console.log('[ui] screenshot: E:/tmp/wplace-ui.png')
  ws.close()
}
main().catch((e) => console.error('FAIL', e))