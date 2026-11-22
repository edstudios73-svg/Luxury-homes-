-- Second business Mobile Money wallet (MTN), shown on the checkout next to the Telecel wallet.
insert into settings (key, value) values
  ('momo_payee_2', '{"name": "DORIS MENSAH", "number": "+233247004120", "network": "MTN MoMo"}')
on conflict (key) do update set value = excluded.value;
