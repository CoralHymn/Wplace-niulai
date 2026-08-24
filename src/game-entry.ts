/**
 * 牛来桌宠 · Chrome 扩展版游戏入口（wplace.live）。
 *
 * 改编自 dsh-niulai-pet（MIT, https://github.com/whitefirer/dsh-niulai-pet）
 * 的 src/client/demo.ts：与在线试玩页同一套 pet.ts + SKINS 注册表，
 * 唯一差别是把「模拟 agent 任务卡片」（mountSim）换成游戏触发：
 *   - 墨水触发：注入 fetch 拦截器（页面主世界）→ postMessage 回内容脚本，
 *     解析 /me 接口的 charges.count，发现墨水减少（用了墨水）就全员喊妈；
 *   - 点击触发：捕获阶段监听页面点击（排除宠物自身/扩展 UI 层），
 *     按概率（默认 20%，可在弹窗面板调）喊一声。
 *
 * 产物 dist/content.js（esbuild iife，素材 dataurl 内联），由 manifest.json
 * 的 content_scripts 注入 https://wplace.live/*。
 */

import { SKINS } from '../../dsh-niulai-pet/src/client/skins.js'
import { BUILTIN_PACKS, applyVariant, expandCharacters, parsePack, PackParseError } from '../../dsh-niulai-pet/src/client/packs.js'
import type { CharacterDef } from '../../dsh-niulai-pet/src/client/packs.js'
import { mountPet, type PetHandle, type SkinDef } from '../../dsh-niulai-pet/src/client/pet.js'
import { ConfigStore } from '../../dsh-niulai-pet/src/client/config.js'
import { voiceCapable } from '../../dsh-niulai-pet/src/client/voice.js'
import { FAMILY_LEFT, FAMILY_RIGHT, FAMILY_LAYERED_WINGS, layoutLayered, layoutUniform } from '../../dsh-niulai-pet/src/client/family.js'

// ============================================================
// 游戏触发：墨水（/me charges 减少）+ 点击页面元素
// ============================================================

interface GameConfig {
  /** 墨水减少就喊 */
  inkShout: boolean
  /** 墨水减少超过该值才算「用了墨水」（charges 单位） */
  inkThreshold: number
  /** 点击页面元素就喊（概率触发） */
  clickShout: boolean
  /** 点击触发概率 0-100 */
  clickChance: number
  /** 是否显示左侧扩展角标按钮 */
  showButtons: boolean
}

const DEFAULT_CONFIG: GameConfig = {
  inkShout: true,
  inkThreshold: 0.1,
  clickShout: true,
  clickChance: 20,
  /** 是否显示左侧扩展角标按钮（藏起来后只用宠物右键菜单） */
  showButtons: true,
}

/** 触发统计（window.__niulaiGame.stats 可查，弹窗/控制台调试用）。 */
interface InkStats {
  inkEvents: number
  inkDecreases: number
  inkShouts: number
  clickShouts: number
}

const stats: InkStats = { inkEvents: 0, inkDecreases: 0, inkShouts: 0, clickShouts: 0 }

let cfg: GameConfig = { ...DEFAULT_CONFIG }
let lastInk: number | null = null

/** 全员广播喊（与 demo 任务完成一致：多只/全家福列队时全员喊）。 */
let allPets: () => PetHandle[] = () => []

function shoutAll(reason: string): void {
  const pets = allPets()
  for (const h of pets) h.celebrate()
  // 面包屑：隔离世界的 stats 主世界读不到，写 DOM 属性供冒烟/调试/弹窗观测
  document.documentElement.setAttribute('data-niulai-shout', JSON.stringify({ t: Date.now(), reason, pets: pets.length }))
  // eslint-disable-next-line no-console
  console.log(`[niulai-game] 喊！(${reason}) × ${pets.length}`)
}

/** 注入 fetch 拦截器到页面主世界（与用户现有 ink-monitor 脚本同款机制）。 */
function injectFetchHook(): void {
  const script = document.createElement('script')
  script.textContent = `(${function (): void {
    const originalFetch = window.fetch
    window.fetch = async function (...args: unknown[]): Promise<Response> {
      const response = await originalFetch.apply(this, args)
      const cloned = response.clone()
      const url = args[0] instanceof Request ? args[0].url : String(args[0] || '')
      const contentType = cloned.headers.get('content-type') || ''
      if (contentType.includes('application/json')) {
        cloned.json().then((data: unknown) => {
          window.postMessage({
            source: 'niulai-game-pet',
            endpoint: url,
            jsonData: data,
          }, '*')
        }).catch(() => undefined)
      }
      return response
    }
  }})();`
  ;(document.documentElement || document.body).appendChild(script)
  script.remove()
}

