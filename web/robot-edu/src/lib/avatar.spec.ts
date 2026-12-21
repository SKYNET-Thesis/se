import { describe, expect, it } from 'vitest';
import { avatarFileProblem, MAX_AVATAR_DATA_URL_LENGTH, MAX_AVATAR_UPLOAD_BYTES, safeAvatarDataUrl } from './avatar';

describe('avatar upload validation', () => {
  it('allows supported image types within the upload limit', () => {
    expect(avatarFileProblem({ type: 'image/png', size: 100 })).toBeNull();
    expect(avatarFileProblem({ type: 'image/jpeg', size: MAX_AVATAR_UPLOAD_BYTES })).toBeNull();
    expect(avatarFileProblem({ type: 'image/webp', size: 100 })).toBeNull();
  });
  it('rejects unsupported types, empty files and oversized uploads', () => {
    expect(avatarFileProblem({ type: 'image/svg+xml', size: 100 })).toMatch(/PNG, JPEG or WebP/);
    expect(avatarFileProblem({ type: 'text/html', size: 100 })).not.toBeNull();
    expect(avatarFileProblem({ type: 'image/png', size: 0 })).toMatch(/empty/);
    expect(avatarFileProblem({ type: 'image/png', size: MAX_AVATAR_UPLOAD_BYTES + 1 })).toMatch(/5 MB/);
  });
  it('renders only bounded raster data URLs from trusted image encodings', () => {
    expect(safeAvatarDataUrl('data:image/webp;base64,YQ==')).toBe('data:image/webp;base64,YQ==');
    expect(safeAvatarDataUrl('https://attacker.example/avatar.png')).toBeNull();
    expect(safeAvatarDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(safeAvatarDataUrl(`data:image/png;base64,${'a'.repeat(MAX_AVATAR_DATA_URL_LENGTH)}`)).toBeNull();
  });
});
