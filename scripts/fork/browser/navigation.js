/**
 * Whether a page opened. The wait for a quiet network can run out on a page that keeps a connection open: that one did
 * open when the browser stands on the asked address, or was sent on to another page of the copy. Every other error, and an error answer of the server, is a failure:
 * the browser may still show the page before it, which would make a shot of the wrong page look right.
 * Pure, so it is checked without a browser.
 */
function navigationProblem({ error, status, url, before, target }) {
  const moved = url === target || (url !== before && url.startsWith(new URL(target).origin + '/'))
  if (error) return error.name === 'TimeoutError' && moved ? null : error.message
  if (status >= 400) return `the copy answered ${status}`
  return null
}

module.exports = { navigationProblem }