/** 解析 /me 响应（页面主世界 postMessage 过来的），墨水减少 → 喊。
 *  兼容两种来源：本扩展注入的 fetch 钩子（niulai-game-pet），
 *  以及用户已有的 ink-monitor 油猴脚本（ink-monitor）。 */
function onWindowMessage(ev: MessageEvent): void {
  const data = ev.data
  if (!data || typeof data !== 'object') return
  if (data.source !== 'niulai-game-pet' && data.source !== 'ink-monitor') return
  if (!data.endpoint || !data.jsonData) return
  const segments = String(data.endpoint).split('?')[0].split('/').filter(Boolean)
  if (segments[segments.length - 1] !== 'me') return
  stats.inkEvents++
  const charges = (data.jsonData as { charges?: { count?: unknown } } | null)?.charges
  if (!charges || charges.count == null) return
  const count = Number(charges.count)
  if (!Number.isFinite(count)) return
  if (lastInk === null) { lastInk = count; return } // 首帧只记基线，不喊
  const delta = lastInk - count
  lastInk = count
  // eslint-disable-next-line no-console
  console.log(`[niulai-game] /me: count=${count} delta=${delta.toFixed(3)} (inkShout=${cfg.inkShout}, thr=${cfg.inkThreshold})`)
  if (delta <= 0) return // 只认减少（用了墨水）；回墨/不动不喊
  stats.inkDecreases++
  if (cfg.inkShout && delta >= cfg.inkThreshold && !document.hidden) {
    stats.inkShouts++
    shoutAll(`墨水 -${delta.toFixed(2)}`)
  } else {
    // eslint-disable-next-line no-console
    console.log(`[niulai-game] 墨水未喊: delta=${delta.toFixed(3)} inkShout=${cfg.inkShout} thr=${cfg.inkThreshold} hidden=${document.hidden}`)
  }
  mirrorStats()
}

/** 隔离世界的 stats 主世界读不到，镜像到 <html data-niulai-stats> 供冒烟/调试。 */
function mirrorStats(): void {
  document.documentElement.setAttribute('data-niulai-stats', JSON.stringify(stats))
}

/** 是否点到了宠物/扩展自己的 UI 层（z-index ≥ 99990 的浮层），是则不算「点击页面」。 */
function isPetLayer(e: Event): boolean {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : []
  for (const el of path) {
    if (!(el instanceof Element)) continue
    if (el instanceof HTMLElement) {
      const z = parseInt(el.style.zIndex, 10)
      if (Number.isFinite(z) && z >= 99990) return true
    }
    if (/\bz-index:\s*99\d\d\d\b/.test(el.getAttribute('style') ?? '')) return true
  }
  return false
}

function onClickCapture(e: MouseEvent): void {
  if (!cfg.clickShout) return
  if (document.hidden) return
  if (e.button !== 0) return
  if (!e.isTrusted) return
  if (isPetLayer(e)) return
  if (Math.random() * 100 >= cfg.clickChance) return
  stats.clickShouts++
  mirrorStats()
  shoutAll('click')
}

/** 与弹窗面板互通：接收测试喊指令 + 配置热更新；暴露调试句柄。 */
function mountBridge(): void {
  const hasExt = typeof chrome !== 'undefined' && chrome.runtime !== undefined
  if (hasExt) {
    try {
      chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
        const m = msg as { type?: string } | null
        if (m && m.type === 'niulai:shout') {
          shoutAll('popup')
          sendResponse({ ok: true })
        }
      })
    } catch { /* ignore */ }
    try {
      chrome.storage.onChanged.addListener((changes: Record<string, { newValue?: unknown }>, area) => {
        if (area !== 'local') return
        for (const k of Object.keys(DEFAULT_CONFIG) as (keyof GameConfig)[]) {
          const ch = changes[k]
          if (ch !== undefined && ch.newValue !== undefined) {
            (cfg as Record<string, unknown>)[k] = ch.newValue
          }
        }
        applyShowButtons()
      })
    } catch { /* ignore */ }
  }
  ;(window as unknown as Record<string, unknown>).__niulaiGame = {
    getConfig: (): GameConfig => ({ ...cfg }),
    setConfig: (p: Partial<GameConfig>): void => { cfg = { ...cfg, ...p } },
    shout: (): void => shoutAll('debug'),
    stats,
  }
  mirrorStats()
}

