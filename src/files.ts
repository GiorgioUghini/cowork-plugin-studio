export const encode = (value: string) => new TextEncoder().encode(value)
export const decode = (value: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(value)
export const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
export const message = (error: unknown) => error instanceof Error ? error.message : String(error)
export const pathOf = (file: string) => file.replace(/^\.\//, '')

export function safePath(path: string) {
  return !/[\\:\0]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..')
}
