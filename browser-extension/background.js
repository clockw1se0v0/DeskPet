const DEFAULT_PORTS = [27182, 27183, 27184, 27185, 27186, 27187, 27188, 27189]
const BROWSER_NAME = navigator.userAgent.includes('Edg/') ? 'Edge' : 'Chrome'
const EXT_VERSION = chrome.runtime.getManifest().version || '1.0.0'

let ws = null
let reconnectTimer = null
let pingTimer = null
let backoffMs = 2000
let lastPongAt = 0
let activePort = 27182
let customPort = null
let connecting = false

function loadCustomPort() {
  return new Promise((resolve) => {
    try {
      chrome.storage.local.get(['deskpet_custom_port'], (res) => {
        const p = Number(res?.deskpet_custom_port)
        customPort = Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : null
        resolve(customPort)
      })
    } catch {
      resolve(null)
    }
  })
}

async function resolveTargetPort() {
  const userPort = await loadCustomPort()
  if (userPort) return userPort
  for (const port of DEFAULT_PORTS) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(600)
      })
      if (resp.ok) return port
    } catch {
      // try next port
    }
  }
  return DEFAULT_PORTS[0]
}

function setBadge(connected) {
  try {
    chrome.action.setBadgeText({ text: connected ? 'ON' : '' })
    chrome.action.setBadgeBackgroundColor({ color: connected ? '#34C759' : '#8E8E93' })
  } catch {
    // ignore
  }
}

async function getActiveTabInfo() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
    if (!tab || !tab.id) return null
    return {
      tabId: tab.id,
      title: tab.title || '',
      url: tab.url || ''
    }
  } catch {
    return null
  }
}

function sendJson(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj))
  }
}

async function reportActiveTab() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return
  const activeTab = await getActiveTabInfo()
  sendJson({ type: 'active_tab', activeTab })
}

function scheduleReconnect() {
  if (reconnectTimer) return
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, backoffMs)
  backoffMs = Math.min(backoffMs * 1.5, 10000)
}