function loadConfig(): void {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return
  void chrome.storage.local.get(DEFAULT_CONFIG, (v: Partial<GameConfig> | undefined) => {
    cfg = { ...DEFAULT_CONFIG, ...(v ?? {}) }
    applyShowButtons()
  })
}

// ============================================================
// 以下与上游 demo.ts 一致（截去了 mountSim 的桌宠底座）
// ============================================================

/** 左上角/四角被游戏控件占满后，扩展按钮改为左侧竖直条：x=14，从上往下排。 */
// 按钮竖向位置（36px 高 + 8px 间距）：🔊🎤📦👁🛫👪
const VLEFT = 'left:14px'
const VSIZE = ['width:36px', 'height:36px'] as const
/** 全部扩展角标按钮（可整体隐藏，只用宠物右键菜单）。 */
const uiButtons: HTMLElement[] = []
function applyShowButtons(): void {
  for (const b of uiButtons) b.style.display = cfg.showButtons ? '' : 'none'
}

/** 右上角静音角标：展示 + 控制，和宠物菜单「声音」同源同步。 */
function mountMuteBtn(pet: PetHandle): void {
  const btn = document.createElement('button')
  btn.style.cssText = [
    'position:fixed', VLEFT, 'top:176px', 'z-index:99998', ...VSIZE,
    'border-radius:10px',
    'border:1px solid rgba(255,255,255,.12)', 'background:rgba(20,24,45,.78)',
    'font-size:17px', 'cursor:pointer', 'backdrop-filter:blur(6px)', 'opacity:.85',
  ].join(';')
  const sync = (): void => {
    const m = pet.isMuted()
    btn.textContent = m ? '🔇' : '🔊'
    btn.title = m ? '已静音，点我开声' : '声音开，点我静音'
    btn.setAttribute('aria-label', btn.title)
  }
  btn.addEventListener('click', () => { pet.setMuted(!pet.isMuted()); sync() })
  sync()
  window.setInterval(sync, 1000) // 菜单里拨开关也同步角标
  document.body.appendChild(btn)
	uiButtons.push(btn)
}

