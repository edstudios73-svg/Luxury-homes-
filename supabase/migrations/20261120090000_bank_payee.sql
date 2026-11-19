-- Company bank account for bank transfers (shown on the checkout once set).
insert into settings (key, value) values
  ('bank_payee', '{"bank_name": "GCB Bank", "account_name": "ABENA OFORIWAA", "account_number": "1011101978210", "branch": "", "swift": ""}')
on conflict (key) do update set value = excluded.value;
