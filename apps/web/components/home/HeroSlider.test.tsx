import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HeroSlider } from './HeroSlider';
import type { HomepageSection } from '@bro-pics/shared';

function makeSection(overrides: Partial<HomepageSection> = {}): HomepageSection {
  return {
    id: 'sec_hero',
    type: 'hero_slider',
    title: 'Handcrafted with Love',
    subtitle: 'Personalized photo frames made just for you',
    image: '/banners/gallery-wall.png',
    mobileImage: '',
    link: '/category/all',
    sortOrder: 1,
    startsAt: null,
    endsAt: null,
    isActive: true,
    config: {},
    ...overrides,
  };
}

describe('HeroSlider', () => {
  it('[FE-26] renders a single doc with no heroSlides as exactly one slide (unchanged behavior)', () => {
    render(<HeroSlider sections={[makeSection()]} />);
    expect(screen.getByText('Handcrafted with Love')).toBeInTheDocument();
    // One slide: no slide buttons, and the picture rail hangs three of the shop's designs, each linking to its product.
    expect(screen.queryByRole('button', { name: /Show slide/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Christmas Tree Photo Collage Frame' })).toHaveAttribute('href', '/product/christmas-tree-photo-collage-frame');
  });

  it('[FE-26] expands a doc with a heroSlides array into that many slides, sorted by sortOrder', () => {
    const section = makeSection({
      heroSlides: [
        { id: 'slide_b', image: '/b.jpg', mobileImage: '/b-m.jpg', title: 'Second slide', sortOrder: 1 },
        { id: 'slide_a', image: '/a.jpg', mobileImage: '/a-m.jpg', title: 'First slide', sortOrder: 0, ctaLabel: 'Shop frames', ctaLink: '/category/frames' },
      ],
    });
    render(<HeroSlider sections={[section]} />);
    expect(screen.getByRole('button', { name: 'Show slide 1: First slide' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show slide 2: Second slide' })).toBeInTheDocument();
    // The first-by-sortOrder slide's own title/CTA are what's active initially.
    expect(screen.getByRole('heading', { name: 'First slide' })).toBeInTheDocument();
    expect(screen.getByText('Shop frames')).toBeInTheDocument();
  });
});
