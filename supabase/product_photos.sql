-- Only the backend service role can write/read originals. The app issues
-- expiring signed links after verifying organization membership.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('poster-product-photos','poster-product-photos',false,5242880,array['image/jpeg'])
on conflict(id) do nothing;
