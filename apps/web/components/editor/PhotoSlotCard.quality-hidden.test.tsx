import type { ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PhotoSlotCard } from './PhotoSlotCard';
import { PrintQualityNotice } from '../product/BuyBox';
import { PHOTO_QUALITY_INDICATOR_VISIBLE } from '@bro-pics/shared';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

describe('photo-quality indicators are hidden from customers', () => {
  it('the switch is off', () => {
    expect(PHOTO_QUALITY_INDICATOR_VISIBLE).toBe(false);
  });
  it('a filled photo slot shows no DPI badge, even for a low-resolution photo', () => {
    const props = {
          slotIndex: 0,
          slot: { uploadId: 'u1', previewUrl: 'blob:x', widthPx: 200, heightPx: 300, effectiveDpi: 20, scale: 1, offsetX: 0, offsetY: 0, rotationDeg: 0, confirmedLowDpi: false },
          slotRect: { x: 0, y: 0, width: 1, height: 1, minDpi: 150, recommendedDpi: 300 },
          isActive: true,
          uploading: false,
          onSelect: vi.fn(),
          onFileChange: vi.fn(),
          onRemove: vi.fn(),
          onEdit: vi.fn(),
          onConfirmLowDpi: vi.fn(),
        } as unknown as ComponentProps<typeof PhotoSlotCard>;
    render(<PhotoSlotCard {...props} />);
    expect(screen.getByText('Photo 1')).toBeTruthy();
    expect(screen.queryByText(/DPI/i)).toBeNull();
    expect(screen.queryByText(/low resolution/i)).toBeNull();
  });
  it('the notice component still exists for when the switch is turned back on', () => {
    render(<PrintQualityNotice />);
    expect(screen.getByRole('note')).toBeTruthy();
  });
});
