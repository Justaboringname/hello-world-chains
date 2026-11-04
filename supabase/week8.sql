-- Week 8: the prompt chain tool. Paste into the Supabase SQL Editor and run
-- after the admin panel's admin.sql and week7.sql. Safe to run more than once.
--
--   prompt_chains, prompt_chain_steps   now create/update/delete, not just read
--   add/move/delete_prompt_chain_step   insert, reorder and remove steps
--                                       without leaving gaps in the order
--   prompt_chain_runs                   one run of a chain on one photo
--   prompt_chain_run_steps              what each step was sent and answered
--   start_prompt_chain_run              snapshot a chain's steps into a new run
--
-- Like week7.sql, everything is for superadmins only: RLS is on for every
-- table, every policy checks is_superadmin() from admin.sql, and anon gets
-- nothing. Runs are kept apart from generations, so a test run never shows
-- up in the main app's public feed.

-- 1. Steps: which ones see the photo -----------------------------------------------
-- The seeded one-step chains caption the photo directly, so they get it. Only
-- set when the column is first added, so re-running keeps later edits.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'prompt_chain_steps' and column_name = 'sends_image'
  ) then
    alter table public.prompt_chain_steps add column sends_image boolean not null default false;
    update public.prompt_chain_steps set sends_image = true where step_order = 1;
  end if;
end;
$$;

-- Prompts the tool can save, and a short note on what a step returns.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'prompt_chain_steps_prompt_length_check') then
    alter table public.prompt_chain_steps
      add constraint prompt_chain_steps_prompt_length_check
      check (char_length(system_prompt) <= 8000 and char_length(user_prompt) between 1 and 8000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'prompt_chain_steps_output_format_check') then
    alter table public.prompt_chain_steps
      add constraint prompt_chain_steps_output_format_check
      check (char_length(output_format) <= 300);
  end if;
end;
$$;

-- 2. Reordering without gaps or clashes ---------------------------------------------
-- Moving step 3 to the top changes every order in between at once. A plain
-- unique constraint is checked row by row, so the first row would clash with
-- the step it's replacing. DEFERRABLE (still INITIALLY IMMEDIATE) checks at
-- the end of each statement instead. Note: a deferrable constraint can't be
-- an ON CONFLICT arbiter, so seeds use "where not exists" instead.
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conname = 'prompt_chain_steps_chain_id_step_order_key' and not condeferrable
  ) then
    alter table public.prompt_chain_steps drop constraint prompt_chain_steps_chain_id_step_order_key;
    alter table public.prompt_chain_steps
      add constraint prompt_chain_steps_chain_id_step_order_key
      unique (chain_id, step_order) deferrable initially immediate;
  end if;
end;
$$;

