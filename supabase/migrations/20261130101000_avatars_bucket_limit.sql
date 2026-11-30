-- Group and profile photos straight from a phone camera can pass 5 MB.
update storage.buckets set file_size_limit = 10485760 where id = 'avatars';