/** 语音停喊角标（🎤）：开关落 localStorage 后端；开前真试一次授权（原生授权框）。 */
function mountVoiceBtn(store: ConfigStore): void {
  const btn = document.createElement('button')
  btn.style.cssText = [
    'position:fixed', VLEFT, 'top:220px', 'z-index:99998', ...VSIZE,
    'border-radius:10px',
    'border:1px solid rgba(255,255,255,.12)', 'background:rgba(20,24,45,.78)',
    'font-size:17px', 'cursor:pointer', 'backdrop-filter:blur(6px)', 'opacity:.85',
  ].join(';')
  btn.textContent = '🎤'
  const capable = voiceCapable()
  const sync = (): void => {
    const on = store.getSnapshot().voiceControl
    btn.style.opacity = !capable ? '.3' : on ? '1' : '.5'
    btn.title = !capable
      ? '当前访问方式不支持麦克风（需 https 或 localhost 打开）'
      : on
        ? '语音停喊开（循环喊时喊一声「牛来」即停），点我关'
        : '语音停喊关，点我开（会先弹麦克风授权）'
    btn.setAttribute('aria-label', btn.title)
  }
  btn.addEventListener('click', () => {
    if (!capable) return
    if (store.getSnapshot().voiceControl) {
      store.set({ voiceControl: false })
      return
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(
      (stream) => {
        for (const track of stream.getTracks()) track.stop()
        store.set({ voiceControl: true })
      },
      () => { console.warn('[niulai-game] 麦克风授权被拒，语音停喊未开启') },
    )
  })
  sync()
  store.subscribe(sync)
  document.body.appendChild(btn)
	uiButtons.push(btn)
}

/** 自定义角色包试玩：📦 按钮/拖入 zip → parsePack 校验 → 并入皮肤列表（试玩不落库）。 */
function mountPackImport(ctx: DemoCtx): void {
  const btn = document.createElement('button')
  btn.style.cssText = [
    'position:fixed', VLEFT, 'top:264px', 'z-index:99998', ...VSIZE,
    'border-radius:10px',
    'border:1px solid rgba(255,255,255,.12)', 'background:rgba(20,24,45,.78)',
    'font-size:17px', 'cursor:pointer', 'backdrop-filter:blur(6px)', 'opacity:.85',
  ].join(';')
  btn.textContent = '📦'
  btn.title = '试玩自定义角色包（.nlpack.zip），也可直接拖进页面'
  btn.setAttribute('aria-label', btn.title)
  document.body.appendChild(btn)
	uiButtons.push(btn)

  const toast = document.createElement('div')
  toast.style.cssText = [
    'position:fixed', 'left:50%', 'bottom:24px', 'transform:translateX(-50%)',
    'z-index:99998', 'max-width:80vw', 'padding:8px 16px', 'border-radius:10px',
    'background:rgba(20,24,45,.95)', 'border:1px solid rgba(255,255,255,.15)',
    'color:#fff', 'font:13px/1.6 system-ui,sans-serif', 'display:none',
    'white-space:pre-wrap', 'backdrop-filter:blur(6px)',
  ].join(';')
  document.body.appendChild(toast)
  let toastTimer = 0
  const showToast = (msg: string, err = false): void => {
    toast.textContent = msg
    toast.style.borderColor = err ? 'rgba(239,68,68,.6)' : 'rgba(255,255,255,.15)'
    toast.style.display = 'block'
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => { toast.style.display = 'none' }, err ? 8000 : 3200)
  }

  const fileInput = document.createElement('input')
  fileInput.type = 'file'
  fileInput.accept = '.zip,.nlpack.zip'
  fileInput.style.display = 'none'
  document.body.appendChild(fileInput)
  btn.addEventListener('click', () => { fileInput.click() })
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0]
    fileInput.value = ''
    if (f !== undefined) void importFile(f)
  })
  document.addEventListener('dragover', (e) => { e.preventDefault() })
  document.addEventListener('drop', (e) => {
    e.preventDefault()
    const f = e.dataTransfer?.files?.[0]
    if (f !== undefined) void importFile(f)
  })

  const importFile = async (f: File): Promise<void> => {
    try {
      const data = new Uint8Array(await f.arrayBuffer())
      const known = [...BUILTIN_PACKS.map((c) => c.id), ...ctx.customs.map((c) => c.id)]
      let { def, warnings } = parsePack(data, known)
      if (def.extendedFrom !== undefined) {
        const target = [...BUILTIN_PACKS, ...ctx.customs].find((c) => c.id === def.extendedFrom)
        if (target !== undefined) def = applyVariant(target, def)
      }
      ctx.customs = [...ctx.customs.filter((c) => c.id !== def.id), def]
      const skins = [...SKINS, ...expandCharacters(ctx.customs)]
      ctx.pushSkins(skins)
      ctx.store.set({ skin: def.skins[0].id }) // 切过去看效果
      showToast(`已载入「${def.name}」（试玩不过夜，刷新即还原）${warnings.length > 0 ? `\n提醒：\n· ${warnings.join('\n· ')}` : ''}`, warnings.length > 0)
    } catch (e) {
      showToast(e instanceof PackParseError ? e.message : String(e), true)
    }
  }
}

/** 隐藏/喊回角标（👁）：没有设置卡片，隐藏全部后从这恢复。 */
function mountHideBtn(store: ConfigStore): void {
  const btn = document.createElement('button')
  btn.style.cssText = [
    'position:fixed', VLEFT, 'top:308px', 'z-index:99998', ...VSIZE,
    'border-radius:10px',
    'border:1px solid rgba(255,255,255,.12)', 'background:rgba(20,24,45,.78)',
    'font-size:17px', 'cursor:pointer', 'backdrop-filter:blur(6px)', 'opacity:.85',
  ].join(';')
  const sync = (): void => {
    const on = store.getSnapshot().hidden
    btn.textContent = on ? '🙈' : '👁'
    btn.title = on ? '桌宠已隐藏，点我喊回来' : '隐藏全部桌宠，点我藏起'
    btn.setAttribute('aria-label', btn.title)
  }
  btn.addEventListener('click', () => { store.set({ hidden: !store.getSnapshot().hidden }) })
  sync()
  store.subscribe(sync)
  document.body.appendChild(btn)
	uiButtons.push(btn)
}