-- Steps live at 1..n with no gaps. These three are the only way the tool
-- changes step_order. security invoker: RLS and the grants below still decide
-- what the caller may do. The chain row is locked first, so two people
-- editing the same chain at once take turns instead of clashing.
create or replace function public.add_prompt_chain_step(
  p_chain_id bigint,
  p_name text,
  p_model_id bigint,
  p_temperature numeric,
  p_system_prompt text,
  p_user_prompt text,
  p_output_format text,
  p_sends_image boolean,
  p_position integer default null -- null: at the end
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  step_count integer;
  target integer;
  new_id bigint;
begin
  perform 1 from public.prompt_chains where id = p_chain_id for update;
  if not found then
    raise exception 'That chain doesn''t exist.' using errcode = 'P0002';
  end if;

  select count(*) into step_count from public.prompt_chain_steps where chain_id = p_chain_id;
  if step_count >= 10 then
    raise exception 'A chain can have at most 10 steps.' using errcode = '22023';
  end if;
  target := least(greatest(coalesce(p_position, step_count + 1), 1), step_count + 1);

  update public.prompt_chain_steps
     set step_order = step_order + 1
   where chain_id = p_chain_id and step_order >= target;

  insert into public.prompt_chain_steps
    (chain_id, step_order, name, model_id, temperature, system_prompt, user_prompt, output_format, sends_image)
  values
    (p_chain_id, target, p_name, p_model_id, p_temperature, coalesce(p_system_prompt, ''), p_user_prompt,
     p_output_format, coalesce(p_sends_image, false))
  returning id into new_id;

  return new_id;
end;
$$;

create or replace function public.move_prompt_chain_step(p_step_id bigint, p_position integer)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  chain bigint;
  current_position integer;
  step_count integer;
  target integer;
begin
  select chain_id into chain from public.prompt_chain_steps where id = p_step_id;
  if not found then
    raise exception 'That step doesn''t exist.' using errcode = 'P0002';
  end if;
  perform 1 from public.prompt_chains where id = chain for update;
  -- Read again under the lock: someone may have moved it meanwhile.
  select step_order into current_position from public.prompt_chain_steps where id = p_step_id;
  select count(*) into step_count from public.prompt_chain_steps where chain_id = chain;
  target := least(greatest(p_position, 1), step_count);
  if target = current_position then
    return;
  end if;

  update public.prompt_chain_steps
     set step_order = case
       when id = p_step_id then target
       when current_position < target and step_order > current_position and step_order <= target
         then step_order - 1
       when current_position > target and step_order >= target and step_order < current_position
         then step_order + 1
       else step_order
     end
   where chain_id = chain;
end;
$$;

create or replace function public.delete_prompt_chain_step(p_step_id bigint)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  chain bigint;
  removed_position integer;
begin
  select chain_id into chain from public.prompt_chain_steps where id = p_step_id;
  if not found then
    raise exception 'That step was already deleted.' using errcode = 'P0002';
  end if;
  perform 1 from public.prompt_chains where id = chain for update;

  delete from public.prompt_chain_steps where id = p_step_id returning step_order into removed_position;
  if removed_position is null then
    raise exception 'That step was already deleted.' using errcode = 'P0002';
  end if;

  update public.prompt_chain_steps
     set step_order = step_order - 1
   where chain_id = chain and step_order > removed_position;
end;
$$;

revoke execute on function public.add_prompt_chain_step(bigint, text, bigint, numeric, text, text, text, boolean, integer) from public, anon;
revoke execute on function public.move_prompt_chain_step(bigint, integer) from public, anon;
revoke execute on function public.delete_prompt_chain_step(bigint) from public, anon;
grant execute on function public.add_prompt_chain_step(bigint, text, bigint, numeric, text, text, text, boolean, integer) to authenticated;
grant execute on function public.move_prompt_chain_step(bigint, integer) to authenticated;
grant execute on function public.delete_prompt_chain_step(bigint) to authenticated;

-- 3. New chains join the mix at 0 ------------------------------------------------------
-- The admin panel's mix editor only changes weights, so a chain made here gets
-- its row right away, at 0 (never picked) until someone gives it a weight.
create or replace function public.add_chain_to_mix()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.prompt_chain_mix (chain_id, weight) values (new.id, 0)
  on conflict (chain_id) do nothing;
  return null;
end;
$$;

revoke execute on function public.add_chain_to_mix() from public, anon, authenticated;

drop trigger if exists add_chain_to_mix on public.prompt_chains;
create trigger add_chain_to_mix
  after insert on public.prompt_chains
  for each row execute function public.add_chain_to_mix();

-- 4. Runs ---------------------------------------------------------------------------
-- One run is one chain on one photo: either a photo already in the app
-- (generation_id) or one uploaded for the test, in the runner's own folder of
-- the photos bucket. The steps are copied in when the run starts, so editing
-- the chain later doesn't change what a past run says it sent.
create table if not exists public.prompt_chain_runs (
  id bigint generated always as identity primary key,
  chain_id bigint not null references public.prompt_chains (id) on delete cascade,
  chain_name text not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  generation_id bigint references public.generations (id) on delete set null,
  image_path text not null,
  location text check (char_length(location) <= 60),
  status text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  error text check (char_length(error) <= 1000),
  captions text[] not null default '{}' check (cardinality(captions) <= 5),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists prompt_chain_runs_chain_id_created_at_idx
  on public.prompt_chain_runs (chain_id, created_at desc);
create index if not exists prompt_chain_runs_created_at_idx
  on public.prompt_chain_runs (created_at desc);
create index if not exists prompt_chain_runs_generation_id_idx
  on public.prompt_chain_runs (generation_id);
create index if not exists prompt_chain_runs_user_id_idx
  on public.prompt_chain_runs (user_id);

create table if not exists public.prompt_chain_run_steps (
  run_id bigint not null references public.prompt_chain_runs (id) on delete cascade,
  step_order smallint not null check (step_order between 1 and 10),
  -- The step as it was when the run started.
  name text not null,
  model_name text,
  api_model_id text,
  temperature numeric(3, 2), -- null: the model's default
  sends_image boolean not null,
  system_prompt text not null,
  user_prompt text not null,
  output_format text,
  -- What happened.
  status text not null default 'pending' check (status in ('pending', 'succeeded', 'failed', 'skipped')),
  rendered_system_prompt text,
  rendered_user_prompt text, -- with {placeholders} filled in
  answered_by text, -- the model that answered: not the chosen one after a fallback
  note text check (char_length(note) <= 500),
  output text check (char_length(output) <= 20000),
  error text check (char_length(error) <= 1000),
  duration_ms integer check (duration_ms >= 0),
  finished_at timestamptz,
  primary key (run_id, step_order)
);

-- The server's clock, not the app's, says when something finished.
create or replace function public.stamp_run_finished()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.finished_at := null;
  elsif new.status is distinct from old.status and new.status <> 'running' and new.status <> 'pending' then
    new.finished_at := now();
  else
    new.finished_at := old.finished_at;
  end if;
  return new;
end;
$$;

revoke execute on function public.stamp_run_finished() from public, anon, authenticated;

drop trigger if exists stamp_run_finished on public.prompt_chain_runs;
create trigger stamp_run_finished
  before insert or update on public.prompt_chain_runs
  for each row execute function public.stamp_run_finished();

drop trigger if exists stamp_run_finished on public.prompt_chain_run_steps;
create trigger stamp_run_finished
  before insert or update on public.prompt_chain_run_steps
  for each row execute function public.stamp_run_finished();

-- Start a run: check the photo, then copy the chain's steps in, all in one
-- transaction. Returns the run id. The tool then runs the steps one request
-- at a time and saves each answer as it comes back.
create or replace function public.start_prompt_chain_run(
  p_chain_id bigint,
  p_generation_id bigint default null,
  p_image_path text default null,
  p_location text default null
)
returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  run_chain_name text;
  photo text;
  photo_location text;
  new_id bigint;
begin
  select name into run_chain_name from public.prompt_chains where id = p_chain_id;
  if not found then
    raise exception 'That chain doesn''t exist.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.prompt_chain_steps where chain_id = p_chain_id) then
    raise exception 'This chain has no steps yet. Add one first.' using errcode = '22023';
  end if;

  if p_generation_id is not null then
    select g.image_path, g.location into photo, photo_location
      from public.generations g where g.id = p_generation_id;
    if not found then
      raise exception 'That photo was deleted.' using errcode = 'P0002';
    end if;
  else
    -- An uploaded test photo has to be in the runner's own folder.
    if p_image_path is null or split_part(p_image_path, '/', 1) <> (select auth.uid()::text) then
      raise exception 'Choose a photo first.' using errcode = '22023';
    end if;
    photo := p_image_path;
    photo_location := nullif(trim(p_location), '');
  end if;

  insert into public.prompt_chain_runs (chain_id, chain_name, generation_id, image_path, location)
  values (p_chain_id, run_chain_name, p_generation_id, photo, photo_location)
  returning id into new_id;

  -- Temperature only where the model takes one (week7.sql: reasoning models don't).
  insert into public.prompt_chain_run_steps
    (run_id, step_order, name, model_name, api_model_id, temperature, sends_image,
     system_prompt, user_prompt, output_format)
  select new_id, s.step_order, s.name, m.name, m.api_model_id,
         case when m.supports_temperature then s.temperature end,
         s.sends_image, s.system_prompt, s.user_prompt, s.output_format
    from public.prompt_chain_steps s
    left join public.llm_models m on m.id = s.model_id
   where s.chain_id = p_chain_id
   order by s.step_order;

  return new_id;
end;
$$;

revoke execute on function public.start_prompt_chain_run(bigint, bigint, text, text) from public, anon;
grant execute on function public.start_prompt_chain_run(bigint, bigint, text, text) to authenticated;

-- 5. Privileges ------------------------------------------------------------------------
-- Supabase grants every new table to anon and authenticated by default, so
-- start from nothing and add back only what the tool uses. Ids, owners and
-- timestamps stay out of reach. A chain's slug is fixed once it exists: the
-- main app's photos point at their chain by it (generations.vibe).
revoke all on public.prompt_chain_runs, public.prompt_chain_run_steps from anon, authenticated;

grant insert (slug, name, description), update (name, description), delete
  on public.prompt_chains to authenticated;
grant insert (chain_id, step_order, name, model_id, temperature, system_prompt, user_prompt, output_format, sends_image),
      update (step_order, name, model_id, temperature, system_prompt, user_prompt, output_format, sends_image),
      delete
  on public.prompt_chain_steps to authenticated;

grant select, delete on public.prompt_chain_runs to authenticated;
grant insert (chain_id, chain_name, generation_id, image_path, location),
      update (status, error, captions)
  on public.prompt_chain_runs to authenticated;
grant select on public.prompt_chain_run_steps to authenticated;
grant insert (run_id, step_order, name, model_name, api_model_id, temperature, sends_image,
              system_prompt, user_prompt, output_format),
      update (status, rendered_system_prompt, rendered_user_prompt, answered_by, note, output, error, duration_ms)
  on public.prompt_chain_run_steps to authenticated;

-- 6. Row level security: superadmins only ------------------------------------------------
alter table public.prompt_chain_runs enable row level security;
alter table public.prompt_chain_run_steps enable row level security;

-- week7.sql's select policies stay; these add the writes the grants allow.
drop policy if exists "Superadmins can manage prompt chains" on public.prompt_chains;
create policy "Superadmins can manage prompt chains"
  on public.prompt_chains for all
  to authenticated
  using ((select public.is_superadmin()))
  with check ((select public.is_superadmin()));

drop policy if exists "Superadmins can manage prompt chain steps" on public.prompt_chain_steps;
create policy "Superadmins can manage prompt chain steps"
  on public.prompt_chain_steps for all
  to authenticated
  using ((select public.is_superadmin()))
  with check ((select public.is_superadmin()));

drop policy if exists "Superadmins can manage prompt chain runs" on public.prompt_chain_runs;
create policy "Superadmins can manage prompt chain runs"
  on public.prompt_chain_runs for all
  to authenticated
  using ((select public.is_superadmin()))
  with check ((select public.is_superadmin()));

drop policy if exists "Superadmins can manage prompt chain run steps" on public.prompt_chain_run_steps;
create policy "Superadmins can manage prompt chain run steps"
  on public.prompt_chain_run_steps for all
  to authenticated
  using ((select public.is_superadmin()))
  with check ((select public.is_superadmin()));

-- 7. A demo chain: the assignment's example, expanded to six steps ------------------------
-- It uses Claude Haiku 5.5 and Sonnet 5.5, which week7.sql didn't seed.
insert into public.llm_models (provider_id, name, api_model_id, supports_temperature, is_active)
select p.id, m.name, m.api_model_id, false, true
  from public.llm_providers p
  cross join (values
    ('Claude Haiku 5.5', 'claude-haiku-5-5'),
    ('Claude Sonnet 5.5', 'claude-sonnet-5-5')
  ) as m (name, api_model_id)
 where p.name = 'Anthropic'
on conflict (api_model_id) do nothing;

-- Describe the photo, find what's funny, draft ten captions (with the
-- glossary, {terms}, and the saved funny captions, {examples}), have an
-- editor score them, punch up the best six, and pick the final five. Only
-- added if no chain has its slug yet.
insert into public.prompt_chains (slug, name, description)
select 'describe-riff-caption', '🧪 Describe, riff, caption',
       'Six steps: describe the photo, find the funny angles, draft ten captions, score them, punch up the best, pick the final five'
 where not exists (select 1 from public.prompt_chains where slug = 'describe-riff-caption');

insert into public.prompt_chain_steps
  (chain_id, step_order, name, model_id, temperature, system_prompt, user_prompt, output_format, sends_image)
select c.id, s.step_order, s.name, (select id from public.llm_models where api_model_id = s.model), null,
       s.system_prompt, s.user_prompt, s.output_format, s.sends_image
  from public.prompt_chains c
  cross join (values
    (1, 'Describe the photo', 'claude-haiku-5-5', true,
     $p$You describe photos for a comedy writers' room. Be concrete and literal: who and what is in the frame, where it seems to be, what is happening, and any small odd details. No jokes yet.$p$,
     E'{location_line}\nDescribe this photo in 4 to 6 sentences.',
     'Plain text: a literal description of the photo'),
    (2, 'Find the funny angles', 'claude-haiku-5-5', false,
     $p$You are a comedy writer for a website where college students who are new to New York City post photos and vote on the funniest caption. Punch up, never down: no jokes about anyone's appearance, race, ethnicity, religion, gender, sexuality or disability.$p$,
     E'Here is a description of a photo:\n{previous}\n\nList 5 different comedic angles on it (an observation, an exaggeration, a comparison, a New York or college-life truth, an absurd what-if), one or two sentences each.',
     'Plain text: five numbered comedic angles'),
    (3, 'Draft ten captions', 'claude-sonnet-5-5', false,
     $p$You write photo captions for a website where college students who are new to New York City post photos from around the city, and everyone votes on the funniest caption.

Rules:
- Each draft takes a different angle on what is actually in the photo.
- One line each, under 100 characters. No hashtags, no surrounding quotation marks, at most one emoji.
- Be specific to this photo. Generic captions that could fit any picture lose.
- Use a glossary term only where it fits naturally.
- Be funny and kind: punch up. Never joke about anyone's appearance, race, ethnicity, religion, gender, sexuality or disability.$p$,
     E'The photo:\n{step_1}\n\nComedic angles to work from:\n{previous}\n\nGlossary (campus and city words the audience uses):\n{terms}\n\nCaptions people found funny before, to show the voice (don''t copy them):\n{examples}\n\nWrite 10 draft captions for this photo, numbered 1 to 10, one per line.',
     'Plain text: ten numbered draft captions'),
    (4, 'Score the drafts', 'claude-opus-5-5', false,
     $p$You are a tough comedy editor for a website where college students who are new to New York City vote on the funniest photo caption. You judge drafts; you don't write new ones.$p$,
     E'The photo:\n{step_1}\n\nDrafts:\n{previous}\n\nScore every draft from 1 to 10 on three things:\n- Funny: would a student laugh or send it to a friend?\n- Specific: could it only fit this photo?\n- Kind: it punches up. A draft that jokes about anyone''s appearance, race, ethnicity, religion, gender, sexuality or disability gets 0 overall.\n\nOne line per draft: its number, the three scores, the total, and a few words on what would make it better. Then list the numbers of the 6 best drafts.',
     'Plain text: three scores and a note per draft, then the 6 best'),
    (5, 'Punch up the best', 'claude-sonnet-5-5', false,
     $p$You are a comedy punch-up writer. You make good captions sharper: tighter wording, a stronger last word, a more specific detail. You keep each joke's idea.$p$,
     E'The photo:\n{step_1}\n\nDrafts:\n{step_3}\n\nThe editor''s scores and notes:\n{previous}\n\nRewrite the 6 drafts the editor picked, using the notes. Numbered, one per line, each under 100 characters, no hashtags, no surrounding quotation marks, at most one emoji.',
     'Plain text: six punched-up captions'),
    (6, 'Pick the final five', 'claude-opus-5-5', false,
     $p$You choose which captions go up for a vote on a website where college students who are new to New York City post photos, and everyone votes on the funniest caption.

Rules:
- Exactly 5 captions, each taking a different angle.
- One line each, under 100 characters. No hashtags, no surrounding quotation marks, at most one emoji.
- Be funny and kind: punch up. Never joke about anyone's appearance, race, ethnicity, religion, gender, sexuality or disability.$p$,
     E'The photo:\n{step_1}\n\nPunched-up captions:\n{previous}\n\nPick the 5 funniest that each take a different angle, fix anything that breaks the rules, and return them best first.',
     'JSON {"captions": [5 strings]}')
  ) as s (step_order, name, model, sends_image, system_prompt, user_prompt, output_format)
 where c.slug = 'describe-riff-caption'
   and not exists (select 1 from public.prompt_chain_steps x where x.chain_id = c.id);

-- 8. Check ---------------------------------------------------------------------------------
-- Every table the tool writes should have RLS on and a "Superadmins can manage" policy.
select c.relname as table_name,
       c.relrowsecurity as rls_on,
       count(p.policyname) filter (where p.policyname like 'Superadmins can manage%') as manage_policies
  from pg_class c
  left join pg_policies p on p.schemaname = 'public' and p.tablename = c.relname
 where c.relnamespace = 'public'::regnamespace
   and c.relname in ('prompt_chains', 'prompt_chain_steps', 'prompt_chain_runs', 'prompt_chain_run_steps')
 group by c.relname, c.relrowsecurity
 order by c.relname;
