/** 诊断：扩展是否加载 + content script 是否执行/报错。 */
const port = process.argv[2] || '9222'
const CDP = `http://127.0.0.1:${port}`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  // 1) 浏览器活着？
  let ver
  try { ver = await (await fetch(`${CDP}/json/version`)).json(); console.log('[browser]', ver.Browser) }
  catch (e) { console.log('[browser] CDP down:', e.message); return }

  // 2) chrome://extensions 页面里有没有我们的扩展
  try {
    const tab = await (await fetch(`${CDP}/json/new?${encodeURIComponent('chrome://extensions/')}`, { method: 'PUT' })).json()
    const ws = new WebSocket(tab.webSocketDebuggerUrl)
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
    let id = 0; const pending = new Map()
    ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } }
    const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })) })
    await send('Runtime.enable')
    await sleep(2500)
    const r = await send('Runtime.evaluate', { expression: `document.body.innerText`, returnByValue: true })
    const txt = r.result?.result?.value || ''
    const hits = txt.split('\n').filter((l) => /牛来|niulai|Wplace 版|扩展/i.test(l)).slice(0, 12)
    console.log('[extensions-page] 相关行:', JSON.stringify(hits))
    const names = txt.match(/牛来桌宠[^\n]*/g)
    console.log('[extensions-page] 名称匹配:', names ? names.slice(0, 5) : '未找到')
    ws.close()
  } catch (e) { console.log('[extensions-page] FAIL:', e.message) }

  // 3) wplace.live 页面上 content script 的报错
  try {
    const tab = await (await fetch(`${CDP}/json/new?${encodeURIComponent('https://wplace.live/')}`, { method: 'PUT' })).json()
    const ws = new WebSocket(tab.webSocketDebuggerUrl)
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
    let id = 0; const pending = new Map()
    const logs = []
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data)
      if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return }
      if (m.method === 'Runtime.exceptionThrown') logs.push('[exception] ' + JSON.stringify(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text).slice(0, 400))
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') logs.push('[console.error] ' + (m.params.args || []).map(a => a.value ?? a.description).join(' ').slice(0, 300))
    }
    const send = (method, params = {}) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })) })
    await send('Runtime.enable')
    await send('Page.enable')
    await sleep(9000)
    const r = await send('Runtime.evaluate', {
      expression: `({
        hasHandle: typeof window.__niulaiGame,
        hasPetDebug: typeof window.__niulai,
        petRoots: [...document.querySelectorAll('div')].filter(d => d.style.zIndex === '99999').length,
        isTrustedCheck: true,
      })`,
      returnByValue: true,
    })
    console.log('[wplace] state:', JSON.stringify(r.result?.result?.value))
    console.log('[wplace] logs:\n' + (logs.length ? logs.join('\n') : '(无异常/错误)'))
    ws.close()
  } catch (e) { console.log('[wplace] FAIL:', e.message) }
}
main().catch((e) => console.error('DIAG FAIL', e))