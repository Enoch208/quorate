const clamp = (value: number) => Math.min(1, Math.max(0, value))
const ease = (t: number) => t * t * (3 - 2 * t)

export function watchScroll(playing: boolean) {
  const select = (selector: string) => document.querySelector<HTMLElement>(selector)
  const stage = select('.campaign')
  const split = select('.game')
  const story = select('.story')
  const repayment = select('.repayment')
  const footer = select('footer')
  const chapters = Array.from(document.querySelectorAll<HTMLElement>('.questions details, .steps, .repayment'))
  const changed = new Set<HTMLElement>()
  function write(node: HTMLElement | null, value: number) {
    if (!node) return
    const next = String(Math.round(value * 10000) / 10000)
    if (node.style.getPropertyValue('--progress') === next) return
    node.style.setProperty('--progress', next)
    changed.add(node)
  }
  let request = 0
  function draw() {
    request = 0
    const y = window.scrollY
    document.body.toggleAttribute('data-scrolled', y > 28)
    if (!stage) return
    const height = window.innerHeight
    const top = repayment?.getBoundingClientRect().top ?? height
    const foot = footer?.getBoundingClientRect()
    const daylight = top < (playing ? height * .52 : 80)
    document.body.toggleAttribute('data-daylight', daylight && (foot?.top ?? height) > 80)
    if (!playing) return
    const progress = clamp(y / stage.offsetHeight)
    const game = split?.getBoundingClientRect()
    const entries = chapters.map((item) => {
      const distance = height * (item.tagName === 'SECTION' ? .79 : .33)
      return ease(clamp((height - item.getBoundingClientRect().top) / distance))
    })
    story?.toggleAttribute('data-light', daylight)
    write(stage, progress)
    if (game) write(split, clamp((height - game.top) / (height + game.height)))
    if (foot) write(footer, ease(clamp((height - foot.top) / Math.min(height, foot.height))))
    for (const [index, item] of chapters.entries()) write(item, entries[index])
  }
  const schedule = () => {
    if (!request) request = requestAnimationFrame(draw)
  }
  const resize = new ResizeObserver(schedule)
  resize.observe(document.body)
  draw()
  window.addEventListener('scroll', schedule, { passive: true })
  window.addEventListener('resize', schedule)
  return () => {
    window.removeEventListener('scroll', schedule)
    window.removeEventListener('resize', schedule)
    resize.disconnect()
    cancelAnimationFrame(request)
    for (const node of changed) node.style.removeProperty('--progress')
    delete document.body.dataset.scrolled
    delete document.body.dataset.daylight
    story?.removeAttribute('data-light')
  }
}
