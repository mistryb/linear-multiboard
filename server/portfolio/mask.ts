export type Masking = 'none' | 'name' | 'email' | 'phone' | 'text'

const initial = (word: string) => `${[...word][0]}***`
const trim = (value: string) => value.replace(/^[\s\p{Z}]+|[\s\p{Z}]+$/gu, '')

/**
 * Hides who a person is. Always three stars, whatever the length, and whole characters rather than
 * bytes. An empty value is null.
 */
export function mask(how: Masking, value: string): string | null {
  if (how === 'none') return value
  // Invisible characters would count as the "first character" of a name.
  const clean = how === 'text' ? value : trim(value.replace(/(?!\s)\p{C}/gu, ''))
  if (trim(clean) === '') return null
  if (how === 'name') return maskName(clean)
  if (how === 'email') return maskEmail(clean)
  if (how === 'phone') return maskPhone(clean)
  return maskText(clean)
}

/** Jane van Doe -> J*** D*** */
function maskName(value: string): string {
  const words = value.split(/[\s\p{Z}]+/u)
  return words.length > 1 ? `${initial(words[0])} ${initial(words[words.length - 1])}` : initial(words[0])
}

/** jane@bbc.co.uk -> j***@b***.uk */
function maskEmail(value: string): string {
  const parts = value.match(/^([^\s\p{Z}@]+)@([^\s\p{Z}@]+)$/u)
  const labels = parts?.[2].split('.').filter(Boolean) ?? []
  if (!parts || !labels.length) return '***'
  return `${initial(parts[1])}@${initial(labels[0])}${labels.length > 1 ? `.${labels[labels.length - 1]}` : ''}`
}

/** +1 416 555 0134 -> ***34 */
function maskPhone(value: string): string {
  const digits = value.replace(/[^0-9]/g, '')
  return digits.length < 7 ? '***' : `***${digits.slice(-2)}`
}

/**
 * Free text, with emails and anything that looks like a phone number taken out. Long numbers go too:
 * hiding too much is fine, too little isn't.
 */
function maskText(value: string): string {
  // It starts at the beginning of a word only, so that one very long word doesn't take forever.
  return value
    .replace(/(?<![^\s\p{Z}@<>()[\]{}"',;:])[^\s\p{Z}@<>()[\]{}"',;:]+@[^\s\p{Z}@<>()[\]{}"',;:]*[^\s\p{Z}@<>()[\]{}"',;:.!?]/gu, '[email]')
    .replace(/\+?\(?\d(?:[\s\p{Z}()./\p{Pd}]{0,3}\d){6,}/gu, '[phone]')
}
