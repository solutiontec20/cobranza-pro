begin;

create extension if not exists pgtap with schema extensions;

select plan(18);

-- Normalization: accents, case and whitespace (the same steps as the browser).
select is(
  private.normalize_search_text('  Núñez   Güimac, ÁNGEL José  '),
  'nunez guimac, angel jose',
  'Accents and case are removed and extra spaces collapse'
);

select is(
  private.normalize_search_text('Ñañez Çelik 100%_x'),
  'nanez celik 100%_x',
  'ñ becomes n, ç becomes c and typed symbols are kept'
);

select is(
  private.normalize_search_text(E'juan\u00a0 perez'),
  'juan perez',
  'A no-break space counts as whitespace and becomes one ASCII space'
);

select is(
  private.normalize_search_text(E'\tJosé\r\nPérez\u3000'),
  'jose perez',
  'Tabs, line breaks and ideographic spaces count as whitespace'
);

select is(
  private.normalize_search_text(null),
  null,
  'A missing value stays missing'
);

-- Query words, each as a literal LIKE pattern.
select is(
  private.search_word_patterns(' Juan   PÉREZ '),
  array['%juan%', '%perez%'],
  'A query yields one pattern per normalized word, in order'
);

select is(
  private.search_word_patterns('100%_x a\b'),
  array['%100\%\_x%', '%a\\b%'],
  'Typed %, _ and \ are escaped so they stay literal'
);

select is(
  array[
    cardinality(private.search_word_patterns(null)),
    cardinality(private.search_word_patterns('')),
    cardinality(private.search_word_patterns(E' \t\u00a0 '))
  ],
  array[0, 0, 0],
  'A null, empty or whitespace-only query has no words'
);

-- Matching: a value matches when it contains every word of the query.
select ok(
  private.matches_search_words('José', private.search_word_patterns('jose'))
  and private.matches_search_words('Núñez', private.search_word_patterns('nunez'))
  and private.matches_search_words('Güimac', private.search_word_patterns('guimac'))
  and private.matches_search_words('ÁNGEL', private.search_word_patterns('angel')),
  'Matching ignores case and accents'
);

select ok(
  private.matches_search_words('Pérez Quispe, Juan', private.search_word_patterns('juan perez')),
  'Words match in any order'
);

select ok(
  private.matches_search_words('Pérez   Quispe', private.search_word_patterns('  perez    quispe ')),
  'Extra spaces in the value and in the query are ignored'
);

select ok(
  not private.matches_search_words('Pérez Quispe, Juan', private.search_word_patterns('juan maria')),
  'Every word of the query must be found'
);

select ok(
  private.matches_search_words('Tasa 100% fija', private.search_word_patterns('100%'))
  and not private.matches_search_words('Pérez Quispe', private.search_word_patterns('%'))
  and not private.matches_search_words('Pérez', private.search_word_patterns('p_rez')),
  'Typed % and _ match only themselves'
);

select ok(
  private.matches_search_words('Juan', private.search_word_patterns(null))
  and private.matches_search_words(null, private.search_word_patterns('   ')),
  'A query without words matches every value'
);

select ok(
  not private.matches_search_words(null, private.search_word_patterns('juan')),
  'A missing value never matches a word'
);

-- The per-row helpers must stay inlinable: SET search_path or a non-inlinable body would add a
-- function call per searched field and row (S4).
create function pg_temp.query_plan(p_query text)
returns text
language plpgsql
as $$
declare
  v_line text;
  v_plan text := '';
begin
  for v_line in execute 'explain (verbose, costs off) ' || p_query loop
    v_plan := v_plan || v_line || E'\n';
  end loop;
  return v_plan;
end;
$$;

select doesnt_match(
  pg_temp.query_plan($$
    select count(*)
    from public.customers c
    where private.matches_search_words(c.full_name, private.search_word_patterns('juan perez'))
  $$),
  'matches_search_words|normalize_search_text',
  'The per-row helpers are inlined into the calling query'
);

-- Only the SECURITY DEFINER RPCs use the helpers.
select ok(
  not has_function_privilege('anon', 'private.normalize_search_text(text)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.search_word_patterns(text)', 'EXECUTE')
  and not has_function_privilege('anon', 'private.matches_search_words(text,text[])', 'EXECUTE'),
  'Anonymous clients cannot execute the search helpers'
);

select ok(
  not has_function_privilege('authenticated', 'private.normalize_search_text(text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'private.search_word_patterns(text)', 'EXECUTE')
  and not has_function_privilege(
    'authenticated', 'private.matches_search_words(text,text[])', 'EXECUTE'
  ),
  'Signed-in clients cannot execute the search helpers directly'
);

select * from finish();
rollback;
