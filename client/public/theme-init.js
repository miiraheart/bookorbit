;(function () {
  function readStoredValue(key, fallback) {
    var stored = localStorage.getItem(key)
    if (stored === null) return fallback
    var value = stored
    try {
      value = JSON.parse(stored)
    } catch {
      value = stored
    }
    return typeof value === 'string' ? value : fallback
  }

  // Mirrors STANDALONE_ROUTE_PREFIXES in src/lib/theme-styles.ts; theme-init.spec.ts keeps them equal.
  var STANDALONE_ROUTE_PREFIXES = ['/read/', '/login', '/register', '/setup', '/forgot-password', '/reset-password', '/oauth2-callback', '/magic']
  // Mirrors the styles with glowSpill in src/lib/theme-styles.ts; theme-init.spec.ts keeps them equal.
  var GLOW_SPILL_STYLES = ['nostalgia']

  function isAppShellPath(path) {
    for (var i = 0; i < STANDALONE_ROUTE_PREFIXES.length; i++) {
      var prefix = STANDALONE_ROUTE_PREFIXES[i]
      if (path === prefix || path.indexOf(prefix.charAt(prefix.length - 1) === '/' ? prefix : prefix + '/') === 0) return false
    }
    return true
  }

  var root = document.documentElement
  var theme = readStoredValue('theme', 'system')
  var accent = readStoredValue('accent', 'teal')
  var radius = readStoredValue('radius', 'default')
  var style = readStoredValue('style', 'nostalgia')
  var surfacePalette = readStoredValue('surfacePalette', 'steel')
  var rawReach = localStorage.getItem('glowReach')
  var storedReach = rawReach === null ? 50 : Number(rawReach)
  var glowReach = isFinite(storedReach) ? Math.min(200, Math.max(0, storedReach)) : 50
  var glowTexture = readStoredValue('glowTexture', 'galaxy')
  var systemDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches
  var isDark = theme === 'dark' || (theme !== 'light' && systemDark)
  if (isDark) root.classList.add('dark')
  // The reader's own accent: the store saved the --custom-* inputs it worked out; copy them as they are.
  // Mirrors applyAccent in src/stores/theme.ts; theme-init.spec.ts keeps them equal.
  if (accent === 'custom') {
    var paint = null
    try {
      paint = JSON.parse(localStorage.getItem('customAccentPaint') || 'null')
    } catch {
      paint = null
    }
    var names = ['--custom-h', '--custom-light-primary', '--custom-light-ink', '--custom-dark-primary', '--custom-dark-ink']
    var complete = paint !== null && typeof paint === 'object'
    for (var n = 0; complete && n < names.length; n++) complete = typeof paint[names[n]] === 'string'
    if (complete) {
      for (var v = 0; v < names.length; v++) root.style.setProperty(names[v], paint[names[v]])
      if (paint.neutral === true) root.classList.add('accent-custom-neutral')
    } else {
      accent = 'teal'
    }
  }
  root.classList.add('accent-' + accent)
  if (radius !== 'default') root.classList.add('radius-' + radius)
  var appliedStyle = isAppShellPath(window.location.pathname) ? style : 'bookorbit'
  root.setAttribute('data-style', appliedStyle)
  root.setAttribute('data-surface', surfacePalette)
  root.style.setProperty('--glow-reach', String(glowReach / 100))
  root.setAttribute('data-glow', glowReach > 0 ? 'on' : 'off')
  // The panel light also stays off where CSS does (iOS WebKit, see main.css); the store sets the same.
  var fixedBackgroundsWork = !(typeof CSS !== 'undefined' && CSS.supports && CSS.supports('-webkit-touch-callout', 'none'))
  if (glowReach > 100 && fixedBackgroundsWork && GLOW_SPILL_STYLES.indexOf(appliedStyle) !== -1) root.setAttribute('data-glow-spill', '')
  root.setAttribute('data-glow-texture', glowTexture)

  // Glass: mirrors GLASS_RANGES and WALLPAPER_IDS in src/lib/glass-settings.ts and @bookorbit/types;
  // theme-init.spec.ts keeps them equal. Painted for every style, only the glass CSS reads them.
  var WALLPAPER_IDS = ['none', 'aurora', 'lagoon', 'dusk', 'meadow', 'ember', 'nebula', 'flames', 'rings', 'chroma', 'citrus', 'celestials', 'custom']
  var GLASS_RANGES = { glassPanelOpacity: [20, 100, 55], glassPanelBlur: [0, 32, 16], wallpaperBlur: [0, 40, 0], wallpaperDim: [0, 90, 35] }
  function readSlider(key) {
    var range = GLASS_RANGES[key]
    var raw = localStorage.getItem(key)
    var value = raw === null ? range[2] : Number(raw)
    return isFinite(value) ? Math.min(range[1], Math.max(range[0], Math.round(value))) : range[2]
  }
  var wallpaper = readStoredValue('wallpaper', 'aurora')
  if (WALLPAPER_IDS.indexOf(wallpaper) === -1) wallpaper = 'aurora'
  var wallpaperVersion = Number(localStorage.getItem('wallpaperVersion'))
  var wallpaperOwner = Number(localStorage.getItem('wallpaperOwner'))
  root.setAttribute('data-wallpaper', wallpaper)
  root.style.setProperty('--glass-user-panel-opacity', readSlider('glassPanelOpacity') + '%')
  root.style.setProperty('--glass-user-panel-blur', readSlider('glassPanelBlur') + 'px')
  root.style.setProperty('--wallpaper-blur', readSlider('wallpaperBlur') + 'px')
  root.style.setProperty('--wallpaper-dim', readSlider('wallpaperDim') + '%')
  if (localStorage.getItem('reduceTransparency') === 'true') root.setAttribute('data-glass-solid', '')
  if (wallpaper === 'custom' && wallpaperVersion > 0 && wallpaperVersion % 1 === 0 && wallpaperOwner > 0 && wallpaperOwner % 1 === 0) {
    root.style.setProperty('--wallpaper-custom-image', 'url("/api/v1/users/' + wallpaperOwner + '/wallpaper?v=' + wallpaperVersion + '")')
  }
})()