/** demo 侧共享状态：自定义包（内存）+ 皮肤推送通道 + ConfigStore。 */
interface DemoCtx {
  customs: CharacterDef[]
  store: ConfigStore
  pushSkins(next: SkinDef[]): void
}

/** 一起飞 + 全家福（右上角图标排整活按钮）。 */
interface FlyState {
  on: boolean
  flying: Set<PetHandle>
}

/** 飞行落地回调工厂：一起飞模式中，飞完这趟的桌宠落地即藏。 */
const mkFlightEnd = (flyState: FlyState, byPid: Map<string, PetHandle>, pid: string) => (): void => {
  if (!flyState.on) return
  const h = byPid.get(pid)
  if (h !== undefined && flyState.flying.delete(h)) h.setVisible(false)
}

function mountFun(ctx: DemoCtx, main: PetHandle, extraPets: Map<string, PetHandle>, subSkins: (fn: (s: SkinDef[]) => void) => () => void, family: PetHandle[], flyState: FlyState, byPid: Map<string, PetHandle>): void {
  const mkBtn = (top: number, icon: string, title: string): HTMLButtonElement => {
    const btn = document.createElement('button')
    btn.style.cssText = [
      `position:fixed`, `left:14px`, `top:${top}px`, 'z-index:99998', ...VSIZE,
      'border-radius:10px',
      'border:1px solid rgba(255,255,255,.12)', 'background:rgba(20,24,45,.78)',
      'font-size:17px', 'cursor:pointer', 'backdrop-filter:blur(6px)', 'opacity:.85',
    ].join(';')
    btn.textContent = icon
    btn.title = title
    btn.setAttribute('aria-label', title)
    document.body.appendChild(btn)
	uiButtons.push(btn)
    return btn
  }
  let reflowTimer = 0
  let flyTimer = 0
  const flying = flyState.flying
  const flyBtn = mkBtn(352, '🛫', '一起飞：彩带式持续起飞（只显示飞行中的），再点停（在飞的会落回）')
  flyBtn.addEventListener('click', () => {
    if (flyTimer !== 0) {
      window.clearTimeout(flyTimer)
      flyTimer = 0
      flyState.on = false
      flyBtn.style.opacity = '1'
      for (const h of [main, ...extraPets.values(), ...family]) {
        if (!flying.has(h)) h.setVisible(true)
      }
      flying.clear()
      return
    }
    flyBtn.style.opacity = '.6'
    flyState.on = true
    const all = (): PetHandle[] => [main, ...extraPets.values(), ...family]
    for (const h of all()) h.setVisible(false)
    const loop = (): void => {
      const pets = all()
      const cap = Math.max(2, Math.ceil(pets.length * 0.5))
      if (flying.size < cap) {
        const landed = pets.filter((h) => !flying.has(h))
        const pick = landed[Math.floor(Math.random() * landed.length)]
        if (pick !== undefined) {
          flying.add(pick)
          pick.setVisible(true)
          pick.fly()
        }
      }
      flyTimer = window.setTimeout(loop, 400 + Math.random() * 500)
    }
    loop()
  })
  const famBtn = mkBtn(396, '👪', '全家福：均匀列队 → 层次合影 → 收起（循环切换）')
  let famMode: 'off' | 'uniform' | 'layered' = 'off'
  let mainHomeX = -1
  const closeFamily = (): void => {
    window.clearTimeout(reflowTimer)
    family.forEach((h, i) => {
      h.destroy()
      byPid.delete(`family-${i}`)
      flyState.flying.delete(h)
    })
    family.length = 0
    main.setPinned(false)
    main.setTopmost(false)
    if (mainHomeX >= 0) { main.place(mainHomeX); mainHomeX = -1 }
    famMode = 'off'
    famBtn.style.opacity = '1'
  }
  const buildFamily = (mode: 'uniform' | 'layered'): void => {
    const mainIsNiulai = ctx.store.getSnapshot().skin === 'niulai'
    const order = mode === 'layered'
      ? [...(mainIsNiulai ? [] : ['niulai']), ...FAMILY_LAYERED_WINGS]
      : [...FAMILY_LEFT, ...(mainIsNiulai ? [] : ['niulai']), ...FAMILY_RIGHT]
    order.forEach((sid, i) => {
      const def = SKINS.find((v) => v.id === sid)
      if (def === undefined) return
      const pid = `family-${i}`
      const h = mountPet({
        skins: SKINS,
        defaultSkin: 'niulai',
        petId: pid,
        defaultX: 30 + i * 90,
        forceSkin: sid,
        forceSize: def.defaultSize ?? 120,
        subscribeSkins: subSkins,
        onFlightEnd: mkFlightEnd(flyState, byPid, pid),
      }, ctx.store)
      byPid.set(pid, h)
      h.setVisible(false)
      family.push(h)
    })
    famBtn.style.opacity = '.6'
    if (mainIsNiulai) {
      mainHomeX = main.bounds().x
      main.setPinned(true)
    }
    reflowTimer = window.setTimeout(() => {
      const members = mode === 'uniform'
        ? (mainIsNiulai
          ? [...family.slice(0, FAMILY_LEFT.length), main, ...family.slice(FAMILY_LEFT.length)]
          : family)
        : (mainIsNiulai ? [main, ...family] : family)
      if (mode === 'uniform') {
        layoutUniform(members)
      } else {
        layoutLayered(members)
        members[0].setTopmost(true)
      }
      for (const h of family) h.setVisible(true)
    }, 450)
  }
  famBtn.addEventListener('click', () => {
    if (famMode === 'off') {
      famMode = 'uniform'
      buildFamily('uniform')
      return
    }
    if (famMode === 'uniform') {
      closeFamily()
      famMode = 'layered'
      buildFamily('layered')
      return
    }
    closeFamily()
  })
}

