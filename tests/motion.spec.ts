import { expect, test, type Page } from '@playwright/test'

async function move(page: Page, selector: string, top: number) {
  await page.locator(selector).evaluate((node, offset) => {
    window.scrollBy({ top: node.getBoundingClientRect().top - offset, behavior: 'instant' })
    return new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  }, top)
}

for (const width of [390, 1280]) {
  test(`scroll drives artwork both ways at ${width}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Pause animation' })).toBeAttached()
    await page.evaluate(() => document.fonts.ready)
    const hero = page.locator('.campaign .horizon')
    await expect.poll(() => hero.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0)
    const asset = width === 390 ? 'dawn-mobile.mp4' : 'dawn.mp4'
    expect(await hero.evaluate((node: HTMLVideoElement) => new URL(node.currentSrc).pathname)).toBe(`/art/${asset}`)
    const copy = page.locator('.hero-copy')
    const position = () => hero.evaluate((node) => getComputedStyle(node).translate)
    const original = await position()
    await move(page, '.campaign', -186)
    expect(await position()).not.toBe(original)
    expect(await copy.evaluate((node) => Number(getComputedStyle(node).scale))).toBeLessThan(1)
    await page.screenshot({ path: test.info().outputPath('moving-hero.png') })
    await move(page, '.campaign', 0)
    expect(await position()).toBe(original)
    const offset = () => page.locator('.phone').evaluate((node) => getComputedStyle(node).translate)
    await move(page, '#game', 480)
    const first = await offset()
    await move(page, '#game', 150)
    expect(await offset()).not.toBe(first)
    await move(page, '#game', 480)
    expect(await offset()).toBe(first)
    await move(page, '#how', 700)
    const photo = page.locator('.pitch')
    const entry = await photo.evaluate((node) => getComputedStyle(node).scale)
    await move(page, '#how', 70)
    expect(await photo.evaluate((node) => getComputedStyle(node).scale)).not.toBe(entry)
    const ids = ['invite', 'limit', 'book', 'shortfall']
    const travel = await page.locator('#how').evaluate((el) => el.clientHeight - el.children[0].clientHeight)
    if (width > 900) expect(travel).toBeGreaterThan(0)
    for (const i of [0, 1, 2, 3, 2, 1, 0]) {
      const title = page.locator(`#${ids[i]} button`)
      if (travel) {
        await move(page, '#how', 70 - travel * (i + .5) / ids.length)
        expect((await photo.boundingBox())?.y).toBeGreaterThanOrEqual(68)
      } else if (i || (await title.getAttribute('aria-expanded')) !== 'true') {
        await title.press('Enter')
      }
      await expect(title).toHaveAttribute('aria-expanded', 'true')
      await expect(photo).toHaveAttribute('data-scene', ids[i])
    }
    await page.locator('.chapters').evaluate(async (el) => {
      await Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished))
    })
    await move(page, '#return', 640)
    const ring = page.locator('.rebate-ring')
    const early = await ring.evaluate((node) => getComputedStyle(node).rotate)
    await move(page, '#return', 95)
    expect(await ring.evaluate((node) => getComputedStyle(node).rotate)).not.toBe(early)
    await expect(page.locator('body')).toHaveAttribute('data-daylight', '')
    await move(page, '#return', 640)
    expect(await ring.evaluate((node) => getComputedStyle(node).rotate)).toBe(early)
    await expect(page.locator('body')).not.toHaveAttribute('data-daylight')
    await move(page, 'footer', 0)
    await expect(hero).toHaveJSProperty('paused', true)
    await expect(page.locator('footer')).toHaveCSS('--progress', '1')
    await page.screenshot({ path: test.info().outputPath('end.png') })
    await page.getByRole('button', { name: 'Pause animation' }).click()
    await move(page, '.campaign', -186)
    expect(await position()).toBe(original)
  })
}

test('the ball starts before the page scripts finish loading', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.route('**/*.js*', (route) => route.abort())
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  const video = page.locator('video.horizon')
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0)
})

test('reduced motion skips both clips until the player chooses to play', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const clips = new Set<string>()
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/art/dawn') && path.endsWith('.mp4')) clips.add(path)
  })
  await page.goto('/')
  await expect(page.locator('body')).toHaveAttribute('data-motion', 'paused')
  expect(clips.size).toBe(0)
  await page.getByRole('button', { name: 'Play animation' }).click()
  const video = page.locator('video.horizon')
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0)
  expect([...clips]).toEqual(['/art/dawn-mobile.mp4'])
})

