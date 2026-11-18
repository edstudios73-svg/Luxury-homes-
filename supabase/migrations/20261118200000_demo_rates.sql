-- Demonstration residences: a flat GHS 2,000 per night, no weekly/monthly rates or extra fees.
-- They remain labelled as demos and cannot be quoted or reserved (see quoteStay).
update properties
set nightly_rate = 200000, weekly_rate = null, monthly_rate = null, updated_at = now()
where is_demo;

delete from property_fees where property_id in (select id from properties where is_demo);

insert into schema_migrations (version) values ('20261118200000_demo_rates') on conflict do nothing;
