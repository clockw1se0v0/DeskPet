const dotEl = document.getElementById('dot')
const statusEl = document.getElementById('status')
const descEl = document.getElementById('desc')
const portInput = document.getElementById('portInput')
const savePortBtn = document.getElementById('savePort')
const btnEl = document.getElementById('reconnect')

function refresh() {
  chrome.runtime.sendMessage({ type: 'get_status' }, (res) => {
    if (chrome.runtime.lastError || !res) {
      dotEl.className = 'dot'
      statusEl.textContent = '扩展后台正在唤醒...'
      descEl.textContent = '请点击下方按钮重新连接 DeskPet。'
      return
    }
    if (res.customPort && !portInput.value) {
      portInput.value = String(res.customPort)
    }
    if (res.connected) {
      dotEl.className = 'dot on'
      statusEl.textContent = `已连接 DeskPet (${res.browser})`
      descEl.textContent = `当前端口：127.0.0.1:${res.port}，可在桌宠对话中直接操作网页或监控变化。`
    } else {
      dotEl.className = 'dot'
      statusEl.textContent = `未连接 DeskPet (${res.browser})`
      descEl.textContent = '请确认 DeskPet 正在运行，且「设置 → 浏览器控制」已开启（留空端口可自动探测 27182-27189）。'
    }
  })
}

savePortBtn.addEventListener('click', () => {
  const val = portInput.value.trim()
  chrome.runtime.sendMessage({ type: 'set_port', port: val ? Number(val) : null }, () => {
    setTimeout(refresh, 500)
  })
})

btnEl.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'reconnect' }, () => {
    setTimeout(refresh, 500)
  })
})

refresh()