test('reduced motion keeps the horizon still and the pitch photo loads', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('body')).toHaveAttribute('data-motion', 'paused')
  await move(page, '.campaign', -250)
  await expect(page.locator('.campaign')).toHaveCSS('--progress', '0')
  await move(page, '.pitch', 120)
  const photo = page.locator('.pitch img')
  await photo.evaluate((image: HTMLImageElement) => image.decode())
  expect(await photo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(300)
})

test('direct links reach the right section when the guide pins during loading', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/#return')
  await expect(page.locator('body')).toHaveAttribute('data-motion', 'playing')
  await expect(page.locator('#return-title')).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.topbar .switch-game')).toHaveCSS('color', 'rgb(23, 26, 41)')
  await page.goto('/#book')
  await expect(page.locator('#book button')).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.pitch')).toHaveAttribute('data-scene', 'book')
  await expect(page.locator('#book-copy a')).toBeInViewport({ ratio: 1 })
  await page.locator('#shortfall button').click()
  await page.locator('#shortfall-copy a').click()
  await expect(page.locator('#short p')).toBeInViewport()
})

test('invalid links offer a route home', async ({ page }) => {
  const response = await page.goto('/missing')
  expect(response?.status()).toBe(404)
  await page.getByRole('link', { name: 'Back to Quorate' }).click()
  await expect(page.locator('#headline')).toBeVisible()
})

test('the phone previews both rosters and keeps the price control in place', async ({ page }) => {
  await page.setViewportSize({ width: 638, height: 855 })
  await page.goto('/')
  await page.getByRole('link', { name: 'See the split' }).click()
  await page.evaluate(() => document.fonts.ready)
  const phone = page.getByRole('figure', { name: 'Quorate match preview' })
  const width = await phone.locator('img').evaluate(async (image: HTMLImageElement) => {
    await image.decode()
    return image.naturalWidth
  })
  expect(width).toBeGreaterThan(300)
  await expect(phone.locator('.included')).toHaveCount(9)
  await expect(phone.locator('strong')).toHaveText('8.00')
  const control = page.getByRole('button', { name: '10 with you' })
  const bounds = await control.boundingBox()
  await control.press('Enter')
  await expect(control).toHaveAttribute('aria-pressed', 'true')
  await expect(phone.locator('.included')).toHaveCount(10)
  await expect(phone.locator('strong')).toHaveText('7.20')
  expect(await control.boundingBox()).toEqual(bounds)
  await page.getByRole('button', { name: '9 interested' }).press('Space')
  await expect(phone.locator('strong')).toHaveText('8.00')
})

test('animation can pause and resume without a layout change', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const hero = page.locator('.campaign')
  const before = await hero.boundingBox()
  const film = hero.locator('video.horizon')
  const time = () => film.evaluate((video: HTMLVideoElement) => video.currentTime)
  await expect.poll(time).toBeGreaterThan(0.05)
  await page.getByRole('button', { name: 'Pause animation' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-motion', 'paused')
  await expect(film).toHaveJSProperty('paused', true)
  const stopped = await time()
  await expect(hero).toHaveCSS('--progress', '0')
  await page.getByRole('button', { name: 'Play animation' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-motion', 'playing')
  await expect.poll(time).toBeGreaterThan(stopped + 0.08)
  expect((await hero.boundingBox())?.height).toBe(before?.height)
})

for (const width of [375, 1800]) {
  test(`the guide is operable without motion at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width > 900 ? 1000 : 812 })
    await page.goto('/#how')
    await expect(page.locator('body')).toHaveAttribute('data-motion', 'paused')
    await expect(page.getByRole('heading', { name: /Book together/ })).toBeInViewport()
    const control = (id: string) => page.locator(`#${id} button`)
    for (const id of ['limit', 'book', 'shortfall', 'invite']) {
      await control(id).press('Enter')
      await expect(control(id)).toBeInViewport()
      await expect(control(id)).toHaveAttribute('aria-expanded', 'true')
      const indicator = await control(id).evaluate((button) => (
        ['::before', '::after'].map((part) => getComputedStyle(button, part).transitionDuration)
      ))
      expect(indicator).toEqual(['0s', '0s'])
      await expect(page.locator('.chapter button[aria-expanded=true]')).toHaveCount(1)
      await expect(page.locator('.pitch')).toHaveAttribute('data-scene', id)
      await expect(page.locator(`#${id}-copy a`)).toBeInViewport()
      if (id === 'book') await expect(page.locator('.pitch')).toContainText('Released without charge0.80')
      if (id === 'shortfall') await expect(page.locator('.pitch')).toContainText('Venue receives0.00')
    }
    await page.locator('#invite-copy a').press('Enter')
    await expect(page).toHaveURL(/\/demo$/)
  })
}