const start = (): void => {
  let currentSkins = SKINS
  const skinListeners = new Set<(s: SkinDef[]) => void>()
  const store = new ConfigStore({ skinIds: SKINS.map((s) => s.id), defaultSkin: 'niulai' })
  const ctx: DemoCtx = {
    customs: [],
    store,
    pushSkins(next) {
      currentSkins = next
      store.updateSkinIds(next.map((s) => s.id))
      for (const fn of skinListeners) fn(next)
    },
  }
  const flyState: FlyState = { on: false, flying: new Set() }
  const byPid = new Map<string, PetHandle>()
  const pet = mountPet({
    skins: currentSkins,
    defaultSkin: 'niulai',
    subscribeSkins: (fn) => { skinListeners.add(fn); return () => { skinListeners.delete(fn) } },
    onFlightEnd: mkFlightEnd(flyState, byPid, 'main'),
  }, store)
  byPid.set('main', pet)
  const extraPets = new Map<string, PetHandle>()
  const syncExtraPets = (): void => {
    const want = store.getSnapshot().extraPets
    want.forEach((p, idx) => {
      if (!extraPets.has(p.id)) {
        const h = mountPet({
          skins: currentSkins,
          defaultSkin: 'niulai',
          petId: p.id,
          defaultX: Math.max(0, window.innerWidth - 320 - 150 * (idx + 1)),
          subscribeSkins: (fn) => { skinListeners.add(fn); return () => { skinListeners.delete(fn) } },
          onFlightEnd: mkFlightEnd(flyState, byPid, p.id),
        }, store)
        byPid.set(p.id, h)
        extraPets.set(p.id, h)
      }
    })
    for (const [id, h] of extraPets) {
      if (!want.some((p) => p.id === id)) {
        h.destroy()
        extraPets.delete(id)
        byPid.delete(id)
        flyState.flying.delete(h)
      }
    }
  }
  syncExtraPets()
  store.subscribe(syncExtraPets)
  const family: PetHandle[] = []

  // —— 游戏触发接线（替代上游 mountSim）——
  allPets = () => [pet, ...extraPets.values(), ...family]
  injectFetchHook()
  window.addEventListener('message', onWindowMessage)
  document.addEventListener('click', onClickCapture, true)
  loadConfig()
  mountBridge()
  lastInk = null

  mountMuteBtn(pet)
  mountVoiceBtn(store)
  mountHideBtn(store)
  mountPackImport(ctx)
  mountFun(ctx, pet, extraPets, (fn) => { skinListeners.add(fn); return () => { skinListeners.delete(fn) } }, family, flyState, byPid)
  applyShowButtons()
  ;(window as unknown as { __niulai?: PetHandle }).__niulai = pet
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true })
} else {
  start()
}