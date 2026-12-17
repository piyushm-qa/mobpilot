-- The admin panel's modules, permissions and roles (were apps/new_api/src/seeders).
-- super_admin and admin get every permission; `user` is every MobPilot account and gets none.

insert into public.modules (key, name, description, module_order, is_active) values
  ('user_management', 'User Management', 'User account creation, modification, and management', 1, true),
  ('role_management', 'Role Management', 'Role and permission management system', 2, true),
  ('releases', 'Releases', 'Desktop app installers and the updates people see', 3, true)
on conflict (key) do update
  set name = excluded.name, description = excluded.description, module_order = excluded.module_order;

insert into public.permissions (key, name, description, module_id, is_active)
select m.key || '.' || a.action,
       initcap(a.action) || ' ' || m.label,
       a.verb || ' ' || lower(m.label),
       m.id,
       true
  from (select id, key, case key when 'user_management' then 'Users'
                                 when 'role_management' then 'Roles'
                                 else 'Releases' end as label
          from public.modules) m
 cross join (values ('create', 'Create'), ('read', 'View'), ('update', 'Edit'), ('delete', 'Delete')) as a(action, verb)
on conflict (key) do update
  set name = excluded.name, description = excluded.description, module_id = excluded.module_id;

insert into public.roles (key, name, description, is_active)
select v.key, v.name, v.description, true
  from (values
    ('super_admin', 'Super Admin', 'Full system access with all permissions'),
    ('admin', 'Admin', 'Administrative access with most permissions'),
    ('user', 'User', 'MobPilot account')
  ) as v(key, name, description)
 where not exists (select 1 from public.roles r where r.key = v.key and r.deleted_at is null);

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
  from public.roles r
  cross join public.permissions p
 where r.key in ('super_admin', 'admin') and r.deleted_at is null
on conflict (role_id, permission_id) do nothing;
