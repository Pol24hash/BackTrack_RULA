// Small helper for the backend. A 401 (login ended) tells the app to show the login popup again.
async function call(method, url, body) {
  const r = await fetch(url, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (r.status === 401 && !url.startsWith('/api/auth/')) window.dispatchEvent(new Event('auth-lost'))
  if (!r.ok) throw new Error(j.detail || `Error ${r.status}`)
  return j
}
export const get = url => call('GET', url)
export const post = (url, body = {}) => call('POST', url, body)
export const put = (url, body) => call('PUT', url, body)
export const del = url => call('DELETE', url)
