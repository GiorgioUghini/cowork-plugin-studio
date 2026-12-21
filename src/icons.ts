export function imageUrl(bytes?: Uint8Array) {
  if (!bytes) return
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return 'data:image/png;base64,' + btoa(chunks.join(''))
}

function renderIcon(size: number, image?: ImageBitmap): Uint8Array {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  if (image) {
    const scale = size / Math.max(image.width, image.height)
    const w = image.width * scale, h = image.height * scale
    ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h)
  } else {
    ctx.scale(size / 48, size / 48)
    if (size === 192) {
      const background = ctx.createLinearGradient(0, 0, 42, 48)
      background.addColorStop(0, '#9485ff')
      background.addColorStop(1, '#5043cf')
      ctx.fillStyle = background
      ctx.fillRect(0, 0, 48, 48)
    }
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = 3
    ctx.strokeStyle = '#fff'
    for (const y of [30, 23, 16]) {
      ctx.beginPath()
      ctx.moveTo(9, y)
      ctx.lineTo(24, y + 8)
      ctx.lineTo(39, y)
      if (y === 16) {
        ctx.lineTo(24, 8)
        ctx.closePath()
        if (size === 192) {
          ctx.fillStyle = 'white'
          ctx.fill()
        }
      }
      ctx.globalAlpha = size === 32 ? 1 : (44 - y) / 28
      ctx.stroke()
    }
  }
  return Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), char => char.charCodeAt(0))
}

export const defaultIcons = () => ({ 'color.png': renderIcon(192), 'outline.png': renderIcon(32) })

export async function processIcon(file: File, size: number) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error('Choose a PNG, JPEG or WebP image up to 5 MB.')
  const image = await createImageBitmap(file)
  try {
    return renderIcon(size, image)
  } finally {
    image.close()
  }
}
