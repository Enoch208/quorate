import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { readFile, rename } from 'node:fs/promises'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { display, game, join, waiting } from '@quorate/domain'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const nine = waiting.options[1]
const booking = join(nine.share)
const numbers = {
  places: game.capacity,
  before: game.interested,
  eligible: nine.eligible,
  limit: display(nine.share),
  unused: display(nine.share - game.share),
  share: display(game.share),
  total: display(booking.collected),
}
const asset = async (file) => (await readFile(file)).toString('base64')
const type = async (family) => asset(`node_modules/@fontsource-variable/${family}/files/${family}-latin-wght-normal.woff2`)
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.setContent(`<style>
    @font-face{font-family:DM;src:url(data:font/woff2;base64,${await asset('node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-standard-normal.woff2')});font-weight:100 1000}
    @font-face{font-family:Figures;src:url(data:font/woff2;base64,${await type('inter')});font-weight:100 900}
  </style><img src="data:image/png;base64,${await asset('art/riverside.png')}"><canvas width="1080" height="1080"></canvas>`)
  await page.evaluate(async () => {
    await document.querySelector('img').decode()
    await document.fonts.load('500 120px DM')
    await document.fonts.load('500 120px Figures')
  })
  const encoder = spawn('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-stream_loop', '-1', '-i', 'public/art/dawn.mp4',
    '-f', 'image2pipe', '-framerate', '30', '-c:v', 'png', '-i', 'pipe:0',
    '-filter_complex', '[0:v]crop=1000:1000,scale=1080:1080[base];[base][1:v]overlay=shortest=1,format=yuv420p',
    '-an', '-c:v', 'libx264', '-threads', '4', '-crf', '18', '-movflags', '+faststart', 'art/booking.tmp.mp4',
  ], { stdio: ['pipe', 'ignore', 'inherit'] })
  const done = once(encoder, 'close')
  try {
    for (let frame = 0; frame < 600; frame++) {
      const png = await page.evaluate(paint, { t: frame / 30, ...numbers })
      if (!encoder.stdin.write(Buffer.from(png, 'base64'))) await once(encoder.stdin, 'drain')
    }
  } finally {
    encoder.stdin.end()
  }
  if ((await done)[0] !== 0) throw new Error('Film export failed')
  await rename('art/booking.tmp.mp4', 'public/art/booking.mp4')
} finally {
  await browser.close()
}

function paint({ t, places, before, eligible, limit, unused, share, total }) {
  const ctx = document.querySelector('canvas').getContext('2d')
  ctx.clearRect(0, 0, 1080, 1080)
  const ramp = (start, duration = .62) => {
    const x = Math.max(0, Math.min(1, (t - start) / duration))
    return x * x * (3 - 2 * x)
  }
  function text(value, x, y, size, weight = 480, color = 'white', align = 'center', face = 'DM') {
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.font = `${weight} ${size}px ${face}`
    ctx.letterSpacing = `${-size * .016}px`
    ctx.fillText(value, x, y)
  }
  function reveal(start, end, draw) {
    const enter = ramp(start), exit = ramp(end)
    if (enter <= exit) return
    ctx.save()
    ctx.globalAlpha = enter - exit
    ctx.translate(0, (1 - enter - exit) * 48)
    draw()
    ctx.restore()
  }
  ctx.fillStyle = '#080e235c'
  ctx.fillRect(0, 0, 1080, 1080)
  if (t < 4.6) {
    ctx.save()
    ctx.globalAlpha = 1 - ramp(3.8, .8)
    ctx.drawImage(document.querySelector('img'), 0, 0, 1080, 1080)
    const shadow = ctx.createLinearGradient(0, 0, 0, 1080)
    for (const [y, color] of [[0, '#070d21bd'], [.35, '#070d2100'], [1, '#050919fc']]) shadow.addColorStop(y, color)
    ctx.fillStyle = shadow
    ctx.fillRect(0, 0, 1080, 1080)
    ctx.restore()
  }
  reveal(0, 3.36, () => text('Riverside', 70, 740, 116, 480, 'white', 'left'))
  reveal(.12, 3.45, () => text('five-a-side.', 70, 850, 116, 480, 'white', 'left'))
  reveal(.46, 3.54, () => text(`${total} test CKB  ·  ${places} places`, 74, 957, 46, 440, 'white', 'left'))
  const blue = '#abcaff', gold = '#ffdfaa'
  reveal(4, 8.52, () => text(`${before} interested`, 540, 241, 80))
  reveal(9.04, 13.62, () => text(`${places} with you`, 540, 241, 80))
  reveal(4.14, 13.66, () => {
    ctx.save()
    ctx.translate(540, 556)
    const progress = ramp(8.9, 1.05)
    ctx.rotate(-.5 * (1 - ramp(4.14, 1.2)) + progress * Math.PI * 2 / places)
    ctx.lineCap = 'round'
    for (let i = 0; i < places; i++) {
      const start = i * Math.PI * 2 / places - Math.PI / 2 + .05
      const end = Math.PI * 2 / places - .1
      const arc = (color, amount) => {
        if (!amount) return
        ctx.strokeStyle = color
        ctx.lineWidth = 14
        ctx.beginPath()
        ctx.arc(0, 0, 226, start, start + end * amount)
        ctx.stroke()
      }
      arc('#44506b', 1)
      if (i < before) arc(blue, ramp(4.25 + .09 * i, .35))
      arc(gold, ramp(9.18 + .06 * i, .33))
    }
    ctx.restore()
    text('Per player', 540, 478, 38, 430)
    text('test CKB', 540, 680, 38, 430)
  })
  reveal(4.7, 8.58, () => text(limit, 540, 610, 134, 450, blue, 'center', 'Figures'))
  reveal(5.18, 8.47, () => text(`Only ${eligible} players set a limit that high.`, 540, 933, 50))
  reveal(9.15, 13.64, () => text(share, 540, 610, 134, 450, gold, 'center', 'Figures'))
  reveal(9.78, 13.67, () => text(`You set your limit at ${limit} test CKB.`, 540, 933, 50))
  reveal(14.1, 21, () => text('The pitch is booked.', 540, 293, 88))
  reveal(14.28, 21, () => {
    ctx.fillStyle = '#f9faff'
    ctx.beginPath()
    ctx.roundRect(73, 373, 934, 526, 42)
    ctx.fill()
    text('Booking receipt', 126, 463, 48, 550, '#0e1830', 'left')
    text('test CKB', 953, 463, 36, 460, '#49526a', 'right')
    ctx.fillStyle = '#ced5e4'
    ctx.fillRect(126, 507, 827, 2)
  })
  const rows = [['Your limit', limit], ['Released without charge', unused], ['Venue received', total], ['Your share', share]]
  for (const [i, [label, value]] of rows.entries()) {
    reveal(14.68 + i * .42, 21, () => {
      const color = i === 3 ? '#284fb8' : '#20273b'
      text(label, 126, 588 + i * 83, 43, 470, color, 'left')
      text(value, 953, 588 + i * 83, 43, 540, color, 'right', 'Figures')
    })
  }
  ctx.save()
  ctx.translate(92, 85)
  ctx.fillStyle = 'white'
  for (let i = 0; i < 26; i++) {
    ctx.fillRect(-1.6, -26, 3.2, 14)
    ctx.rotate(Math.PI / 13)
  }
  ctx.restore()
  text('Quorate', 134, 101, 46, 560, 'white', 'left')
  text('Booking demo', 1008, 97, 32, 440, 'white', 'right')
  return ctx.canvas.toDataURL().split(',')[1]
}
