import type { NavigationMenuTreeResponse } from '@personal-erp/contracts';

const paths = [
  '/dashboard',
  '/transactions',
  '/imports',
  '/plan-items',
  '/periods',
  '/journal-entries',
  '/financial-statements',
  '/carry-forwards',
  '/forecast',
  '/reference-data',
  '/recurring',
  '/insurances',
  '/vehicles',
  '/operations',
  '/settings',
  '/liabilities',
  '/funding-account-status'
];

export const e2eNavigationTree: NavigationMenuTreeResponse = {
  items: paths.map((href, sortOrder) => ({
    id: href,
    key: href,
    href,
    label: href,
    parentId: null,
    itemType: 'PAGE',
    description: null,
    iconKey: null,
    matchMode: 'PREFIX',
    sortOrder,
    depth: 0,
    isVisible: true,
    allowedRoles: ['OWNER', 'MANAGER', 'EDITOR', 'VIEWER'],
    children: []
  }))
};
