-- Local development only. A many-use invite so signup can be exercised without an operator.
insert into public.invites (code, created_by, uses_left)
values ('heard-dev-invite', null, 1000)
on conflict (code) do nothing;
