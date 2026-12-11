import {
  ChangeDetectionStrategy,
  Component,
  inject,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
} from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { AdminStore } from './admin.store';

/**
 * The admin area's frame (ADR-0031): a heading, the sections, and the
 * "sign in again" banner when the sign-in is older than 30 minutes. One
 * `AdminStore` for all its pages.
 */
@Component({
  selector: 'bb-admin-layout',
  imports: [
    TranslocoDirective,
    MatButtonModule,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
  ],
  providers: [AdminStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      <header class="head">
        <h1>{{ t('admin.title') }}</h1>
        <p class="muted">{{ t('admin.intro') }}</p>
        <nav class="tabs" [attr.aria-label]="t('admin.sections')">
          <a
            routerLink="/admin"
            routerLinkActive="active"
            [routerLinkActiveOptions]="{ exact: true }"
            >{{ t('admin.nav.overview') }}</a
          >
          <a
            routerLink="/admin/cases"
            [queryParams]="{ kind: 'REVIEW' }"
            routerLinkActive="active"
            >{{ t('admin.nav.cases') }}</a
          >
          <a routerLink="/admin/reports" routerLinkActive="active">{{
            t('admin.nav.reports')
          }}</a>
          <a routerLink="/admin/people" routerLinkActive="active">{{
            t('admin.nav.people')
          }}</a>
        </nav>
      </header>

      @if (store.reauth()) {
        <div class="reauth" role="alert">
          <p>{{ t('admin.reauth.message') }}</p>
          <button
            mat-flat-button
            type="button"
            [disabled]="leaving()"
            (click)="signInAgain()"
          >
            {{ t('admin.reauth.button') }}
          </button>
        </div>
      }

      <router-outlet />
    </ng-container>
  `,
  styles: `
    :host {
      display: block;
      margin: 0 auto;
      max-width: 1040px;
    }
    h1 {
      font: var(--mat-sys-headline-small);
      font-weight: 700;
      margin: 0;
    }
    .muted {
      color: var(--mat-sys-on-surface-variant);
      margin: 4px 0 16px;
    }
    .tabs {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      display: flex;
      gap: 4px;
      margin-bottom: 24px;
      overflow-x: auto;
    }
    .tabs a {
      border-bottom: 3px solid transparent;
      color: var(--mat-sys-on-surface-variant);
      font-weight: 600;
      padding: 10px 14px;
      text-decoration: none;
      white-space: nowrap;
    }
    .tabs a.active {
      border-bottom-color: var(--mat-sys-primary);
      color: var(--mat-sys-on-surface);
    }
    .tabs a:focus-visible {
      outline: 2px solid var(--mat-sys-primary);
    }
    .reauth {
      align-items: center;
      background: color-mix(in srgb, var(--mat-sys-error) 8%, transparent);
      border: 1px solid
        color-mix(in srgb, var(--mat-sys-error) 30%, transparent);
      border-radius: var(--bb-radius);
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      justify-content: space-between;
      margin-bottom: 20px;
      padding: 12px 16px;
    }
    .reauth p {
      margin: 0;
    }
  `,
})
export class AdminLayout {
  protected readonly store = inject(AdminStore);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  protected readonly leaving = signal(false);

  /** Admin calls need a fresh sign-in: sign out, then back here after it. */
  protected async signInAgain(): Promise<void> {
    this.leaving.set(true);
    const returnUrl = this.router.url;
    await this.auth.logout();
    await this.router.navigate(['/auth/login'], {
      queryParams: { returnUrl },
    });
  }
}
