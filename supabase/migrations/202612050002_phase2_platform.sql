-- Phase 2 backend platform schema:
-- 1. Custom durations (120..900s in 60s steps) + proportional assistant turn capacity
-- 2. Custom user topics + researched Topic Briefs
-- 3. Unified secure documents (Job Resumes & Viva Study PDFs)
-- 4. Split interview tracks, v2 mode-specific rubrics, not-applicable scoring, Argument Polisher, Silent Observer
-- 5. Durable Postgres SKIP LOCKED job queue + self-hosted operational logging/alerts
set lock_timeout = '5s';

-- 1. Topics: allow per-user custom topics alongside the 5 curated public topics
alter table samvaad.topics
  drop constraint if exists topics_title_key,
  drop constraint if exists topics_sort_order_key,
  drop constraint if exists topics_title_check,
  drop constraint if exists topics_category_check,
  drop constraint if exists topics_description_check,
  drop constraint if exists topics_sort_order_check;

alter table samvaad.topics
  alter column sort_order drop not null,
  add column if not exists user_id uuid references samvaad.profiles(id) on delete cascade,
  add column if not exists status text not null default 'ready'
    check (status in ('queued', 'researching', 'ready', 'failed')),
  add column if not exists research_brief jsonb,
  add column if not exists research_error text check (research_error is null or char_length(research_error) <= 500),
  add column if not exists researched_at timestamptz;

alter table samvaad.topics
  add constraint topics_title_check check (char_length(trim(title)) between 5 and 240),
  add constraint topics_category_check check (category in ('Education', 'Career', 'Society', 'Policy', 'Technology', 'Custom')),
  add constraint topics_description_check check (char_length(trim(description)) <= 500),
  add constraint topics_sort_order_check check (sort_order is null or sort_order between 1 and 100);

create unique index if not exists topics_system_title_unique
  on samvaad.topics (lower(trim(title)))
  where user_id is null;
create unique index if not exists topics_system_sort_unique
  on samvaad.topics (sort_order)
  where user_id is null and sort_order is not null;
create unique index if not exists topics_user_title_unique
  on samvaad.topics (user_id, lower(trim(title)))
  where user_id is not null;
create index if not exists topics_user_created
  on samvaad.topics (user_id, created_at desc)
  where user_id is not null;

drop policy if exists topics_select_active on samvaad.topics;
create policy topics_select_active on samvaad.topics
  for select to anon, authenticated
  using (
    is_active
    and (
      user_id is null
      or (select auth.uid()) = user_id
    )
  );

