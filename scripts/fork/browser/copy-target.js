/**
 * What a browser check may point at: a release copy, never the live app. A copy is served by a container named
 * `<name>-app` on port 3000 (for example `http://rel8-app:3000`); the live app is the container `bookorbit`.
 * Pure, so `node --test scripts/fork/browser/*.test.js` checks it without a browser.
 */
const LIVE_NAMES = new Set(['bookorbit', 'bookorbit-db'])

function copyTargetProblem(base) {
  let url
  try {
    url = new URL(String(base ?? ''))
  } catch {
    return `BASE_URL "${base}" is not an address`
  }
  if (url.protocol !== 'http:') return `BASE_URL must be plain http inside the copy network, not ${url.protocol}`
  if (url.port !== '3000') return 'BASE_URL must use port 3000 of a copy container'
  const host = url.hostname
  if (LIVE_NAMES.has(host)) return `${host} is the live app`
  if (!/^[a-z0-9][a-z0-9-]*-app$/.test(host)) return `${host} is not a copy container (expected <name>-app)`
  if (LIVE_NAMES.has(host.replace(/-app$/, ''))) return `${host} belongs to the live app`
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) return 'BASE_URL must be the address alone, with no path, query, fragment or account'
  return null
}

function assertCopyBase(base) {
  const problem = copyTargetProblem(base)
  if (problem) throw new Error(`refused: ${problem}`)
  return String(base).replace(/\/$/, '')
}

module.exports = { copyTargetProblem, assertCopyBase }
