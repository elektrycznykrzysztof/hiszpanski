/**
 * Characters allowed by XML 1.0: #x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD] | [#x10000-#x10FFFF].
 * Lone surrogates are excluded via the `u` flag semantics (they never match the astral range).
 */
const ILLEGAL_XML_CHAR = /[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/u

export function findIllegalXmlChar(text: string): string | null {
  const match = ILLEGAL_XML_CHAR.exec(text)
  return match ? match[0] : null
}

export function describeCodePoint(char: string): string {
  const code = char.codePointAt(0) ?? 0
  return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`
}

const XML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

/** Escapes text for use as an XML text node or attribute value. */
export function escapeXml(text: string): string {
  if (findIllegalXmlChar(text)) {
    throw new Error('Text contains characters that are not allowed in XML')
  }
  return text.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char)
}