async function connect() {
  if (connecting) return
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return
  }
  connecting = true
  let port = DEFAULT_PORTS[0]
  try {
    port = await resolveTargetPort()
  } finally {
    connecting = false
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return
  }
  activePort = port
  const wsUrl = `ws://127.0.0.1:${port}`
  let currentWs
  try {
    currentWs = new WebSocket(wsUrl)
  } catch {
    setBadge(false)
    scheduleReconnect()
    return
  }
  ws = currentWs

  currentWs.onopen = async () => {
    if (ws !== currentWs) {
      try {
        currentWs.close()
      } catch {
        // ignore
      }
      return
    }
    backoffMs = 2000
    lastPongAt = Date.now()
    setBadge(true)
    const activeTab = await getActiveTabInfo()
    sendJson({
      type: 'hello',
      browser: BROWSER_NAME,
      version: EXT_VERSION,
      activeTab
    })
    if (pingTimer) clearInterval(pingTimer)
    pingTimer = setInterval(() => {
      if (ws !== currentWs) return
      if (Date.now() - lastPongAt > 45000) {
        try {
          currentWs.close()
        } catch {
          // ignore
        }
        return
      }
      sendJson({ type: 'ping' })
    }, 20000)
  }

  currentWs.onmessage = async (event) => {
    if (ws !== currentWs) return
    let msg
    try {
      msg = JSON.parse(String(event.data || ''))
    } catch {
      return
    }
    if (msg.type === 'pong') {
      lastPongAt = Date.now()
      return
    }
    if (msg.type === 'command' && msg.id) {
      try {
        const result = await handleCommand(msg.action, msg.params || {})
        sendJson({ type: 'response', id: msg.id, ok: true, result })
      } catch (err) {
        sendJson({
          type: 'response',
          id: msg.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    }
  }

  currentWs.onclose = () => {
    if (ws !== currentWs) return
    setBadge(false)
    if (pingTimer) {
      clearInterval(pingTimer)
      pingTimer = null
    }
    ws = null
    scheduleReconnect()
  }

  currentWs.onerror = () => {
    if (ws !== currentWs) return
    try {
      currentWs.close()
    } catch {
      // ignore
    }
  }
}

function waitForTabComplete(tabId, timeoutMs = 5000, expectReload = false) {
  return new Promise((resolve) => {
    let done = false
    let sawLoading = !expectReload
    const finish = () => {
      if (done) return
      done = true
      chrome.tabs.onUpdated.removeListener(onUpdated)
      clearTimeout(timer)
      resolve()
    }
    const onUpdated = (updatedId, changeInfo) => {
      if (updatedId !== tabId) return
      if (changeInfo.status === 'loading') {
        sawLoading = true
      } else if (changeInfo.status === 'complete' && sawLoading) {
        finish()
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    const timer = setTimeout(finish, timeoutMs)
    if (!expectReload) {
      chrome.tabs.get(tabId, (t) => {
        if (!chrome.runtime.lastError && t && t.status === 'complete') {
          finish()
        }
      })
    }
  })
}

async function resolveTargetTab(tabId) {
  if (typeof tabId === 'number' && Number.isFinite(tabId)) {
    const tab = await chrome.tabs.get(tabId)
    if (!tab || !tab.id) throw new Error(`未找到标签页 #${tabId}`)
    return tab
  }
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  if (!tab || !tab.id) throw new Error('当前没有可操作的活动标签页')
  return tab
}

function assertScriptableUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error('当前页面是浏览器内置页或受限页面，无法注入脚本操作，请先打开普通网页（http/https）。')
  }
}

async function handleCommand(action, params) {
  switch (action) {
    case 'list_tabs': {
      const tabs = await chrome.tabs.query({})
      return {
        browser: BROWSER_NAME,
        tabs: tabs.map((t) => ({
          tabId: t.id,
          windowId: t.windowId,
          active: Boolean(t.active),
          title: t.title || '',
          url: t.url || ''
        }))
      }
    }

    case 'open_url': {
      const url = String(params.url || '').trim()
      if (!/^https?:\/\//i.test(url)) {
        throw new Error('网址必须以 http:// 或 https:// 开头')
      }
      let tab
      if (params.currentTab) {
        const active = await resolveTargetTab()
        tab = await chrome.tabs.update(active.id, { url, active: true })
      } else {
        tab = await chrome.tabs.create({ url, active: true })
      }
      if (tab.windowId) {
        try {
          await chrome.windows.update(tab.windowId, { focused: true })
        } catch {
          // ignore
        }
      }
      await waitForTabComplete(tab.id, 4500)
      const latest = await chrome.tabs.get(tab.id)
      await reportActiveTab()
      return {
        tabId: latest.id,
        title: latest.title || '',
        url: latest.url || url
      }
    }

    case 'switch_tab': {
      const tabId = Number(params.tabId)
      if (!Number.isFinite(tabId)) throw new Error('请提供有效的 tabId')
      const tab = await chrome.tabs.update(tabId, { active: true })
      if (tab.windowId) {
        try {
          await chrome.windows.update(tab.windowId, { focused: true })
        } catch {
          // ignore
        }
      }
      await reportActiveTab()
      return {
        tabId: tab.id,
        title: tab.title || '',
        url: tab.url || ''
      }
    }

    case 'close_tab': {
      const tab = await resolveTargetTab(params.tabId)
      const closedInfo = { tabId: tab.id, title: tab.title || '', url: tab.url || '' }
      await chrome.tabs.remove(tab.id)
      await reportActiveTab()
      return closedInfo
    }

    case 'navigate_tab': {
      const tab = await resolveTargetTab(params.tabId)
      const op = String(params.action || 'reload')
      if (op === 'back') {
        await chrome.tabs.goBack(tab.id)
      } else if (op === 'forward') {
        await chrome.tabs.goForward(tab.id)
      } else {
        await chrome.tabs.reload(tab.id)
      }
      await waitForTabComplete(tab.id, 5000, true)
      await new Promise((r) => setTimeout(r, 450))
      const latest = await chrome.tabs.get(tab.id)
      await reportActiveTab()
      return {
        tabId: latest.id,
        title: latest.title || '',
        url: latest.url || ''
      }
    }

    case 'press_key': {
      const tab = await resolveTargetTab(params.tabId)
      assertScriptableUrl(tab.url)
      const key = String(params.key || 'Enter')
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [key],
        func: (k) => {
          const target = document.activeElement || document.body
          const init = { key: k, code: k, bubbles: true, cancelable: true }
          target.dispatchEvent(new KeyboardEvent('keydown', init))
          target.dispatchEvent(new KeyboardEvent('keypress', init))
          target.dispatchEvent(new KeyboardEvent('keyup', init))
          return { ok: true, key: k }
        }
      })
      return { tabId: tab.id, ...result }
    }

    case 'get_page': {
      const tab = await resolveTargetTab(params.tabId)
      assertScriptableUrl(tab.url)
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          const isVisible = (el) => {
            const style = window.getComputedStyle(el)
            if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
              return false
            }
            const rect = el.getBoundingClientRect()
            return rect.width > 1 && rect.height > 1
          }

          document.querySelectorAll('[data-deskpet-idx]').forEach((el) => el.removeAttribute('data-deskpet-idx'))

          const selector = [
            'a[href]',
            'button',
            'input:not([type="hidden"])',
            'textarea',
            'select',
            '[role="button"]',
            '[role="link"]',
            '[role="tab"]',
            '[contenteditable="true"]'
          ].join(',')

          const nodes = Array.from(document.querySelectorAll(selector))
          const elements = []
          let idx = 1
          for (const el of nodes) {
            if (elements.length >= 80) break
            if (!isVisible(el)) continue
            const tag = el.tagName.toLowerCase()
            const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80)
            const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().slice(0, 60)
            const placeholder = (el.getAttribute('placeholder') || '').trim().slice(0, 60)
            const inputType = tag === 'input' ? (el.getAttribute('type') || 'text') : undefined
            const value =
              tag === 'input' || tag === 'textarea' || tag === 'select'
                ? String(el.value || '').slice(0, 60)
                : undefined
            const href = tag === 'a' ? (el.getAttribute('href') || '').slice(0, 120) : undefined

            if (!text && !aria && !placeholder && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
              continue
            }

            el.setAttribute('data-deskpet-idx', String(idx))
            elements.push({
              index: idx,
              tag,
              type: inputType,
              text: text || aria || undefined,
              placeholder: placeholder || undefined,
              value: value || undefined,
              href: href || undefined
            })
            idx += 1
          }

          const rawText = (document.body?.innerText || '').replace(/\n{3,}/g, '\n\n').trim()
          return {
            title: document.title || '',
            url: location.href,
            scrollY: Math.round(window.scrollY),
            scrollHeight: Math.round(document.documentElement.scrollHeight),
            viewportHeight: Math.round(window.innerHeight),
            text: rawText.slice(0, 4500),
            elements
          }
        }
      })
      return { tabId: tab.id, ...result }
    }

    case 'click_element': {
      const tab = await resolveTargetTab(params.tabId)
      assertScriptableUrl(tab.url)
      const index = Number(params.index)
      if (!Number.isFinite(index) || index < 1) throw new Error('请提供有效的元素编号 index')
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [index],
        func: (targetIdx) => {
          const el = document.querySelector(`[data-deskpet-idx="${targetIdx}"]`)
          if (!el) return { ok: false, error: `未找到编号为 ${targetIdx} 的元素，请先重新调用 browser_get_page 获取最新编号。` }
          el.scrollIntoView({ behavior: 'instant', block: 'center' })
          const prevOutline = el.style.outline
          el.style.outline = '2px solid #0071E3'
          setTimeout(() => {
            el.style.outline = prevOutline
          }, 800)
          el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))
          el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
          el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }))
          el.click()
          const label = (el.innerText || el.textContent || el.getAttribute('aria-label') || el.tagName).replace(/\s+/g, ' ').trim().slice(0, 80)
          return { ok: true, clickedText: label }
        }
      })
      if (!result?.ok) throw new Error(result?.error || '点击失败')
      await new Promise((r) => setTimeout(r, 700))
      let latest = null
      try {
        latest = await chrome.tabs.get(tab.id)
      } catch {
        // Tab may have closed after click
      }
      await reportActiveTab()
      return {
        tabId: latest?.id ?? tab.id,
        clickedText: result.clickedText,
        title: latest?.title || '',
        url: latest?.url || ''
      }
    }

    case 'type_text': {
      const tab = await resolveTargetTab(params.tabId)
      assertScriptableUrl(tab.url)
      const index = Number(params.index)
      const text = String(params.text ?? '')
      const pressEnter = Boolean(params.pressEnter)
      if (!Number.isFinite(index) || index < 1) throw new Error('请提供有效的输入框编号 index')
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [index, text, pressEnter],
        func: (targetIdx, value, submit) => {
          const el = document.querySelector(`[data-deskpet-idx="${targetIdx}"]`)
          if (!el) return { ok: false, error: `未找到编号为 ${targetIdx} 的输入框，请先重新调用 browser_get_page。` }
          el.scrollIntoView({ behavior: 'instant', block: 'center' })
          el.focus()
          const tag = el.tagName.toLowerCase()
          if (tag === 'input' || tag === 'textarea') {
            const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
            if (setter) {
              setter.call(el, value)
            } else {
              el.value = value
            }
            el.dispatchEvent(new Event('input', { bubbles: true }))
            el.dispatchEvent(new Event('change', { bubbles: true }))
          } else if (tag === 'select') {
            const opts = Array.from(el.options || [])
            const matched =
              opts.find((o) => o.value === value) ||
              opts.find((o) => o.textContent && o.textContent.trim() === value) ||
              opts.find((o) => o.textContent && o.textContent.trim().includes(value))
            if (!matched) {
              return { ok: false, error: `下拉框中未找到选项「${value}」` }
            }
            el.value = matched.value
            el.dispatchEvent(new Event('input', { bubbles: true }))
            el.dispatchEvent(new Event('change', { bubbles: true }))
          } else if (el.isContentEditable) {
            el.textContent = value
            el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value }))
          } else {
            return { ok: false, error: `编号 ${targetIdx} 的元素不是可输入控件` }
          }

          if (submit) {
            const notCanceled = el.dispatchEvent(
              new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true })
            )
            el.dispatchEvent(
              new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true })
            )
            el.dispatchEvent(
              new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true })
            )
            if (notCanceled && el.form && typeof el.form.requestSubmit === 'function') {
              try {
                el.form.requestSubmit()
              } catch {
                el.form.submit()
              }
            }
          }
          return { ok: true }
        }
      })
      if (!result?.ok) throw new Error(result?.error || '输入失败')
      if (pressEnter) {
        await new Promise((r) => setTimeout(r, 900))
      }
      let latest = null
      try {
        latest = await chrome.tabs.get(tab.id)
      } catch {
        // Tab may have closed after submit
      }
      return {
        tabId: latest?.id ?? tab.id,
        title: latest?.title || '',
        url: latest?.url || ''
      }
    }

    case 'scroll_page': {
      const tab = await resolveTargetTab(params.tabId)
      assertScriptableUrl(tab.url)
      const direction = String(params.direction || 'down')
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [direction],
        func: (dir) => {
          const step = Math.round(window.innerHeight * 0.8)
          if (dir === 'up') window.scrollBy({ top: -step, behavior: 'instant' })
          else if (dir === 'top') window.scrollTo({ top: 0, behavior: 'instant' })
          else if (dir === 'bottom') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
          else window.scrollBy({ top: step, behavior: 'instant' })
          return {
            scrollY: Math.round(window.scrollY),
            scrollHeight: Math.round(document.documentElement.scrollHeight)
          }
        }
      })
      return { tabId: tab.id, ...result }
    }

    case 'check_watch': {
      const targetUrl = String(params.url || '').trim()
      const autoReload = Boolean(params.autoReload)
      const normalizeUrlForMatch = (raw) => {
        try {
          const u = new URL(raw)
          u.hash = ''
          return `${u.host.toLowerCase()}${u.pathname.replace(/\/$/, '')}${u.search}`
        } catch {
          return String(raw || '')
            .replace(/^https?:\/\//i, '')
            .replace(/#.*$/, '')
            .replace(/\/$/, '')
            .toLowerCase()
        }
      }
      const normTarget = normalizeUrlForMatch(targetUrl)
      const tabs = await chrome.tabs.query({})
      const matchedTab = tabs.find(
        (t) => t.id && t.url && normalizeUrlForMatch(t.url) === normTarget
      )

      if (matchedTab && matchedTab.id && /^https?:\/\//i.test(matchedTab.url || '')) {
        if (autoReload) {
          await chrome.tabs.reload(matchedTab.id)
          await waitForTabComplete(matchedTab.id, 7000, true)
          await new Promise((r) => setTimeout(r, 600))
        }
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: matchedTab.id },
          func: () => ({
            title: document.title || '',
            url: location.href,
            text: (document.body?.innerText || '').slice(0, 8000)
          })
        })
        return { ...result, source: 'tab' }
      }

      // Fallback: lightweight background fetch with browser session cookies (15s timeout + 512KB cap)
      const res = await fetch(targetUrl, {
        credentials: 'include',
        signal: AbortSignal.timeout(15000)
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const contentType = (res.headers.get('content-type') || '').toLowerCase()
      if (
        contentType &&
        !contentType.includes('text/') &&
        !contentType.includes('json') &&
        !contentType.includes('xml') &&
        !contentType.includes('html')
      ) {
        throw new Error(`不支持监控该内容类型：${contentType}`)
      }
      let html = ''
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let totalBytes = 0
        const MAX_BYTES = 512 * 1024
        while (totalBytes < MAX_BYTES) {
          const { done, value } = await reader.read()
          if (done) break
          totalBytes += value.byteLength
          html += decoder.decode(value, { stream: true })
        }
        try {
          await reader.cancel()
        } catch {
          // ignore
        }
      } else {
        html = (await res.text()).slice(0, 512 * 1024)
      }
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
      const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : targetUrl
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 8000)
      return { title, url: targetUrl, text, source: 'fetch' }
    }

    default:
      throw new Error(`不支持的浏览器指令：${action}`)
  }
}

