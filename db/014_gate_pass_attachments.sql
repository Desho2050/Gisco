insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'gate-pass-attachments',
  'gate-pass-attachments',
  false,
  10485760,
  array['image/jpeg', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'application/pdf'];

drop policy if exists "Authenticated users can read gate pass attachments" on storage.objects;
drop policy if exists "Authenticated users can upload gate pass attachments" on storage.objects;
drop policy if exists "Authenticated users can replace gate pass attachments" on storage.objects;
drop policy if exists "Authenticated users can remove old gate pass attachments" on storage.objects;

create policy "Authenticated users can read gate pass attachments"
on storage.objects for select to authenticated
using (
  bucket_id = 'gate-pass-attachments'
  and exists (
    select 1
    from public.employee_passports
    where id::text = split_part(name, '/', 1)
  )
);

create policy "Authenticated users can upload gate pass attachments"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'gate-pass-attachments'
  and name ~ '^[^/]+/(front|back)\.(jpg|pdf)$'
  and exists (
    select 1
    from public.employee_passports
    where id::text = split_part(name, '/', 1)
  )
);

create policy "Authenticated users can replace gate pass attachments"
on storage.objects for update to authenticated
using (
  bucket_id = 'gate-pass-attachments'
  and exists (
    select 1
    from public.employee_passports
    where id::text = split_part(name, '/', 1)
  )
)
with check (
  bucket_id = 'gate-pass-attachments'
  and name ~ '^[^/]+/(front|back)\.(jpg|pdf)$'
  and exists (
    select 1
    from public.employee_passports
    where id::text = split_part(name, '/', 1)
  )
);

create policy "Authenticated users can remove old gate pass attachments"
on storage.objects for delete to authenticated
using (
  bucket_id = 'gate-pass-attachments'
  and name ~ '^[^/]+/(front|back)\.(jpg|pdf)$'
  and exists (
    select 1
    from public.employee_passports
    where id::text = split_part(name, '/', 1)
  )
);
