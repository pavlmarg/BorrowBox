import type { NavIconName } from './nav-icon';

export interface NavItem {
  /** Transloco key under `nav.`. */
  readonly key: string;
  readonly icon: NavIconName;
  /** Absent: the feature arrives in a later phase and shows as "Soon". */
  readonly route?: string;
  /** Hidden from signed-out visitors (E3). */
  readonly requiresAuth?: boolean;
  /** Shown to admins only (ADR-0031). */
  readonly requiresAdmin?: boolean;
  /** Reached through the avatar, not listed in the bar or drawer. */
  readonly accountMenu?: boolean;
}

/** The main navigation (drawer and top bar). A later phase enables an item by adding its route. */
export const MAIN_NAV: readonly NavItem[] = [
  { key: 'explore', icon: 'explore', route: '/explore' },
  { key: 'myItems', icon: 'items', route: '/my-items', requiresAuth: true },
  { key: 'rentals', icon: 'rentals', route: '/bookings', requiresAuth: true },
  {
    key: 'messages',
    icon: 'messages',
    route: '/messages',
    requiresAuth: true,
  },
  {
    key: 'profile',
    icon: 'profile',
    route: '/profile',
    requiresAuth: true,
    accountMenu: true,
  },
  {
    key: 'admin',
    icon: 'shield',
    route: '/admin',
    requiresAuth: true,
    requiresAdmin: true,
  },
];

/** Pinned to the bottom of the drawer (phones); on desktop, from the profile. */
export const FOOTER_NAV: readonly NavItem[] = [
  { key: 'settings', icon: 'settings', route: '/settings', requiresAuth: true },
];
