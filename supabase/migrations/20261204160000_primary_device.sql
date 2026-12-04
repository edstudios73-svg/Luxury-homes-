-- Marks which device a push subscription belongs to, so the owner can make one device the only
-- one that gets notifications. The chosen device id is stored in settings.primary_device.
alter table push_subscriptions add column if not exists device_id text;
