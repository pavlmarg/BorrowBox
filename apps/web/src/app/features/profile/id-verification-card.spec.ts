import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTransloco } from '@jsverse/transloco';
import type { UserProfileResponse } from '../../api/models';
import { AuthStore } from '../../core/auth/auth.store';
import { testUser, tick } from '../../../testing/auth';
import { LEAVE_FOR } from '../payments/leave-for';
import { IdVerificationCard } from './id-verification-card';

async function render(user: Partial<UserProfileResponse>) {
  const left: string[] = [];
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideTransloco({
        config: { availableLangs: ['el', 'en'], defaultLang: 'en' },
      }),
      {
        provide: AuthStore,
        useValue: { user: signal({ ...testUser, ...user }) },
      },
      { provide: LEAVE_FOR, useValue: (url: string) => left.push(url) },
    ],
  });
  const fixture = TestBed.createComponent(IdVerificationCard);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await tick();
    await fixture.whenStable();
  };
  return { el, http: TestBed.inject(HttpTestingController), settle, left };
}

describe('IdVerificationCard', () => {
  it('needs a verified email before starting', async () => {
    const { el } = await render({
      emailVerified: false,
      idVerification: 'NONE',
    });
    expect(el.textContent).toContain('idCheck.verifyEmailFirst');
    expect(el.querySelector('button')!.disabled).toBe(true);
  });

  it("leaves for Stripe's page", async () => {
    const { el, http, settle, left } = await render({
      emailVerified: true,
      idVerification: 'NONE',
    });
    el.querySelector('button')!.click();
    await settle();
    http
      .expectOne({ method: 'POST', url: '/api/me/id-verification' })
      .flush({ url: 'https://verify.stripe.com/start/test_123' });
    await settle();
    expect(left).toEqual(['https://verify.stripe.com/start/test_123']);
  });

  it('says when Stripe is unavailable', async () => {
    const { el, http, settle } = await render({
      emailVerified: true,
      idVerification: 'REQUIRES_INPUT',
    });
    expect(el.textContent).toContain('idCheck.requiresInput');
    el.querySelector('button')!.click();
    await settle();
    http
      .expectOne('/api/me/id-verification')
      .flush(
        { statusCode: 503, code: 'PROVIDER_UNAVAILABLE', message: 'x' },
        { status: 503, statusText: 'Unavailable' },
      );
    await settle();
    expect(el.textContent).toContain('idCheck.unavailable');
  });

  it('shows a verified ID without a button', async () => {
    const { el } = await render({
      emailVerified: true,
      idVerification: 'VERIFIED',
    });
    expect(el.textContent).toContain('idCheck.verified');
    expect(el.querySelector('button')).toBeNull();
  });
});
