import type { Route } from '@angular/router';

/** The admin area (ADR-0031); `adminGuard` lets only admins in. */
export const adminRoutes: Route[] = [
  {
    path: '',
    loadComponent: () => import('./admin.layout').then((m) => m.AdminLayout),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./admin-home.page').then((m) => m.AdminHomePage),
      },
      {
        path: 'cases',
        loadComponent: () =>
          import('./admin-cases.page').then((m) => m.AdminCasesPage),
      },
      {
        path: 'cases/:id',
        loadComponent: () =>
          import('./admin-case.page').then((m) => m.AdminCasePage),
      },
      {
        path: 'reports',
        loadComponent: () =>
          import('./admin-reports.page').then((m) => m.AdminReportsPage),
      },
      {
        path: 'people',
        loadComponent: () =>
          import('./admin-people.page').then((m) => m.AdminPeoplePage),
      },
    ],
  },
];
