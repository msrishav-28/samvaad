-- Forward cleanup and concurrency/recovery fixes for the direct-speech runtime.
-- Preserves all user accounts, profiles, topics, active sessions, feedback, speech_runs, and speech_turns.
set lock_timeout = '5s';

create or replace function samvaad.claim_speech_work(p_session uuid, p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r samvaad.speech_runs;
  s samvaad.sessions;
begin
  -- Lock speech_runs before sessions to match consume_speech_grant, start_speech, and speech_event.
  select * into r from samvaad.speech_runs where session_id = p_session for update;
  if not found then return null; end if;

  select * into s from samvaad.sessions where id = p_session for update;
  if not found
    or s.status not in ('awaiting_voice', 'in_progress', 'processing')
    or s.work_until > now()
    or s.next_poll_at > now()
  then
    return null;
  end if;

  -- Never discard an already-drained transcript merely because scoring was delayed past processing_deadline.
  if r.state = 'complete' and r.completeness = 'known-utterances-drained-v1' and s.transcript is not null then
    update samvaad.sessions
      set work_token = p_token,
          work_until = now() + interval '90 seconds'
      where id = s.id;
    return jsonb_build_object(
      'id', s.id,
      'transcript', s.transcript,
      'scoreAttempts', s.score_attempts,
      'mode', s.mode,
      'topic', (select title from samvaad.topics where id = s.topic_id)
    );
  end if;

  if r.state = 'failed'
    or s.processing_deadline <= now()
    or (r.state = 'reserved' and r.grant_expires_at <= now())
    or (r.state in ('active', 'draining') and (r.heartbeat_at < now() - interval '45 seconds' or now() > r.deadline + interval '25 seconds'))
  then
    if r.state <> 'failed' then
      update samvaad.speech_runs
        set state = 'failed',
            completeness = coalesce(completeness, 'incomplete'),
            terminal_reason = coalesce(
              terminal_reason,
              case when now() > r.deadline + interval '25 seconds' then 'timeout' else 'disconnect' end
            )
        where id = r.id;
    end if;
    update samvaad.sessions
      set status = 'failed',
          error_code = 'VOICE_FAILED',
          error_message = 'The voice connection expired before evidence was complete.',
          next_poll_at = null,
          work_token = null,
          work_until = null,
          updated_at = now()
      where id = s.id;
    return null;
  end if;

  update samvaad.sessions
    set next_poll_at = now() + interval '15 seconds'
    where id = s.id;
  return null;
end;
$$;

create or replace function samvaad.speech_event(
  p_run uuid,
  p_action text,
  p_data jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r samvaad.speech_runs;
  existing samvaad.speech_turns;
  result bigint;
  idx integer;
  seg_count integer;
  delivery_id bigint;
  turns jsonb;
  raw text;
begin
  select * into r from samvaad.speech_runs where id = p_run for update;
  if not found or r.state not in ('active', 'draining') then raise exception 'SESSION_NOT_ACTIVE'; end if;
  perform 1 from samvaad.sessions where id = r.session_id and status = 'in_progress' for update;
  if not found then raise exception 'SESSION_NOT_ACTIVE'; end if;
  if now() > r.deadline + interval '25 seconds' then raise exception 'SESSION_EXPIRED'; end if;

  if p_action = 'heartbeat' then
    update samvaad.speech_runs set heartbeat_at = now() where id = r.id;
  elsif p_action = 'student' then
    if p_data is null
      or jsonb_typeof(p_data) <> 'object'
      or coalesce(p_data->>'index', '') !~ '^[0-9]+$'
      or jsonb_typeof(p_data->'text') is distinct from 'string'
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    idx := (p_data->>'index')::integer;
    if r.provider_request_id is null
      or p_data->>'segmentId' is distinct from r.provider_request_id || '-seg-' || idx
      or nullif(p_data->>'utteranceId', '') is null
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    select * into existing from samvaad.speech_turns where run_id = r.id and segment_index = idx;
    if found then
      if existing.text is distinct from p_data->>'text'
        or existing.provider_segment_id is distinct from p_data->>'segmentId'
        or existing.utterance_id is distinct from p_data->>'utteranceId'
      then
        raise exception 'EVIDENCE_CONFLICT';
      end if;
      return jsonb_build_object('id', existing.id);
    end if;
    if idx <> r.last_segment + 1
      or idx > 2000
      or (select coalesce(sum(char_length(text)), 0) from samvaad.speech_turns where run_id = r.id) + char_length(p_data->>'text') > 120000
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    insert into samvaad.speech_turns(run_id, actor, text, provider_segment_id, segment_index, utterance_id, delivery)
      values(r.id, 'student', p_data->>'text', p_data->>'segmentId', idx, p_data->>'utteranceId', 'provider-final')
      returning id into result;
    update samvaad.speech_runs set last_segment = idx, heartbeat_at = now() where id = r.id;
    return jsonb_build_object('id', result);
  elsif p_action = 'assistant' then
    if r.state <> 'active'
      or now() >= r.deadline
      or p_data->>'actor' not in ('coach', 'moderator', 'peer_a', 'peer_b')
      or jsonb_typeof(p_data->'text') is distinct from 'string'
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    if (select count(*) from samvaad.speech_turns where run_id = r.id and actor <> 'student') >= 18 then
      raise exception 'CAPACITY_LIMIT';
    end if;
    insert into samvaad.speech_turns(run_id, actor, text, delivery)
      values(r.id, p_data->>'actor', p_data->>'text', 'generated')
      returning id into result;
    return jsonb_build_object('id', result);
  elsif p_action = 'delivery' then
    if p_data->>'state' is null
      or p_data->>'state' not in ('sent', 'interrupted')
      or coalesce(p_data->>'id', '') !~ '^[0-9]+$'
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    delivery_id := (p_data->>'id')::bigint;
    select * into existing from samvaad.speech_turns where id = delivery_id and run_id = r.id and actor <> 'student';
    if not found then raise exception 'VALIDATION_ERROR'; end if;
    if existing.delivery = p_data->>'state' then return '{}'::jsonb; end if;
    if existing.delivery <> 'generated' then raise exception 'EVIDENCE_CONFLICT'; end if;
    update samvaad.speech_turns set delivery = p_data->>'state'
      where id = delivery_id and run_id = r.id and actor <> 'student' and delivery = 'generated';
    if not found then raise exception 'VALIDATION_ERROR'; end if;
  elsif p_action = 'drain' then
    update samvaad.speech_runs set state = 'draining', heartbeat_at = now() where id = r.id;
  elsif p_action = 'complete' then
    if coalesce(p_data->>'segments', '') !~ '^[0-9]+$' then raise exception 'VALIDATION_ERROR'; end if;
    seg_count := (p_data->>'segments')::integer;
    if r.state <> 'draining'
      or r.provider_request_id is null
      or seg_count is distinct from r.last_segment
      or r.last_segment < 1
      or p_data->>'reason' not in ('manual', 'deadline')
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    if not exists(select 1 from samvaad.speech_turns where run_id = r.id and actor = 'student' and text !~ '^[[:space:]]*$') then
      raise exception 'EVIDENCE_EMPTY';
    end if;
    select jsonb_agg(jsonb_build_object('speaker', case when actor = 'student' then 'user' else 'assistant' end, 'actor', actor, 'text', text, 'delivery', delivery) order by id),
           string_agg((case when actor = 'student' then 'user' else 'assistant' end) || ': ' || text, E'\n' order by id)
      into turns, raw
      from samvaad.speech_turns
      where run_id = r.id and ((actor = 'student' and text !~ '^[[:space:]]*$') or delivery = 'sent');
    update samvaad.speech_runs set state = 'complete', completeness = 'known-utterances-drained-v1', terminal_reason = p_data->>'reason', heartbeat_at = now() where id = r.id;
    update samvaad.sessions set transcript = jsonb_build_object('raw', raw, 'parsed', true, 'turns', turns), status = 'processing', next_poll_at = now(), updated_at = now() where id = r.session_id;
  elsif p_action = 'fail' then
    update samvaad.speech_runs set state = 'failed', completeness = 'incomplete', terminal_reason = 'provider', heartbeat_at = now() where id = r.id;
    update samvaad.sessions set status = 'failed', error_code = 'VOICE_FAILED', error_message = 'The verified voice stream could not be completed.', next_poll_at = null, updated_at = now() where id = r.session_id;
  else
    raise exception 'VALIDATION_ERROR';
  end if;

  return '{}'::jsonb;
end;
$$;

create or replace function samvaad.advance_work(
  p_session uuid,
  p_token uuid,
  p_action text,
  p_data jsonb default '{}'::jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  s samvaad.sessions;
  item jsonb;
begin
  select * into s from samvaad.sessions where id = p_session for update;
  if not found
    or s.work_token is distinct from p_token
    or s.work_until <= now()
    or s.status not in ('awaiting_voice', 'in_progress', 'processing')
  then
    return false;
  end if;

  if p_action = 'score_attempt' then
    if s.transcript is null or s.score_attempts >= 2 then return false; end if;
    update samvaad.sessions set score_attempts = score_attempts + 1, updated_at = now() where id = s.id;
  elsif p_action = 'retry' then
    update samvaad.sessions set next_poll_at = now() + interval '15 seconds', work_token = null, work_until = null, updated_at = now() where id = s.id;
  elsif p_action = 'fail' then
    if p_data->>'code' not in ('VOICE_FAILED', 'TRANSCRIPT_UNAVAILABLE', 'SCORING_FAILED')
      or p_data->>'code' is null
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    update samvaad.sessions
      set status = 'failed',
          error_code = p_data->>'code',
          error_message = 'This round could not be completed. Please start a new round.',
          next_poll_at = null,
          work_token = null,
          work_until = null,
          updated_at = now()
      where id = s.id;
  elsif p_action = 'complete' then
    if s.transcript is null
      or s.score_attempts < 1
      or jsonb_typeof(p_data->'dimensions') is distinct from 'array'
      or jsonb_array_length(p_data->'dimensions') <> 8
      or jsonb_typeof(p_data->'practiceActions') is distinct from 'array'
      or jsonb_array_length(p_data->'practiceActions') <> 3
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    for item in select value from jsonb_array_elements(p_data->'dimensions') loop
      insert into samvaad.session_feedback(session_id, dimension, score, reason, evidence_quote)
        values(
          s.id,
          (item->>'dimension')::samvaad.score_dimension,
          (item->>'score')::integer,
          item->>'reason',
          item->>'evidenceQuote'
        );
    end loop;
    update samvaad.sessions
      set status = 'completed',
          overall_score = (select round(avg(f.score) / 5 * 100)::integer from samvaad.session_feedback f where f.session_id = s.id),
          dimension_scores = p_data->'dimensions',
          strongest_moment = p_data->'strongestMoment',
          weakest_moment = p_data->'weakestMoment',
          practice_actions = p_data->'practiceActions',
          completed_at = now(),
          error_code = null,
          error_message = null,
          next_poll_at = null,
          work_token = null,
          work_until = null,
          updated_at = now()
      where id = s.id;
  else
    raise exception 'VALIDATION_ERROR';
  end if;

  return true;
end;
$$;

revoke all on function samvaad.claim_speech_work(uuid, uuid), samvaad.speech_event(uuid, text, jsonb), samvaad.advance_work(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function samvaad.claim_speech_work(uuid, uuid), samvaad.speech_event(uuid, text, jsonb), samvaad.advance_work(uuid, uuid, text, jsonb) to service_role;

-- Drop unused legacy Agent Builder / v1 voice processing footprint.
drop function if exists samvaad.reserve_voice(uuid, uuid, text, integer);
drop function if exists samvaad.reserve_voice_v1(uuid, uuid, text, integer);
drop function if exists samvaad.finish_mint(uuid, uuid, text);
drop function if exists samvaad.fail_mint(uuid, uuid);
drop function if exists samvaad.request_completion(uuid, uuid);
drop function if exists samvaad.claim_work(uuid, uuid);
drop function if exists samvaad.claim_work_v1(uuid, uuid);
drop function if exists samvaad.receive_event(text, text, text, text);
drop table if exists samvaad.session_events;
alter table samvaad.sessions
  drop column if exists voice_agent_id,
  drop column if exists voice_run_id,
  drop column if exists voice_execution_id;

reset lock_timeout;
