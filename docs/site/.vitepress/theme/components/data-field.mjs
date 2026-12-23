/**
 * A field of characters made of one HTTP message. At the top the message is loose: its lines
 * drift, bend and thin out. Toward the bottom they slow, straighten and settle into the message
 * itself, right above the app. Sending passes a front through the field; the answer passes back
 * and leaves the response behind it.
 */
const SIZE = 13, ROW = 17, FRAME = 1000 / 30
const SWEEP = 620
const clamp = value => Math.min(1, Math.max(0, value))
const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t) }
/** Same cell, same number: decides which characters thin out first. */
export const grain = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x) }

/** How loose a row is: 1 at the top, 0 from the first settled row down. */
export const looseness = (row, rows, settled) => smooth((rows - settled - row) / Math.max(1, rows - settled))

export function createField(canvas, { request, response }) {
  const context = canvas.getContext('2d')
  let width = 0, height = 0, columns = 0, rows = 0, inset = 0, size = SIZE, cell = SIZE * .6, ratio = 1
  let atlas = null, message = { request, response }, answered = false, front = null
  let frame = 0, last = 0, clock = 0, running = false

  /** Every glyph once per colour, so a frame only copies pixels. */
  function drawAtlas() {
    const style = getComputedStyle(canvas)
    const characters = [...new Set([...message.request, ...message.response].join(''))].filter(char => char !== ' ')
    const sheet = document.createElement('canvas'), w = Math.ceil(cell * ratio) + 2, h = Math.ceil(ROW * ratio)
    sheet.width = w * characters.length; sheet.height = h * 2
    const pen = sheet.getContext('2d')
    pen.font = `${size * ratio}px ${style.fontFamily}`; pen.textBaseline = 'middle'
    ;[style.color, style.getPropertyValue('--mark')].forEach((color, line) => {
      pen.fillStyle = color
      characters.forEach((char, i) => pen.fillText(char, i * w + 1, (line + .5) * h))
    })
    atlas = { sheet, w, h, at: Object.fromEntries(characters.map((char, i) => [char, i * w])) }
  }
  function resize() {
    const box = canvas.getBoundingClientRect()
    if (!box.width || !box.height) return
    ratio = Math.min(window.devicePixelRatio || 1, 2)
    width = box.width; height = box.height
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio)
    // The longest sample line is 46 characters; it has to fit a 360px phone.
    size = width < 360 ? 12 : SIZE
    context.font = `${size}px ${getComputedStyle(canvas).fontFamily}`
    cell = context.measureText('0').width
    columns = Math.ceil(width / cell); rows = Math.floor(height / ROW)
    // Where the field fades out on the left, the settled message starts further in.
    inset = Math.round(columns * (parseFloat(getComputedStyle(canvas).getPropertyValue('--inset')) || 0))
    drawAtlas()
    draw()
  }
  function draw() {
    if (!atlas) return
    context.clearRect(0, 0, canvas.width, canvas.height)
    const settled = Math.min(Math.max(message.request.length, message.response.length), Math.max(2, rows - 3))
    const time = clock / 1000
    const loops = [message.request, message.response].map(lines => lines.filter(Boolean).map(line => line.trim()).join('  ') + '  ')
    for (let row = 0; row < rows; row++) {
      const loose = looseness(row, rows, settled), bottom = row - (rows - settled)
      const drift = time * (1.4 + 3.2 * loose) * (loose ? 1 : 0)
      for (let column = 0; column < columns; column++) {
        // Where the travelling front is relative to this cell, in columns.
        const reach = front ? (front.back ? 1 - front.at : front.at) * (columns + 24) - 12 : -99
        const distance = front ? column - reach + Math.sin(row * .7) * 3 : 99
        const side = front?.back ? distance > 0 : answered
        const lines = side ? message.response : message.request
        let char
        if (bottom >= 0) char = lines[bottom - Math.max(0, settled - lines.length)]?.[column - inset] ?? ' '
        else {
          const loop = loops[side ? 1 : 0], index = Math.floor(column - drift + row * 23)
          char = loop[((index % loop.length) + loop.length) % loop.length]
        }
        if (char === ' ') continue
        const slide = loose ? (drift % 1) : 0
        const wave = Math.sin(column * .085 + row * .52 - time * .9) * .5 + Math.sin(column * .031 - row * .21 + time * .55) * .5
        const density = 1 - loose * .62 + wave * .3 * loose
        if (bottom < 0 && grain(row, Math.floor(column - drift)) > density) continue
        let alpha = bottom >= 0 ? .82 : .06 + (1 - loose) * .24 + Math.max(0, wave) * .18
        const glow = clamp(1 - Math.abs(distance) / 7)
        const y = row * ROW + wave * loose * 15 + glow * (front?.back ? -3 : 3)
        alpha = Math.min(1, alpha + glow * .7)
        context.globalAlpha = alpha
        context.drawImage(atlas.sheet, atlas.at[char], glow > .45 ? atlas.h : 0, atlas.w, atlas.h,
          Math.round((column + slide) * cell * ratio), Math.round(y * ratio), atlas.w, atlas.h)
      }
    }
    context.globalAlpha = 1
  }
  function tick(now) {
    if (!running) return
    frame = requestAnimationFrame(tick)
    if (now - last < FRAME) return
    const step = Math.min(now - last, 100)
    last = now; clock += step
    if (front) {
      front.at += step / SWEEP
      if (front.at >= 1) { answered = front.back; front = null }
    }
    draw()
  }
  return {
    resize,
    recolor() { drawAtlas(); draw() },
    /** Runs only while somebody can see it; otherwise the last frame stays. */
    run(on) {
      if (on === running) return
      running = on
      cancelAnimationFrame(frame)
      if (on) { last = performance.now(); frame = requestAnimationFrame(tick) } else if (front) { answered = front.back; front = null; draw() }
    },
    show(next) { message = next; answered = false; front = null; if (width) { drawAtlas(); draw() } },
    send() { answered = false; if (running) front = { at: 0, back: false }; else draw() },
    answer() { if (running) front = { at: 0, back: true }; else { answered = true; draw() } },
    cancel() { front = null; answered = false; draw() },
  }
}
