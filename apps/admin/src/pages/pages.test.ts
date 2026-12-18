import { describe, expect, it } from 'vitest';
import type { AdminUser, Me } from '../lib/types';
import { rowActions } from './Users';
import { readSignatureFile } from './PublishUpdate';
import { memberActions } from './OrganizationDetail';
import { orgState } from '../lib/format';

const person = (over: Partial<AdminUser> = {}): AdminUser => ({
  uuid: 'u-1',
  first_name: 'Asha',
  last_name: 'Rao',
  name: 'Asha Rao',
  email: 'asha@example.test',
  phone: null,
  team: null,
  job_title: null,
  status: 'active',
  temp_password_expired: false,
  desktop_access: true,
  email_verified: true,
  roles: [],
  is_admin: false,
  invite_status: 'sent',
  invited_at: null,
  last_sign_in_at: null,
  last_seen_at: null,
  device_name: null,
  client_platform: null,
  client_version: null,
  organization: null,
  signup_org_name: null,
  created_at: '2026-12-16T09:00:00.000Z',
  ...over,
});

const ALL = ['user_management.read', 'user_management.create', 'user_management.update', 'user_management.delete', 'organizations.create'];
const admin = (permissions = ALL, over: Partial<Me> = {}): Me => ({
  user: person({ uuid: 'me', name: 'Admin One', roles: ['admin'], is_admin: true }),
  must_change_password: false,
  is_super_admin: false,
  permissions,
  ...over,
});

describe('the actions a person row offers', () => {
  it('offers everything for a member who can sign in', () => {
    expect(rowActions(admin(), person())).toEqual(['edit', 'send', 'access_off', 'sign_out', 'disable', 'delete']);
  });

  it('offers to turn access on, and no new password, when access is off', () => {
    const actions = rowActions(admin(), person({ desktop_access: false, status: 'access_off' }));
    expect(actions).toContain('access_on');
    expect(actions).not.toContain('access_off');
    expect(actions).not.toContain('send');
  });

  it('offers Approve first for someone waiting for approval, and no access switch or new password', () => {
    const actions = rowActions(admin(), person({ desktop_access: false, status: 'pending' }));
    expect(actions).toEqual(['approve', 'edit', 'sign_out', 'disable', 'delete']);
  });

  it('offers to turn access on, not Approve, for someone whose email is not confirmed', () => {
    const actions = rowActions(admin(), person({ desktop_access: false, email_verified: false, status: 'unconfirmed' }));
    expect(actions).toContain('access_on');
    expect(actions).not.toContain('approve');
  });

  it('does not offer Approve without permission to change people', () => {
    expect(rowActions(admin(['user_management.read']), person({ desktop_access: false, status: 'pending' }))).toEqual([]);
  });

  it('does not offer Approve without permission to create organizations, since approving creates one', () => {
    const actions = rowActions(admin(['user_management.read', 'user_management.update']), person({ desktop_access: false, status: 'pending' }));
    expect(actions).not.toContain('approve');
    expect(actions).toContain('edit');
  });

  it('offers Enable, and no new password, for a disabled person', () => {
    const actions = rowActions(admin(), person({ status: 'disabled' }));
    expect(actions).toContain('enable');
    expect(actions).not.toContain('disable');
    expect(actions).not.toContain('send');
  });

  it('offers only Edit details on your own row', () => {
    const me = admin();
    expect(rowActions(me, person({ uuid: 'me' }))).toEqual(['edit']);
    expect(rowActions(admin(['user_management.read']), person({ uuid: 'me' }))).toEqual([]);
  });

  it("offers nothing on another admin's row unless you are a super admin", () => {
    const other = person({ roles: ['admin'], is_admin: true });
    expect(rowActions(admin(), other)).toEqual([]);
    expect(rowActions(admin([], { is_super_admin: true }), other)).toEqual(['edit', 'send', 'access_off', 'sign_out', 'disable', 'delete']);
  });

  it('follows the permissions of your role', () => {
    expect(rowActions(admin(['user_management.read']), person())).toEqual([]);
    expect(rowActions(admin(['user_management.read', 'user_management.delete']), person())).toEqual(['delete']);
    expect(rowActions(admin(['user_management.read', 'user_management.update']), person())).not.toContain('delete');
  });
});

