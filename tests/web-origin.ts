export const webOrigin = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL ?? 'http://localhost:5240').origin
