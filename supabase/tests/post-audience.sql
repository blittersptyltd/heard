begin;
do $$
declare op uuid;
begin
  op := public.claim_post_audience('@author:test','$original','$original','everyone','device-a');
  assert op is not null;
  assert public.claim_post_audience('@author:test','$original','$original','everyone','device-a') = op;
  assert public.claim_post_audience('@author:test','$original','$original','everyone','device-b') is null;
  update public.post_audience_operations set pending = false, current_event = '$public' where operation_id = op;
  assert public.claim_post_audience('@author:test','$original','$original','everyone','device-b') is null;
  assert public.claim_post_audience('@author:test','$original','$public','connections','device-b') is not null;
  assert not has_table_privilege('anon','public.post_audience_operations','SELECT');
  assert not has_function_privilege('authenticated','public.claim_post_audience(text,text,text,text,text)','execute');
end;
$$;
rollback;
