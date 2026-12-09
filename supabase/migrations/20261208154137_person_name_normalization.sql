-- Capitalized person names (odd/tasks/customer-name-normalization.md, S2-S5).
--
-- Every customer and profile name is stored as typed, but with an initial capital per word:
--   * each word starts with a capital and continues in lowercase ("carlos ROQUE" -> "Carlos Roque");
--   * de, del, la, las, los and y stay lowercase after the first word ("Solorzano de la Cruz");
--   * a word that starts with a capital and has another capital after it is kept as typed
--     ("McDonald"), so deliberate spellings survive;
--   * whitespace runs collapse into one space and the name is trimmed.
-- Typos and missing accents are not corrected. Both databases use the ICU locale provider, so
-- initcap() capitalizes accented letters and each part of a hyphenated name ("José-María").
--
-- A BEFORE trigger applies the rule on every insert and every change of full_name, so every
-- write path is covered: the admin form inserts customers directly, collectors go through an RPC
-- and collectors' profiles come from an Edge Function. The DEV-to-PROD copy tool runs with
-- session_replication_role = replica, so copies keep the source spelling; DEV gets this same
-- migration, so its names are already normalized.
-- Updating profiles.full_name never invalidates sessions (only a role change does).
--
-- The existing names are normalized once below. Each changed row gets an audit_log entry with the
-- system reason 'Name capitalization normalized' and no actor (Auditoría shows "Sistema"); the
-- original spelling stays in that entry's old_data.
--
-- Rollback: drop the two triggers and both functions. To restore the original spelling of a row,
-- read old_data from its private.audit_log entry with that reason.

-- Same whitespace set as private.normalize_search_text (what JavaScript's \s matches).
create or replace function private.normalize_person_name(p_name text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_name is null then null
    else coalesce(
      (
        select string_agg(
          case
            when words.ordinal > 1
              and lower(words.word) in ('de', 'del', 'la', 'las', 'los', 'y')
              then lower(words.word)
            when words.word ~ '^[[:upper:]]'
              and words.word <> upper(words.word)
              and substr(words.word, 2) <> lower(substr(words.word, 2))
              then words.word
            else initcap(words.word)
          end,
          ' '
          order by words.ordinal
        )
        from unnest(
          string_to_array(
            nullif(
              btrim(
                regexp_replace(
                  p_name,
                  '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+',
                  ' ',
                  'g'
                )
              ),
              ''
            ),
            ' '
          )
        ) with ordinality as words(word, ordinal)
      ),
      ''
    )
  end;
$$;

-- SECURITY DEFINER: the admin inserts customers as `authenticated`, which may not execute
-- private helpers.
create or replace function private.normalize_full_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.full_name := private.normalize_person_name(new.full_name);
  return new;
end;
$$;

revoke all on function
  private.normalize_person_name(text),
  private.normalize_full_name()
from public, anon, authenticated;

drop trigger if exists customers_normalize_full_name on public.customers;
create trigger customers_normalize_full_name
before insert or update of full_name on public.customers
for each row execute function private.normalize_full_name();

drop trigger if exists profiles_normalize_full_name on public.profiles;
create trigger profiles_normalize_full_name
before insert or update of full_name on public.profiles
for each row execute function private.normalize_full_name();

-- One-time normalization of the names that already exist. The reason is local to this block.
do $$
begin
  perform set_config('app.audit_reason', 'Name capitalization normalized', true);

  update public.customers
  set full_name = private.normalize_person_name(full_name)
  where full_name is distinct from private.normalize_person_name(full_name);

  update public.profiles
  set full_name = private.normalize_person_name(full_name)
  where full_name is distinct from private.normalize_person_name(full_name);

  perform set_config('app.audit_reason', '', true);
end;
$$;
