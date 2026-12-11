import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';
import { Stars } from './stars';

async function render(rating: number, count: number | null = null) {
  TestBed.configureTestingModule({
    providers: [
      provideTransloco({
        config: { availableLangs: ['el', 'en'], defaultLang: 'en' },
      }),
    ],
  });
  const fixture = TestBed.createComponent(Stars);
  fixture.componentRef.setInput('rating', rating);
  fixture.componentRef.setInput('count', count);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('Stars', () => {
  it('fills five stars to the rating and shows it with one decimal', async () => {
    const el = await render(3.5, 12);
    const offsets = [
      ...el.querySelectorAll('linearGradient stop:first-child'),
    ].map((s) => s.getAttribute('offset'));
    expect(offsets).toEqual(['100%', '100%', '100%', '50%', '0%']);
    expect(el.querySelector('.number')?.textContent).toMatch(/3[.,]5/);
    expect(el.querySelector('.count')?.textContent).toBe('(12)');
    expect(el.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      'reviews.stars.summary',
    );
  });

  it('leaves the count out for a single review', async () => {
    const el = await render(4);
    expect(el.querySelector('.count')).toBeNull();
    expect(el.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      'reviews.stars.rating',
    );
  });
});
