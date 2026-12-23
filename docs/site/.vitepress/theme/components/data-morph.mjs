/**
 * Rearranges one text into the next, character by character. Letters both texts share travel
 * to their new place; the rest fade. The page's scroll position is the only clock.
 */
const SIZE = 13, ROW = 22
const clamp = value => Math.min(1, Math.max(0, value))
const ease = value => { const t = clamp(value); return t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2 }

const cells = lines => lines.flatMap((line, row) => [...line].map((char, column) => ({ char, row, column, sign: /^[+-] /.test(line) ? line[0] : '' }))
  .filter(cell => cell.char !== ' '))

/** Pairs equal characters in reading order. Every target cell appears exactly once. */
export function pair(from, to) {
  const waiting = new Map()
  for (const cell of cells(from)) waiting.set(cell.char, [...waiting.get(cell.char) ?? [], cell])
  const moves = cells(to).map(cell => ({ from: waiting.get(cell.char)?.shift() ?? null, to: cell }))
  return [...moves, ...[...waiting.values()].flat().map(cell => ({ from: cell, to: null }))]
}

export function createMorph(canvas, from, to) {
  const context = canvas.getContext('2d'), moves = pair(from, to)
  const widest = Math.max(...to.map(line => line.length))
  let ratio = 1, cell = 8, size = SIZE, row = ROW, colors = {}, progress = -1, width = 0
  function recolor() {
    const style = getComputedStyle(canvas), read = name => style.getPropertyValue(name).trim()
    colors = { '': style.color, '+': read('--add'), '-': read('--remove') }
    draw()
  }
  function resize() {
    const box = canvas.getBoundingClientRect()
    if (!box.width) return
    ratio = Math.min(devicePixelRatio || 1, 2); width = box.width
    size = Math.min(15, width / widest / .602); row = Math.min(size * 1.7, box.height / to.length)
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(box.height * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.font = `${size}px ${getComputedStyle(canvas).fontFamily}`; context.textBaseline = 'middle'
    cell = context.measureText('0').width
    recolor()
  }
  function draw() {
    if (!width) return
    context.clearRect(0, 0, width, canvas.height / ratio)
    for (const move of moves) {
      const anchor = move.to ?? move.from
      // Lines leave from the top down, so the text reads as being passed along.
      const t = ease((progress * 1.7) - (anchor.row / to.length) * .5 - (anchor.column / widest) * .2)
      const start = move.from ?? move.to, end = move.to ?? move.from, moving = Math.sin(t * Math.PI)
      const alpha = move.from && move.to ? 1 - moving * .45 : move.to ? clamp(t * 2 - 1) : clamp(1 - t * 2)
      if (alpha <= .01) continue
      context.globalAlpha = alpha
      context.fillStyle = colors[t > .6 ? end.sign : t < .4 ? start.sign : '']
      const bend = moving * Math.sin(anchor.column * .35 + anchor.row) * row * .7
      context.fillText(anchor.char, (start.column + (end.column - start.column) * t) * cell, (start.row + (end.row - start.row) * t + .5) * row + bend)
    }
    context.globalAlpha = 1
  }
  return { resize, recolor, seek(value) { const next = clamp(value); if (next !== progress) { progress = next; draw() } } }
}
