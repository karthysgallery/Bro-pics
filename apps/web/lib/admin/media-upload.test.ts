import { describe, it, expect } from 'vitest';
import { mediaContentType, mediaFileProblem, MAX_VIDEO_BYTES } from './media-upload';

describe('admin media upload checks', () => {
  it('reads the type from the extension when the browser leaves it blank (common for .mov)', () => {
    expect(mediaContentType({ name: 'Reel.MOV', type: '' })).toBe('video/quicktime');
    expect(mediaContentType({ name: 'clip.mp4', type: 'video/mp4' })).toBe('video/mp4');
    expect(mediaContentType({ name: 'notes.pdf', type: 'application/pdf' })).toBeNull();
  });
  it('explains unsupported, empty and too-large files in plain words', () => {
    expect(mediaFileProblem({ name: 'a.pdf', type: 'application/pdf', size: 10 })).toMatch(/not supported/);
    expect(mediaFileProblem({ name: 'a.mp4', type: 'video/mp4', size: 0 })).toMatch(/empty/);
    expect(mediaFileProblem({ name: 'a.mp4', type: 'video/mp4', size: MAX_VIDEO_BYTES + 1 })).toMatch(/limit is 200 MB/);
    expect(mediaFileProblem({ name: 'a.mov', type: '', size: 50 * 1024 * 1024 })).toBeNull();
  });
});
