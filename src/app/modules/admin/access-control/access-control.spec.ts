import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AccessAssignment } from '../../../core/models/access-control.model';
import { AccessControlService } from '../../../core/services/access-control.service';
import { AuthService } from '../../auth/auth.service';
import AccessControl from './access-control';
import { AccessControlStore } from './access-control.store';

const assignments: AccessAssignment[] = [
  {
    profileId: 'profile-1',
    fullName: 'José Ramírez Soto',
    dni: '10000001',
    baseRole: 'supervisor',
    accessRoleId: 'role-1',
    accessRoleSlug: 'supervisor_default',
    accessRoleName: 'Supervisor',
  },
  {
    profileId: 'profile-2',
    fullName: 'Lucía Torres',
    dni: '10000002',
    baseRole: 'admin',
    accessRoleId: 'role-2',
    accessRoleSlug: 'system_administrator',
    accessRoleName: 'Administrador del sistema',
  },
];

describe('AccessControl page', () => {
  let page: AccessControl;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AccessControlStore,
          useValue: {
            roles: signal([]),
            assignments: signal(assignments),
            schedule: signal(null),
            initialize: vi.fn().mockResolvedValue(undefined),
          },
        },
        { provide: AccessControlService, useValue: { can: () => true } },
        { provide: AuthService, useValue: { currentUser: signal(null) } },
      ],
    });
    TestBed.overrideComponent(AccessControl, { set: { template: '', imports: [] } });
    page = TestBed.createComponent(AccessControl).componentInstance;
  });

  it('finds a user without typing accents', () => {
    page.assignmentQuery.set('jose');

    expect(page.visibleAssignments().map((item) => item.profileId)).toEqual(['profile-1']);
  });

  it('finds a user by several words in any order', () => {
    page.assignmentQuery.set('soto jose');

    expect(page.visibleAssignments().map((item) => item.profileId)).toEqual(['profile-1']);
  });
});