describe('reading a .sig.json file', () => {
  const manifest = JSON.stringify({ v: 1, product: 'mobpilot', platform: 'win32', arch: 'x64', kind: 'nsis', version: '4.1.1', file: 'MobPilot-Setup-4.1.1.exe', size: 1234, sha512: 'a'.repeat(128) });
  const file = (text: string, name = 'MobPilot-Setup-4.1.1.exe.sig.json') => new File([text], name, { type: 'application/json' });

  it('keeps the manifest text exactly as signed and reads its details', async () => {
    const signed = await readSignatureFile(file(JSON.stringify({ manifest, signature: 'c2lnbmF0dXJl', kid: '0123456789abcdef' })));
    expect(signed.manifest).toBe(manifest);
    expect(signed.signature).toBe('c2lnbmF0dXJl');
    expect(signed.parsed).toMatchObject({ platform: 'win32', version: '4.1.1', size: 1234 });
  });

  it.each([
    ['not JSON', 'MZ this is an installer'],
    ['no signature', JSON.stringify({ manifest })],
    ['a manifest that is not JSON', JSON.stringify({ manifest: 'hello', signature: 'x' })],
    ['a manifest without a version', JSON.stringify({ manifest: JSON.stringify({ platform: 'win32', size: 1 }), signature: 'x' })],
    ['a file far too big for a signature', JSON.stringify({ manifest, signature: 'x', pad: 'x'.repeat(20_000) })],
  ])('refuses %s with one plain message', async (_case, text) => {
    await expect(readSignatureFile(file(text))).rejects.toThrow('This is not a signature file.');
  });
});

describe('what an organization member row offers', () => {
  const org = (role: 'owner' | 'admin' | 'member') => ({ uuid: 'o-1', name: 'Acme', role, status: 'trial' as const });
  const withOrgs = (over: Partial<Me> = {}) => admin([...ALL, 'organizations.update'], over);

  it('offers the other roles and removal', () => {
    expect(memberActions(withOrgs(), person({ organization: org('member') }))).toEqual(['owner', 'admin', 'remove']);
    expect(memberActions(withOrgs(), person({ organization: org('admin') }))).toEqual(['owner', 'member', 'remove']);
  });

  it("never offers to change or remove the owner: making someone else owner hands the role over", () => {
    expect(memberActions(withOrgs(), person({ organization: org('owner') }))).toEqual([]);
  });

  it('follows the permission and the admin rule', () => {
    expect(memberActions(admin(ALL), person({ organization: org('member') }))).toEqual([]);
    const otherAdmin = person({ organization: org('member'), roles: ['admin'], is_admin: true });
    expect(memberActions(withOrgs(), otherAdmin)).toEqual([]);
    expect(memberActions(withOrgs({ is_super_admin: true }), otherAdmin)).toEqual(['owner', 'admin', 'remove']);
  });
});

describe('an organization status line', () => {
  it('says how the trial stands without blocking anything', () => {
    expect(orgState({ status: 'trial', trial_days_left: 9, trial_ends_at: null })).toEqual({ label: 'Free trial · 9 days left', tone: 'info' });
    expect(orgState({ status: 'trial', trial_days_left: 2, trial_ends_at: null }).tone).toBe('warning');
    expect(orgState({ status: 'trial', trial_days_left: 1, trial_ends_at: null }).label).toBe('Free trial · last day');
    expect(orgState({ status: 'trial', trial_days_left: 0, trial_ends_at: null }).label).toBe('Free trial ended today');
    expect(orgState({ status: 'trial', trial_days_left: -3, trial_ends_at: null }).label).toBe('Free trial ended 3 days ago');
    expect(orgState({ status: 'active', trial_days_left: null, trial_ends_at: null })).toEqual({ label: 'Active', tone: 'success' });
    expect(orgState({ status: 'suspended', trial_days_left: null, trial_ends_at: null }).tone).toBe('danger');
  });
});