// Keepalive alarm & startup hooks for MV3 service worker
function ensureKeepaliveAlarm() {
  chrome.alarms.get('deskpet-keepalive', (existing) => {
    if (!existing) {
      chrome.alarms.create('deskpet-keepalive', { periodInMinutes: 1 })
    }
  })
}
ensureKeepaliveAlarm()
chrome.runtime.onInstalled.addListener(() => {
  ensureKeepaliveAlarm()
  connect()
})
chrome.runtime.onStartup.addListener(() => {
  ensureKeepaliveAlarm()
  connect()
})
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'deskpet-keepalive') {
    connect()
  }
})

chrome.tabs.onActivated.addListener(() => {
  void reportActiveTab()
})
chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (tab.active && (changeInfo.status === 'complete' || changeInfo.title)) {
    void reportActiveTab()
  }
})
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) {
    void reportActiveTab()
  }
})

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'get_status') {
    void loadCustomPort().then((cp) => {
      sendResponse({
        connected: Boolean(ws && ws.readyState === WebSocket.OPEN),
        browser: BROWSER_NAME,
        port: activePort,
        customPort: cp
      })
    })
    return true
  }
  if (msg?.type === 'set_port') {
    const raw = msg.port ? Number(msg.port) : null
    const valid = raw && Number.isInteger(raw) && raw >= 1024 && raw <= 65535 ? raw : null
    chrome.storage.local.set({ deskpet_custom_port: valid }, () => {
      customPort = valid
      try {
        ws?.close()
      } catch {
        // ignore
      }
      ws = null
      backoffMs = 2000
      void connect()
      sendResponse({ ok: true, customPort: valid })
    })
    return true
  }
  if (msg?.type === 'reconnect') {
    try {
      ws?.close()
    } catch {
      // ignore
    }
    ws = null
    backoffMs = 2000
    void connect()
    sendResponse({ ok: true })
    return true
  }
  return false
})

connect()
