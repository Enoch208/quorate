const clamp = (value: number) => Math.min(1, Math.max(0, value))
const ease = (t: number) => t * t * (3 - 2 * t)

export function watchScroll() {
  const select = (selector: string) => document.querySelector<HTMLElement>(selector)
  const stage = select('.stage')
  const strip = select('.marquee')
  const bar = select('header.topbar')
  const split = select('.split')
  const foot = select('.sunset')
  const targets = Array.from(
    document.querySelectorAll<HTMLElement>(
      '.game h2, .tagline, .quote, .game-actions, .steps>h2, .chapters article, .questions .container>div:first-child, .questions details, .foot-links>div, .foot-base',
    ),
  )
  const changed = new Map<HTMLElement, Set<string>>()
  function write(node: HTMLElement | null, name: string, value: number) {
    if (!node) return
    const next = String(Math.round(value * 10000) / 10000)
    if (node.style.getPropertyValue(name) === next) return
    if (!changed.has(node)) changed.set(node, new Set())
    changed.get(node)?.add(name)
    node.style.setProperty(name, next)
  }

  let request = 0
  const draw = () => {
    request = 0
    const y = window.scrollY
    const height = window.innerHeight
    const total = document.documentElement.scrollHeight - height
    const stageHeight = stage?.offsetHeight ?? height
    const stageProgress = clamp(y / stageHeight)
    const splitTop = split?.getBoundingClientRect().top ?? 0
    const sunset = foot?.getBoundingClientRect()
    const travel = targets.map((node) => {
      const { top, height: h } = node.getBoundingClientRect()
      return ease(clamp((height - top) / Math.min(height * 0.36, 120 + h * 0.33)))
    })
    write(bar, '--read', clamp(y / Math.max(total, 1)))
    write(stage, '--travel', stageProgress)
    write(stage, '--jump', Math.max(0, Math.sin(Math.PI * clamp(stageProgress / 0.56))))
    write(strip, '--track', clamp(y / (stageHeight + height * 0.4)))
    write(split, '--draw', ease(clamp((height - splitTop + 36) / (height * 0.55))))
    if (sunset) write(foot, '--sun', ease(clamp((height - sunset.top) / sunset.height)))
    targets.forEach((node, i) => {
      write(node, '--entry', travel[i])
    })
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
    for (const [node, keys] of changed) {
      for (const key of keys) node.style.removeProperty(key)
    }
  }
}
