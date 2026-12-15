import type { NextConfig } from 'next'

const config: NextConfig = {
  devIndicators: false,
  // Build an isolated preview without overwriting assets served to active phones.
  ...(process.env.QUORATE_STAGE === '1' ? { distDir: '.next-stage', typescript: { tsconfigPath: 'tsconfig.stage.json' } } : {}),
}

export default config
