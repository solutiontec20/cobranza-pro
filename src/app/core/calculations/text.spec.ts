import { matchesSearchWords, normalizeSearchText, toSearchWords } from './text';

describe('normalizeSearchText', () => {
  it('removes accents, lowercases, collapses inner whitespace and trims', () => {
    expect(normalizeSearchText('  José   NÚÑEZ\tGüimac ')).toBe('jose nunez guimac');
  });
});

describe('toSearchWords', () => {
  it('splits the normalized query into words', () => {
    expect(toSearchWords('  Juan   PÉREZ ')).toEqual(['juan', 'perez']);
  });

  it('returns no words for an empty or blank query', () => {
    expect(toSearchWords('')).toEqual([]);
    expect(toSearchWords(' \t ')).toEqual([]);
  });
});

describe('matchesSearchWords', () => {
  function matches(fields: string[], query: string): boolean {
    return matchesSearchWords(fields, toSearchWords(query));
  }

  it.each([
    ['jose', 'José'],
    ['nunez', 'Núñez'],
    ['guimac', 'Güimac'],
    ['angel', 'ÁNGEL'],
  ])('ignores case and accents: "%s" finds "%s"', (query, value) => {
    expect(matches([value], query)).toBe(true);
  });

  it('ignores extra spaces in the query and in the data', () => {
    expect(matches(['Juan Pérez'], '  juan    perez  ')).toBe(true);
    expect(matches(['Juan   Pérez'], 'juan perez')).toBe(true);
  });

  it('requires every word of the query, in any order, inside one field', () => {
    expect(matches(['Pérez Quispe, Juan'], 'juan perez')).toBe(true);
    expect(matches(['Pérez Quispe, Juan'], 'juan rojas')).toBe(false);
  });

  it('does not match words split across different fields', () => {
    expect(matches(['María López', 'José Pérez'], 'maria jose')).toBe(false);
  });

  it('lets a single word match any field', () => {
    expect(matches(['Ana Torres', '45678901'], '5678')).toBe(true);
  });

  it('treats % and _ as literal characters', () => {
    expect(matches(['Descuento 50%'], '50%')).toBe(true);
    expect(matches(['Descuento 500'], '50%')).toBe(false);
    expect(matches(['cuota_1'], 'cuota_1')).toBe(true);
    expect(matches(['cuotax1'], 'cuota_1')).toBe(false);
  });

  it('matches everything for an empty or blank query', () => {
    expect(matches(['José'], '')).toBe(true);
    expect(matches(['José'], '   ')).toBe(true);
  });
});
