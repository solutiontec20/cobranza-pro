export type BrandShape =
  | {
      kind: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      radius: number;
      color: string;
    }
  | { kind: 'circle'; x: number; y: number; radius: number; color: string };

export const BRAND_INK = '#0f172a';
const KNOT = '#2563eb';
const LAST_KNOT = '#059669';

/** Origin and side of the drawing inside public/cobranzapro-quipu-isotipo-claro.svg. */
const ORIGIN = 8;
const SIDE = 112;

/** Cord x, cord length and knot center y of the four cords, in SVG units. */
const CORDS = [
  [18, 34, 50],
  [46, 54, 70],
  [74, 74, 90],
  [102, 92, 108],
] as const;

/**
 * The quipu isotype (light variant) as vector shapes, fitted in a square of `size` whose
 * top-left corner is (left, top). PDF and canvas exports draw it without loading the SVG.
 */
export function quipuMark(left: number, top: number, size: number): BrandShape[] {
  const scale = size / SIDE;
  const x = (value: number) => left + (value - ORIGIN) * scale;
  const y = (value: number) => top + (value - ORIGIN) * scale;

  const shapes: BrandShape[] = [
    {
      kind: 'rect',
      x: x(8),
      y: y(8),
      width: 112 * scale,
      height: 14 * scale,
      radius: 7 * scale,
      color: BRAND_INK,
    },
  ];
  CORDS.forEach(([cordX, length, knotY], index) => {
    shapes.push(
      {
        kind: 'rect',
        x: x(cordX),
        y: y(16),
        width: 8 * scale,
        height: length * scale,
        radius: 0,
        color: BRAND_INK,
      },
      {
        kind: 'circle',
        x: x(cordX + 4),
        y: y(knotY),
        radius: 12 * scale,
        color: index === CORDS.length - 1 ? LAST_KNOT : KNOT,
      },
    );
  });
  return shapes;
}
