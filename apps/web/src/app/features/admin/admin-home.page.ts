import {
  ChangeDetectionStrategy,
  Component,
  type OnInit,
  inject,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { AdminStore } from './admin.store';

/** `/admin`: what waits in each queue, each a link to it. */
@Component({
  selector: 'bb-admin-home',
  imports: [TranslocoDirective, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-container *transloco="let t">
      @if (store.error(); as e) {
        @if (e.code !== 'REAUTHENTICATION_REQUIRED') {
          <p class="problem" role="alert">{{ t(e.key) }}</p>
        }
      }
      @if (store.counts(); as c) {
        <ul class="tiles">
          <li>
            <a routerLink="/admin/cases" [queryParams]="{ kind: 'REVIEW' }">
              <strong>{{ c.inReview }}</strong>
              <span>{{ t('admin.counts.inReview') }}</span>
            </a>
          </li>
          <li>
            <a routerLink="/admin/cases" [queryParams]="{ kind: 'DISPUTE' }">
              <strong>{{ c.disputes }}</strong>
              <span>{{ t('admin.counts.disputes') }}</span>
            </a>
          </li>
          <li>
            <a routerLink="/admin/reports" fragment="messages">
              <strong>{{ c.messageReports }}</strong>
              <span>{{ t('admin.counts.messageReports') }}</span>
            </a>
          </li>
          <li>
            <a routerLink="/admin/reports" fragment="reviews">
              <strong>{{ c.reviewReports }}</strong>
              <span>{{ t('admin.counts.reviewReports') }}</span>
            </a>
          </li>
          <li>
            <a routerLink="/admin/reports" fragment="items">
              <strong>{{ c.itemReports }}</strong>
              <span>{{ t('admin.counts.itemReports') }}</span>
            </a>
          </li>
        </ul>
      } @else if (store.loading()) {
        <p class="muted">{{ t('admin.loading') }}</p>
      }
    </ng-container>
  `,
  styles: `
    .tiles {
      display: grid;
      gap: 12px;
      grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .tiles a {
      border: 1px solid var(--mat-sys-outline-variant);
      border-radius: var(--bb-card-radius, 8px);
      color: inherit;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 16px;
      text-decoration: none;
    }
    .tiles a:hover {
      border-color: var(--mat-sys-primary);
    }
    .tiles strong {
      font: var(--mat-sys-headline-medium);
      font-weight: 700;
    }
    .muted {
      color: var(--mat-sys-on-surface-variant);
    }
    .problem {
      color: var(--mat-sys-error);
    }
  `,
})
export class AdminHomePage implements OnInit {
  protected readonly store = inject(AdminStore);

  ngOnInit(): void {
    void this.store.loadCounts();
  }
}
