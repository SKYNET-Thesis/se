export const MAX_AVATAR_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_AVATAR_DATA_URL_LENGTH = 12_000; // keep auth metadata and refreshed JWTs bounded
const ACCEPTED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function avatarFileProblem(file: Pick<File, 'type' | 'size'>): string | null {
  if (!ACCEPTED_TYPES.has(file.type.toLowerCase())) return 'Choose a PNG, JPEG or WebP image.';
  if (file.size <= 0) return 'The selected image is empty.';
  if (file.size > MAX_AVATAR_UPLOAD_BYTES) return 'Choose an image smaller than 5 MB.';
  return null;
}

export function safeAvatarDataUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_AVATAR_DATA_URL_LENGTH) return null;
  return /^data:image\/(?:webp|jpeg|png);base64,[a-z0-9+/]+=*$/i.test(value) ? value : null;
}

/** Crop and compress an image before placing it in the signed-in user's own Auth metadata. */
export async function makeAvatarDataUrl(file: File): Promise<string> {
  const problem = avatarFileProblem(file);
  if (problem) throw new Error(problem);
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width < 1 || bitmap.height < 1 || bitmap.width > 12000 || bitmap.height > 12000) throw new Error('The image dimensions are not supported.');
    const canvas = document.createElement('canvas');
    canvas.width = 384; canvas.height = 384;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare this image.');
    const side = Math.min(bitmap.width, bitmap.height);
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 384, 384);
    for (const quality of [0.82, 0.68, 0.54, 0.4]) {
      const dataUrl = canvas.toDataURL('image/webp', quality);
      if (dataUrl.startsWith('data:image/webp;base64,') && dataUrl.length <= MAX_AVATAR_DATA_URL_LENGTH) return dataUrl;
    }
    throw new Error('This image could not be compressed small enough. Choose a simpler image.');
  } finally { bitmap.close(); }
}
