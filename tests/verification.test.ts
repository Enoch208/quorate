import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

test('verification links land on the named test or supporting declaration', async () => {
  const guide = await readFile('docs/verification.md', 'utf8')
  const links = [...guide.matchAll(/\[([^\]]+)\]\(\.\.\/([^)]+)#L(\d+)\)([^\n<[]*)/g)]
  assert.equal(links.length, guide.match(/#L\d+/g)?.length)
  for (const [, label, path, number, after] of links) {
    const source = await readFile(path, 'utf8')
    const line = source.split('\n')[Number(number) - 1]?.trim()
    const target = `${path}:${number}`
    if (/\.(test|integration)\.ts$/.test(path)) {
      const title = line?.match(/^test\((['"`])(.+?)\1,/)?.[2]
      assert.ok(title, target)
      assert.ok(after.includes(`\`${title}\``), target)
    } else {
      const name = line?.match(/^(?:export (?:async )?function )?(\w+)\(/)?.[1]
      assert.ok(name, target)
      assert.ok(label.includes(`\`${name}\``), target)
    }
  }
})
