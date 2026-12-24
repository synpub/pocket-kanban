const PATHS = {
  /** A jeans pocket, with its seam. */
  logo: 'M4 3h16a1 1 0 0 1 1 1v11.2a2 2 0 0 1-.9 1.7l-7 4.6a2 2 0 0 1-2.2 0l-7-4.6A2 2 0 0 1 3 15.200V4a1 1 0 0 1 1-1ZM5 7.500v2h14v-2Z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  more: 'M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM19 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  chevron: 'm6 9.400 1.400-1.400 4.600 4.600L16.600 8 18 9.400l-6 6z',
  check: 'm9.500 17.600-5.100-5.100L5.800 11l3.700 3.700L18.200 6l1.400 1.500z',
  archive: 'M4 4h16v4H4ZM5 9h14v11H5ZM9 12v2h6v-2Z',
  edit: 'M4 20v-4L15.500 4.500l4 4L8 20Z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM11 7h2v4.600l3.200 3.200-1.400 1.400L11 12.400Z',
  comment: 'M4 4h16v13h-9l-5 4v-4H4Z',
  file: 'M6 3h8l5 5v13H6ZM13 4.500V9h4.500Z',
} as const;

export type IconName = keyof typeof PATHS;
const SVG = 'http://www.w3.org/2000/svg';

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', PATHS[name]);
  path.setAttribute('fill-rule', 'evenodd');
  svg.append(path);
  return svg;
}
