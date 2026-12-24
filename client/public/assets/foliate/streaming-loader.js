/**
 * Creates a streaming loader that fetches EPUB files from the server on-demand
 * instead of loading the entire ZIP file into memory.
 *
 * @param {number} bookId - The book ID for API requests
 * @param {string} baseUrl - API base URL (e.g., '/api/v1/epub')
 * @param {Object} bookInfo - Pre-fetched EPUB metadata from /info endpoint
 * @param {Function} [fetchFile] - Fetch implementation for file requests
 * @param {string} [bookType] - Optional book type for alternative format (e.g., 'EPUB')
 * @param {number|null} [fileId] - Optional specific file ID to stream (for books with multiple epub files)
 * @param {Object} [media] - BookOrbit: `prepareMedia` and `recoverMedia`, the sign-in refreshes a
 *   narration stream needs (its `<audio>` requests carry the session cookie, not a header)
 * @returns {Object} Loader interface compatible with Foliate's EPUB class
 */
export const makeStreamingLoader = (bookId, baseUrl, bookInfo, fetchFile = fetch, bookType = null, fileId = null, media = {}) => {
  const requestFile =
    typeof fetchFile === 'function'
      ? fetchFile
      : typeof fetchFile === 'string' && fetchFile
        ? (input, init) => {
            const headers = new Headers(init?.headers)
            headers.set('Authorization', `Bearer ${fetchFile}`)
            return fetch(input, { ...init, headers })
          }
        : fetch
  const OPTIONAL_TEXT_FILES = new Set([
    'META-INF/encryption.xml',
    'META-INF/com.apple.ibooks.display-options.xml',
    'META-INF/com.kobobooks.display-options.xml',
    'META-INF/calibre_bookmarks.txt',
  ])
  const isOptionalTextPath = (name) => OPTIONAL_TEXT_FILES.has(name) || /(^|\/)toc\.ncx$/i.test(name)
  const hasOptionalFileIndex = Array.isArray(bookInfo?.optionalFiles)
  const optionalFiles = hasOptionalFileIndex ? new Set(bookInfo.optionalFiles) : null
  const shouldSkipOptionalFetch = (name) => hasOptionalFileIndex && OPTIONAL_TEXT_FILES.has(name) && !optionalFiles.has(name)

  // Build a map of file paths to their manifest info for quick lookup
  const manifestMap = new Map(bookInfo.manifest.map((item) => [item.href, item]))

  // Build URL for fetching a file
  const getFileUrl = (name) => {
    if (!name) return null
    // URL encode the path but preserve slashes
    const encodedPath = name.split('/').map(encodeURIComponent).join('/')
    let url = `${baseUrl}/${bookId}/file/${encodedPath}`
    const params = new URLSearchParams()
    if (bookType) params.append('bookType', bookType)
    if (fileId != null) params.append('fileId', String(fileId))
    const qs = params.toString()
    if (qs) url += `?${qs}`
    return url
  }

  // BookOrbit: narration streams by range from its own route, which serves only the files the book's
  // SMIL names. A media fragment (`#t=`) is not part of the name.
  const getMediaUrl = (name) => {
    const path = name?.split('#')[0]
    if (!path) return null
    const encodedPath = path.split('/').map(encodeURIComponent).join('/')
    const url = `${baseUrl}/${bookId}/media-overlay/file/${encodedPath}`
    return fileId != null ? `${url}?fileId=${encodeURIComponent(String(fileId))}` : url
  }

  // BookOrbit: the first bytes of a narration file, asked for ahead so its stream starts sooner.
  const warmMedia = async (name, signal) => {
    const url = getMediaUrl(name)
    if (!url) return
    const response = await requestFile(url, { headers: { Range: 'bytes=0-65535' }, signal })
    await response.body?.cancel()
  }

  /**
   * Load file as text
   */
  const loadText = async (name) => {
    if (!name) return null
    if (shouldSkipOptionalFetch(name)) return null
    try {
      const url = getFileUrl(name)
      const response = await requestFile(url)
      if (!response.ok) {
        if (response.status === 404 && !manifestMap.has(name)) return null
        if (response.status === 404 && isOptionalTextPath(name)) return null
        console.warn(`Failed to load text: ${name}`, response.status)
        return null
      }
      return await response.text()
    } catch (e) {
      console.error(`Error loading text ${name}:`, e)
      return null
    }
  }

  /**
   * Load file as Blob with optional MIME type
   */
  const loadBlob = async (name, type, signal) => {
    if (!name) return null
    try {
      const url = getFileUrl(name)
      const response = await requestFile(url, { signal })
      if (!response.ok) {
        console.warn(`Failed to load blob: ${name}`, response.status)
        return null
      }
      const blob = await response.blob()
      // Return with specified type or detected type
      if (type) {
        return new Blob([blob], { type })
      }
      return blob
    } catch (e) {
      if (signal?.aborted) return null
      console.error(`Error loading blob ${name}:`, e)
      return null
    }
  }

  /**
   * Get uncompressed size of a file
   */
  const getSize = (name) => {
    if (!name) return 0
    const item = manifestMap.get(name)
    return item?.size ?? 0
  }

  return {
    loadText,
    loadBlob,
    getSize,
    getMediaUrl,
    warmMedia,
    prepareMedia: media.prepareMedia,
    recoverMedia: media.recoverMedia,
    // getDirectUrl intentionally omitted: browser-initiated fetches from inside a
    // sandboxed blob-URL iframe are blocked by Cross-Origin-Resource-Policy headers.
    // Images go through loadBlob (JS fetch with Authorization header) instead.
    _bookInfo: bookInfo,
    _manifestMap: manifestMap,
  }
}

export default makeStreamingLoader
