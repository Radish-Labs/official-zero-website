// Runs before the first paint, so the page never flashes in the wrong theme or layout.
(function () {
  var html = document.documentElement
  var read = function (key) {
    try {
      return localStorage.getItem(key)
    } catch (_) {
      return null
    }
  }
  var light = matchMedia('(prefers-color-scheme: light)')
  var phone = function () {
    var short = Math.min(screen.width, screen.height)
    return innerWidth <= 760 || (matchMedia('(pointer: coarse)').matches && short <= 600)
  }
  var apply = function () {
    var choice = read('zfm-theme') || 'dark'
    html.dataset.themeChoice = choice
    html.dataset.adminTheme = choice === 'system' ? (light.matches ? 'light' : 'dark') : choice === 'light' ? 'light' : 'dark'
    html.dataset.device = phone() ? 'phone' : 'computer'
    var bar = document.querySelector('meta[name=theme-color]')
    if (bar) bar.content = html.dataset.device === 'phone' ? (html.dataset.adminTheme === 'light' ? '#f2f2f2' : '#141414') : html.dataset.adminTheme === 'light' ? '#262626' : '#0b0b0b'
  }
  var lang = read('zfm-lang') || (/^(id|in)\b/i.test(navigator.language || '') ? 'id' : 'en')
  html.lang = lang === 'id' ? 'id' : 'en'
  apply()
  window.zfmLook = apply
  light.addEventListener('change', apply)
  addEventListener('resize', apply)
  addEventListener('storage', function (event) {
    if (event.key === 'zfm-theme') apply()
  })
})()
