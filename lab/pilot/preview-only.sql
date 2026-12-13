-- Only in a new synthetic database. No client role can access the shared aggregate.
begin;
create table public.service_center_preview (
  singleton boolean primary key default true check(singleton),
  revision integer not null default 0,
  payload jsonb not null default '{}'::jsonb check(jsonb_typeof(payload)='object')
);
alter table public.service_center_preview enable row level security;
revoke all on public.service_center_preview from public,anon,authenticated;
grant select,update on public.service_center_preview to service_role;
insert into public.service_center_preview default values;
notify pgrst,'reload schema';
commit;