-- 2. Documents: unified storage/extraction metadata for Job Resumes & Viva PDFs
create table if not exists samvaad.documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references samvaad.profiles(id) on delete cascade,
  kind text not null check (kind in ('resume', 'viva_material')),
  filename text not null check (char_length(trim(filename)) between 1 and 240),
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('application/pdf', 'text/plain')),
  byte_size integer not null check (byte_size between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'uploaded'
    check (status in ('uploaded', 'extracting', 'ready', 'failed', 'deleted')),
  page_count integer check (page_count is null or page_count >= 0),
  extracted_text text check (extracted_text is null or char_length(extracted_text) <= 60000),
  structured_summary jsonb,
  error_message text check (error_message is null or char_length(error_message) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create index if not exists documents_user_created
  on samvaad.documents (user_id, created_at desc)
  where status <> 'deleted';

alter table samvaad.documents enable row level security;
create policy documents_select_own on samvaad.documents
  for select to authenticated
  using (user_id = auth.uid() and status <> 'deleted');

revoke all on samvaad.documents from public, anon, authenticated;
grant select on samvaad.documents to authenticated;
grant all on samvaad.documents to service_role;

-- 3. Sessions & feedback: custom durations, interview tracks, v2 rubrics, polishes & observer notes
alter table samvaad.sessions
  drop constraint if exists sessions_planned_duration_seconds_check,
  drop constraint if exists sessions_rubric_version_check,
  drop constraint if exists session_mode_rubric;

alter table samvaad.sessions
  add column if not exists interview_track text check (interview_track is null or interview_track in ('job', 'general')),
  add column if not exists document_id uuid references samvaad.documents(id) on delete set null,
  add column if not exists session_context jsonb not null default '{}'::jsonb,
  add column if not exists argument_polishes jsonb check (argument_polishes is null or jsonb_typeof(argument_polishes) = 'array'),
  add column if not exists observer_notes jsonb check (observer_notes is null or jsonb_typeof(observer_notes) = 'object');

alter table samvaad.sessions
  add constraint sessions_planned_duration_seconds_check
    check (planned_duration_seconds between 120 and 900 and planned_duration_seconds % 60 = 0),
  add constraint sessions_rubric_version_check
    check (rubric_version in (
      'gd-legacy-v1', 'gd-ensemble-v1', 'interview-v1', 'viva-v1', 'debate-v1', 'presentation-v1',
      'interview-job-v2', 'interview-general-v2', 'gd-v2', 'debate-v2', 'viva-v2', 'presentation-v2'
    )),
  add constraint session_mode_rubric
    check (
      (mode = 'group_discussion' and rubric_version in ('gd-legacy-v1', 'gd-ensemble-v1', 'gd-v2'))
      or (mode = 'interview' and rubric_version in ('interview-v1', 'interview-job-v2', 'interview-general-v2'))
      or (mode in ('viva', 'debate', 'presentation') and rubric_version in (mode || '-v1', mode || '-v2'))
    );

alter table samvaad.session_feedback
  drop constraint if exists session_feedback_score_check;

alter table samvaad.session_feedback
  alter column dimension type text using dimension::text,
  alter column score drop not null,
  add column if not exists not_applicable boolean not null default false,
  add column if not exists dimension_label text;

alter table samvaad.session_feedback
  add constraint session_feedback_score_check
    check ((not_applicable = true and score is null) or (not_applicable = false and score between 1 and 5));

-- 4. Speech turns: expand actors for 3-peer GD and mode-specific roles
alter table samvaad.speech_turns
  drop constraint if exists speech_turns_actor_check;

alter table samvaad.speech_turns
  add constraint speech_turns_actor_check
    check (actor in ('student', 'coach', 'moderator', 'peer_a', 'peer_b', 'peer_c', 'interviewer', 'examiner', 'opponent', 'audience'));

-- 5. Durable job queue + self-hosted observability tables
create table if not exists samvaad.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references samvaad.profiles(id) on delete cascade,
  job_type text not null check (job_type in ('topic_research', 'document_extract', 'session_review')),
  target_id uuid not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  stage text not null default 'queued',
  progress_message text not null default 'Queued',
  attempts integer not null default 0 check (attempts between 0 and 5),
  max_attempts integer not null default 3 check (max_attempts between 1 and 5),
  lease_token uuid,
  lease_until timestamptz,
  run_after timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb,
  error_code text,
  error_message text check (error_message is null or char_length(error_message) <= 500),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists jobs_due_idx
  on samvaad.jobs (run_after, created_at)
  where status in ('queued', 'running');
create index if not exists jobs_user_target_idx
  on samvaad.jobs (user_id, target_id, created_at desc);

alter table samvaad.jobs enable row level security;
create policy jobs_select_own on samvaad.jobs
  for select to authenticated
  using (user_id = auth.uid());

revoke all on samvaad.jobs from public, anon, authenticated;
grant select on samvaad.jobs to authenticated;
grant all on samvaad.jobs to service_role;

create table if not exists samvaad.system_events (
  id bigint generated always as identity primary key,
  source text not null check (source in ('web', 'gateway', 'worker')),
  level text not null check (level in ('info', 'warn', 'error')),
  event text not null check (char_length(event) between 1 and 80),
  code text check (code is null or char_length(code) <= 80),
  correlation_id text check (correlation_id is null or char_length(correlation_id) <= 120),
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists system_events_created_idx on samvaad.system_events (created_at desc);
create index if not exists system_events_level_idx on samvaad.system_events (level, created_at desc);

create table if not exists samvaad.system_alerts (
  id uuid primary key default gen_random_uuid(),
  alert_key text not null unique check (char_length(alert_key) between 1 and 120),
  severity text not null check (severity in ('warning', 'critical')),
  message text not null check (char_length(message) between 1 and 500),
  occurrences integer not null default 1 check (occurrences >= 1),
  resolved_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table samvaad.system_events enable row level security;
alter table samvaad.system_alerts enable row level security;
revoke all on samvaad.system_events, samvaad.system_alerts from public, anon, authenticated;
grant all on samvaad.system_events, samvaad.system_alerts to service_role;
grant usage, select on sequence samvaad.system_events_id_seq to service_role;

-- 6. Unified session creation, grant preserving gd-v2, speech events, scoring & job claiming
drop function if exists samvaad.create_speech_session(uuid, uuid, samvaad.difficulty_level, integer, uuid, integer, integer, text);

create or replace function samvaad.create_speech_session(
  p_user uuid,
  p_topic uuid,
  p_difficulty samvaad.difficulty_level,
  p_duration integer,
  p_key uuid,
  p_limit integer,
  p_max_duration integer,
  p_mode text default 'group_discussion',
  p_interview_track text default null,
  p_document_id uuid default null,
  p_context jsonb default '{}'::jsonb,
  p_rubric_tier text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing samvaad.sessions;
  result uuid;
  computed_rubric text;
  effective_track text;
  use_v2 boolean;
begin
  if p_user is null or p_topic is null or p_key is null
    or p_limit is null or p_limit not between 1 and 100
    or p_max_duration is null or p_max_duration < 120 or p_max_duration > 900 or p_max_duration % 60 <> 0
    or p_duration is null or p_duration < 120 or p_duration > p_max_duration or p_duration % 60 <> 0
    or p_difficulty is null
    or p_mode is null or p_mode not in ('interview', 'viva', 'debate', 'group_discussion', 'presentation')
    or (p_mode = 'interview' and p_interview_track is not null and p_interview_track not in ('job', 'general'))
    or (p_mode <> 'interview' and p_interview_track is not null)
    or (p_rubric_tier is not null and p_rubric_tier not in ('v1', 'v2'))
    or (p_context is not null and jsonb_typeof(p_context) <> 'object')
  then
    raise exception 'VALIDATION_ERROR';
  end if;

  use_v2 := (
    p_rubric_tier = 'v2'
    or (
      p_rubric_tier is null and (
        p_interview_track is not null
        or p_document_id is not null
        or (p_context is not null and p_context <> '{}'::jsonb)
      )
    )
  );
  effective_track := case
    when p_mode = 'interview' and (use_v2 or p_interview_track is not null) then coalesce(p_interview_track, 'general')
    else null
  end;
  computed_rubric := case
    when use_v2 then
      case
        when p_mode = 'interview' and effective_track = 'job' then 'interview-job-v2'
        when p_mode = 'interview' then 'interview-general-v2'
        when p_mode = 'group_discussion' then 'gd-v2'
        else p_mode || '-v2'
      end
    else
      case
        when p_mode = 'group_discussion' then 'gd-ensemble-v1'
        else p_mode || '-v1'
      end
  end;

  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));

  select * into existing from samvaad.sessions where user_id = p_user and creation_key = p_key;
  if found then
    if existing.topic_id <> p_topic
      or existing.difficulty <> p_difficulty
      or existing.planned_duration_seconds <> p_duration
      or existing.mode <> p_mode
      or existing.rubric_version <> computed_rubric
      or existing.interview_track is distinct from effective_track
      or existing.document_id is distinct from p_document_id
      or existing.session_context is distinct from coalesce(p_context, '{}'::jsonb)
    then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return existing.id;
  end if;

  if not exists (
    select 1 from samvaad.topics t
    where t.id = p_topic and t.is_active and (t.user_id is null or t.user_id = p_user)
  ) then
    raise exception 'VALIDATION_ERROR';
  end if;

  if p_document_id is not null and not exists (
    select 1 from samvaad.documents d
    where d.id = p_document_id
      and d.user_id = p_user
      and d.status <> 'deleted'
      and (
        (p_mode = 'interview' and d.kind = 'resume')
        or (p_mode = 'viva' and d.kind = 'viva_material')
      )
  ) then
    raise exception 'VALIDATION_ERROR';
  end if;

  if (
    select count(*) from samvaad.sessions
    where user_id = p_user
      and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
  ) >= p_limit then
    raise exception 'RATE_LIMITED';
  end if;

  insert into samvaad.profiles(id) values (p_user) on conflict (id) do nothing;
  insert into samvaad.sessions(
    user_id, topic_id, difficulty, planned_duration_seconds, creation_key,
    mode, rubric_version, interview_track, document_id, session_context
  )
  values (
    p_user, p_topic, p_difficulty, p_duration, p_key,
    p_mode, computed_rubric, effective_track, p_document_id, coalesce(p_context, '{}'::jsonb)
  )
  returning id into result;

  return result;
end;
$$;

create or replace function samvaad.reserve_speech(p_user uuid, p_session uuid, p_hash text, p_minutes integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  s samvaad.sessions;
  r samvaad.speech_runs;
begin
  perform pg_advisory_xact_lock(hashtextextended('samvaad-voice-budget', 0));
  select * into s from samvaad.sessions where id = p_session and user_id = p_user for update;
  if not found then raise exception 'SESSION_NOT_FOUND'; end if;
  if s.status <> 'created' then raise exception 'SESSION_NOT_ACTIVE'; end if;
  if s.created_at < now() - interval '30 minutes' then raise exception 'SESSION_EXPIRED'; end if;
  if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' or p_minutes is null or p_minutes not between 1 and 10000 then
    raise exception 'VALIDATION_ERROR';
  end if;
  if exists (
    select 1 from samvaad.sessions
    where user_id = p_user and id <> p_session and status in ('awaiting_voice', 'in_progress') and processing_deadline > now()
  ) then
    raise exception 'SESSION_ALREADY_ACTIVE';
  end if;
  if coalesce((
    select sum(planned_duration_seconds) from samvaad.sessions
    where voice_reserved_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'
  ), 0) + s.planned_duration_seconds > p_minutes * 60 then
    raise exception 'CAPACITY_LIMIT';
  end if;

  insert into samvaad.speech_runs(session_id, grant_hash, grant_expires_at)
  values (s.id, p_hash, now() + interval '60 seconds')
  returning * into r;

  update samvaad.sessions
    set status = 'awaiting_voice',
        voice_reserved_at = now(),
        rubric_version = case
          when mode = 'group_discussion' and rubric_version = 'gd-legacy-v1' then 'gd-ensemble-v1'
          else rubric_version
        end,
        processing_deadline = now() + interval '10 minutes',
        next_poll_at = now() + interval '65 seconds',
        updated_at = now()
    where id = s.id;

  return jsonb_build_object('runId', r.id, 'expiresAt', r.grant_expires_at);
end;
$$;

-- Keep legacy create_session / create_speech_session compatible with custom durations if needed
create or replace function samvaad.create_session(
  p_user uuid,
  p_topic uuid,
  p_difficulty samvaad.difficulty_level,
  p_duration integer,
  p_key uuid,
  p_limit integer,
  p_max_duration integer
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing samvaad.sessions;
  result uuid;
begin
  if p_user is null or p_topic is null or p_key is null
    or p_limit is null or p_limit not between 1 and 100
    or p_max_duration is null or p_max_duration < 120 or p_max_duration > 900 or p_max_duration % 60 <> 0
    or p_duration is null or p_duration < 120 or p_duration > p_max_duration or p_duration % 60 <> 0
    or p_difficulty is null
  then
    raise exception 'VALIDATION_ERROR';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  select * into existing from samvaad.sessions where user_id = p_user and creation_key = p_key;
  if found then
    if existing.topic_id <> p_topic or existing.difficulty <> p_difficulty
      or existing.planned_duration_seconds <> p_duration then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return existing.id;
  end if;
  if not exists(select 1 from samvaad.topics where id = p_topic and is_active and user_id is null) then
    raise exception 'VALIDATION_ERROR';
  end if;
  if (select count(*) from samvaad.sessions where user_id = p_user
    and created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC') >= p_limit then
    raise exception 'RATE_LIMITED';
  end if;
  insert into samvaad.profiles(id) values(p_user) on conflict(id) do nothing;
  insert into samvaad.sessions(user_id, topic_id, difficulty, planned_duration_seconds, creation_key)
    values(p_user, p_topic, p_difficulty, p_duration, p_key) returning id into result;
  return result;
end;
$$;

create or replace function samvaad.consume_speech_grant(p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r samvaad.speech_runs;
  s samvaad.sessions;
  t samvaad.topics;
  d samvaad.documents;
begin
  select * into r from samvaad.speech_runs where grant_hash = p_hash for update;
  if not found or r.state <> 'reserved' or r.consumed_at is not null or r.grant_expires_at <= now() then
    raise exception 'SESSION_NOT_ACTIVE';
  end if;
  select * into s from samvaad.sessions where id = r.session_id for update;
  if s.status <> 'awaiting_voice' then
    raise exception 'SESSION_NOT_ACTIVE';
  end if;
  select * into t from samvaad.topics where id = s.topic_id;
  if s.document_id is not null then
    select * into d from samvaad.documents where id = s.document_id;
  end if;

  update samvaad.speech_runs
    set state = 'active',
        consumed_at = now(),
        started_at = now(),
        deadline = now() + make_interval(secs => s.planned_duration_seconds),
        heartbeat_at = now()
    where id = r.id;
  update samvaad.sessions
    set status = 'in_progress',
        started_at = now(),
        next_poll_at = now() + interval '30 seconds',
        updated_at = now()
    where id = s.id;

  return jsonb_build_object(
    'runId', r.id,
    'sessionId', s.id,
    'durationSeconds', s.planned_duration_seconds,
    'mode', s.mode,
    'rubricVersion', s.rubric_version,
    'interviewTrack', s.interview_track,
    'difficulty', s.difficulty,
    'topic', t.title,
    'topicBrief', t.research_brief,
    'documentSummary', case when d.id is not null and d.status = 'ready' then d.structured_summary else null end,
    'sessionContext', coalesce(s.session_context, '{}'::jsonb),
    'startedAt', now(),
    'deadline', now() + make_interval(secs => s.planned_duration_seconds)
  );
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
  s samvaad.sessions;
  existing samvaad.speech_turns;
  result bigint;
  idx integer;
  seg_count integer;
  delivery_id bigint;
  max_ai_turns integer;
  turns jsonb;
  raw text;
begin
  select * into r from samvaad.speech_runs where id = p_run for update;
  if not found or r.state not in ('active', 'draining') then raise exception 'SESSION_NOT_ACTIVE'; end if;
  select * into s from samvaad.sessions where id = r.session_id and status = 'in_progress' for update;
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
      or idx > 4000
      or char_length(p_data->>'text') > 20000
      or (select coalesce(sum(char_length(text)), 0) from samvaad.speech_turns where run_id = r.id) + char_length(p_data->>'text') > 240000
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
      or p_data->>'actor' is null
      or p_data->>'actor' not in ('coach', 'moderator', 'peer_a', 'peer_b', 'peer_c', 'interviewer', 'examiner', 'opponent', 'audience')
      or jsonb_typeof(p_data->'text') is distinct from 'string'
      or char_length(p_data->>'text') not between 1 and 20000
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    max_ai_turns := greatest(18, ceil(s.planned_duration_seconds / 15.0)::integer);
    if (select count(*) from samvaad.speech_turns where run_id = r.id and actor <> 'student') >= max_ai_turns then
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
      or p_data->>'reason' is null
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

create or replace function samvaad.claim_speech_work(p_session uuid, p_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r samvaad.speech_runs;
  s samvaad.sessions;
  t samvaad.topics;
  d samvaad.documents;
begin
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

  if r.state = 'complete' and r.completeness = 'known-utterances-drained-v1' and s.transcript is not null then
    select * into t from samvaad.topics where id = s.topic_id;
    if s.document_id is not null then
      select * into d from samvaad.documents where id = s.document_id;
    end if;
    update samvaad.sessions
      set work_token = p_token,
          work_until = now() + interval '90 seconds'
      where id = s.id;
    return jsonb_build_object(
      'id', s.id,
      'transcript', s.transcript,
      'scoreAttempts', s.score_attempts,
      'mode', s.mode,
      'rubricVersion', s.rubric_version,
      'interviewTrack', s.interview_track,
      'difficulty', s.difficulty,
      'durationSeconds', s.planned_duration_seconds,
      'terminalReason', r.terminal_reason,
      'topic', t.title,
      'topicBrief', t.research_brief,
      'documentSummary', case when d.id is not null and d.status = 'ready' then d.structured_summary else null end,
      'sessionContext', coalesce(s.session_context, '{}'::jsonb)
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
  dim_count integer;
  computed_score integer;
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
      or jsonb_typeof(p_data->'practiceActions') is distinct from 'array'
      or jsonb_array_length(p_data->'practiceActions') <> 3
    then
      raise exception 'VALIDATION_ERROR';
    end if;
    dim_count := jsonb_array_length(p_data->'dimensions');
    if dim_count < 4 or dim_count > 12 then
      raise exception 'VALIDATION_ERROR';
    end if;

    delete from samvaad.session_feedback where session_id = s.id;
    for item in select value from jsonb_array_elements(p_data->'dimensions') loop
      insert into samvaad.session_feedback(
        session_id, dimension, dimension_label, not_applicable, score, reason, evidence_quote
      )
      values(
        s.id,
        item->>'dimension',
        item->>'label',
        coalesce((item->>'notApplicable')::boolean, false),
        case when coalesce((item->>'notApplicable')::boolean, false) then null else (item->>'score')::integer end,
        item->>'reason',
        item->>'evidenceQuote'
      );
    end loop;

    select round(avg(f.score) / 5 * 100)::integer
      into computed_score
      from samvaad.session_feedback f
      where f.session_id = s.id and f.not_applicable = false and f.score is not null;

    if computed_score is null then
      raise exception 'VALIDATION_ERROR';
    end if;

    update samvaad.sessions
      set status = 'completed',
          overall_score = computed_score,
          dimension_scores = p_data->'dimensions',
          strongest_moment = p_data->'strongestMoment',
          weakest_moment = p_data->'weakestMoment',
          practice_actions = p_data->'practiceActions',
          argument_polishes = case when jsonb_typeof(p_data->'argumentPolishes') = 'array' then p_data->'argumentPolishes' else null end,
          observer_notes = case when jsonb_typeof(p_data->'observerNotes') = 'object' then p_data->'observerNotes' else null end,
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

create or replace function samvaad.claim_next_jobs(
  p_worker uuid,
  p_types text[],
  p_limit integer default 3,
  p_job_id uuid default null
)
returns setof samvaad.jobs
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_worker is null or p_limit is null or p_limit not between 1 and 20 then
    raise exception 'VALIDATION_ERROR';
  end if;

  -- Close crashed final-attempt jobs whose worker lease expired so they never strand in 'running'.
  update samvaad.jobs j
    set status = 'failed',
        stage = 'failed',
        progress_message = 'Background task timed out after final attempt.',
        error_code = 'LEASE_EXPIRED',
        error_message = 'Worker lease expired after maximum retries.',
        lease_token = null,
        lease_until = null,
        updated_at = now()
  where j.status = 'running'
    and j.lease_until <= now()
    and j.attempts >= j.max_attempts;

  return query
  with picked as (
    select j.id
    from samvaad.jobs j
    where j.job_type = any(p_types)
      and (p_job_id is null or j.id = p_job_id)
      and (
        (j.status = 'queued' and j.run_after <= now())
        or (j.status = 'running' and j.lease_until <= now())
      )
      and j.attempts < j.max_attempts
    order by j.run_after asc, j.created_at asc
    limit p_limit
    for update skip locked
  )
  update samvaad.jobs j
    set status = 'running',
        attempts = j.attempts + 1,
        lease_token = p_worker,
        lease_until = now() + interval '120 seconds',
        started_at = coalesce(j.started_at, now()),
        updated_at = now()
  from picked
  where j.id = picked.id
  returning j.*;
end;
$$;

create or replace function samvaad.prune_system_logs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed integer;
begin
  delete from samvaad.system_events where created_at < now() - interval '30 days';
  get diagnostics removed = row_count;
  delete from samvaad.system_alerts where resolved_at is not null and resolved_at < now() - interval '30 days';
  return removed;
end;
$$;

revoke all on function
  samvaad.create_speech_session(uuid, uuid, samvaad.difficulty_level, integer, uuid, integer, integer, text, text, uuid, jsonb, text),
  samvaad.create_session(uuid, uuid, samvaad.difficulty_level, integer, uuid, integer, integer),
  samvaad.reserve_speech(uuid, uuid, text, integer),
  samvaad.consume_speech_grant(text),
  samvaad.speech_event(uuid, text, jsonb),
  samvaad.claim_speech_work(uuid, uuid),
  samvaad.advance_work(uuid, uuid, text, jsonb),
  samvaad.claim_next_jobs(uuid, text[], integer, uuid),
  samvaad.prune_system_logs()
  from public, anon, authenticated;

grant execute on function
  samvaad.create_speech_session(uuid, uuid, samvaad.difficulty_level, integer, uuid, integer, integer, text, text, uuid, jsonb, text),
  samvaad.create_session(uuid, uuid, samvaad.difficulty_level, integer, uuid, integer, integer),
  samvaad.reserve_speech(uuid, uuid, text, integer),
  samvaad.consume_speech_grant(text),
  samvaad.speech_event(uuid, text, jsonb),
  samvaad.claim_speech_work(uuid, uuid),
  samvaad.advance_work(uuid, uuid, text, jsonb),
  samvaad.claim_next_jobs(uuid, text[], integer, uuid),
  samvaad.prune_system_logs()
  to service_role;

reset lock_timeout;
