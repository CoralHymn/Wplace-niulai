/** 冒烟测试 v2（主世界可观测版）：
 *  1) 桌宠挂载：DOM 里有 z-index 99999 的根节点
 *  2) 墨水触发：模拟 /me 消息（count 递减）→ <html data-niulai-shout> 出现「墨水」喊叫
 *  3) 点击触发：CDP 真实鼠标点击多次 → 出现「click」喊叫
 *  4) 截图存档
 * 用法：node smoke.mjs [port]
 */
const port = process.argv[2] || '9222'
const CDP = `http://127.0.0.1:${port}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  for (let i = 0; i < 40; i++) {
    try { await fetch(`${CDP}/json/version`); break } catch { await sleep(500) }
  }
  const tabs = await (await fetch(`${CDP}/json/list`)).json()
  let tab = tabs.find((t) => t.url?.includes('wplace.live') && t.type === 'page')
  if (!tab) tab = await (await fetch(`${CDP}/json/new?${encodeURIComponent('https://wplace.live/')}`, { method: 'PUT' })).json()
  await sleep(1000)

  const ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  let id = 0; const pending = new Map()
  const consoleLogs = []
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return }
    if (m.method === 'Runtime.consoleAPICalled') {
      consoleLogs.push((m.params.args || []).map((a) => a.value ?? a.description).join(' '))
    }
  }
  const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })) })
  await send('Runtime.enable')
  await send('Page.enable')
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true })
    if (r.result?.exceptionDetails) throw new Error(`eval: ${JSON.stringify(r.result.exceptionDetails)}`)
    return r.result?.result?.value
  }

  // 强制刷新以加载最新 content.js
  await send('Page.reload', { ignoreCache: true })
  await sleep(1500)

  // 1) 等桌宠挂载
  let mounted = false
  for (let i = 0; i < 40; i++) {
    if (await evalJs(`document.querySelectorAll('div').length && [...document.querySelectorAll('div')].filter(d => d.style.zIndex === '99999').length >= 1`)) { mounted = true; break }
    await sleep(500)
  }
  console.log('[1] PET MOUNTED:', mounted)
  const btnStrip = await evalJs(`([...document.querySelectorAll('button')].filter(b => b.style.zIndex === '99998').map(b => ({ t: b.textContent.trim(), x: Math.round(b.getBoundingClientRect().left), y: Math.round(b.getBoundingClientRect().top), w: Math.round(b.getBoundingClientRect().width) })))`)
  console.log('[1] 扩展按钮:', JSON.stringify(btnStrip))
  if (!mounted) throw new Error('桌宠未挂载')

  const readStats = async () => {
    const v = await evalJs(`document.documentElement.getAttribute('data-niulai-stats')`)
    try { return v ? JSON.parse(v) : null } catch { return null }
  }

  // 2) 墨水触发：连续递减模拟，断言语义 = inkShouts 增加
  const stats0 = (await readStats()) || { inkShouts: 0 }
  const postMe = (count) => evalJs(`window.postMessage({source:'niulai-game-pet', endpoint:'https://wplace.live/api/me?t='+Date.now(), jsonData:{id:1,name:'smoke',charges:{count:${count}}}},'*')`)
  await postMe(60); await sleep(350)
  await postMe(58.5); await sleep(350)
  await postMe(55); await sleep(350)
  await postMe(50)
  let inkHit = false
  for (let i = 0; i < 16; i++) {
    const s = await readStats()
    if (s && s.inkShouts > (stats0.inkShouts || 0)) { inkHit = true; break }
    await sleep(250)
  }
  console.log('[2] INK stats:', JSON.stringify(await readStats()), '=> hit:', inkHit)

  // 3) 点击触发：多点随机位置，断言 clickShouts 增加
  const stats1 = (await readStats()) || { clickShouts: 0 }
  const w = await evalJs('window.innerWidth'), h = await evalJs('window.innerHeight')
  for (let i = 0; i < 24; i++) {
    const x = Math.floor(w * (0.25 + 0.5 * Math.random()))
    const y = Math.floor(h * (0.25 + 0.5 * Math.random()))
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    await sleep(90)
  }
  let clickHit = false
  for (let i = 0; i < 12; i++) {
    const s = await readStats()
    if (s && s.clickShouts > (stats1.clickShouts || 0)) { clickHit = true; break }
    await sleep(250)
  }
  console.log('[3] CLICK stats:', JSON.stringify(await readStats()), '=> hit:', clickHit)

  // 4) 截图
  await sleep(600)
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  const { writeFileSync } = await import('node:fs')
  writeFileSync('E:/tmp/smoke-wplace.png', Buffer.from(shot.result.data, 'base64'))
  console.log('[4] screenshot: E:/tmp/smoke-wplace.png')

  const niu = consoleLogs.filter((l) => l.includes('[niulai-game]')).slice(-15)
  console.log('[logs]', JSON.stringify(niu, null, 1))

  const ok = mounted && !!inkHit && !!clickHit
  console.log(ok ? 'SMOKE OK ✓' : 'SMOKE PARTIAL（见上）')
  ws.close()
  process.exit(ok ? 0 : 2)
}
main().catch((e) => { console.error('SMOKE FAIL ✗', e.message || e); process.exit(1) })