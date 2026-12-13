import { esc } from './gauth';

type Ingredient = { name: string; stock: number; reorder: number; unit: string };

// Twelve shelf bays, each with space for three jars. Larger catalogues share
// bays in name order. Average fill ratios avoid adding kilos to litres.
function pantry(items: Ingredient[]) {
  const bays = Array.from({ length: 12 }, () => [] as Ingredient[]);
  items.forEach((item, index) => bays[index % bays.length].push(item));
  let fullness = 0;
  const jars = bays.map((group, index) => {
    if (!group.length) return '';
    const fill = group.reduce((sum, item) => sum + (item.stock <= 0 ? 0 :
      item.reorder > 0 ? Math.min(1, item.stock / (2 * item.reorder)) : 1), 0) / group.length;
    fullness += fill;
    const row = Math.floor(index / 3);
    const title = group.map(item => esc(`${item.name}: ${item.stock} ${item.unit}`)).join(', ');
    const contents = Array.from({ length: Math.ceil(fill * 3) }, (_, slot) => {
      const x = 130 + (index % 3) * 74 + slot * 23;
      const y = 309 + row * 47 - (x - 110) * .43;
      return `<use href="#jar" x="${x}" y="${y}" fill="${['#e7ac42', '#ae4621', '#84903c'][index % 3]}"/>`;
    }).join('');
    return `<g class="bay"><title>${title}</title>${contents}</g>`;
  }).join('');
  return { jars, level: fullness / Math.max(1, Math.min(items.length, bays.length)) };
}

// Paths are in the source artwork's pixel coordinates. Both plates share
// the same camera, so props and people scale together at every viewport.
export function cafe(items: Ingredient[], receiving: boolean, waiting: boolean) {
  const { jars, level } = pantry(items);
  return `<svg class="room ${receiving ? 'receiving' : ''}" viewBox="0 0 1672 941">
    <defs>
      <image id="props" href="/restaurant.webp" width="1672" height="941"/>
      <linearGradient id="glass">
        <stop stop-color="#371702" stop-opacity=".65"/><stop offset=".28" stop-color="#fffcd6" stop-opacity=".54"/>
        <stop offset=".45" stop-color="#ffe1a0" stop-opacity=".05"/><stop offset="1" stop-color="#411800" stop-opacity=".65"/>
      </linearGradient>
      <g id="jar">
        <ellipse rx="11" ry="4" fill="#421700" opacity=".55"/>
        <rect x="-10" y="-29" width="20" height="29" rx="5" stroke="#6c3210"/>
        <ellipse cy="-29" rx="10" ry="4" fill="#ffc963" stroke="#873e0a" stroke-width="2"/>
        <rect x="-10" y="-30" width="20" height="30" rx="5" fill="url(#glass)"/>
      </g>
      <clipPath id="keeper"><path d="M741 468L757 433L751 425L775 394L801 383L791 360L799 340L815 331L832 335L842 352L840 375L834 385L855 393L879 422L875 435L907 464L899 478L873 475L850 446L849 469L780 467L778 446L762 477L743 480Z"/></clipPath>
      <clipPath id="tempo"><path d="M1310 249L1341 242L1350 201L1392 183L1444 201L1448 237L1482 246L1534 263L1553 290L1567 299L1574 345L1582 363L1579 410L1566 418L1585 450L1570 474L1548 472L1526 457L1517 443L1454 422L1429 396L1406 394L1385 366L1354 352L1334 371L1314 359Z"/></clipPath>
      <clipPath id="porter"><path d="M1246 436L1259 398L1244 362L1250 319L1262 311L1251 300L1251 282L1274 262L1297 264L1304 296L1291 309L1304 322L1325 313L1343 319L1355 365L1313 388L1297 380L1298 408L1310 429L1295 448L1278 446L1277 423L1268 445L1249 445Z"/></clipPath>
      <clipPath id="crates"><path d="M1311 408L1360 379L1395 399L1410 429L1429 457L1410 484L1365 469L1350 470L1311 451Z"/></clipPath>
      <clipPath id="sacks"><path d="M143 426L181 406L225 413L227 461L257 446L285 456L306 511L272 534L231 538L217 559L174 571L142 543Z"/></clipPath>
      <clipPath id="produce"><path d="M304 370L336 349L366 351L405 321L459 310L465 411L479 491L431 513L373 482L315 452Z"/></clipPath>
      <clipPath id="pots"><path d="M354 194L385 184L448 209L465 234L463 307L354 261Z"/></clipPath>
    </defs>
    <image href="/cafe.webp" width="1672" height="941" preserveAspectRatio="none"/>
    ${jars}
    ${level > 0 ? '<use href="#props" clip-path="url(#pots)"/>' : ''}
    ${level >= .35 ? '<use href="#props" clip-path="url(#sacks)"/>' : ''}
    ${level >= .6 ? '<use href="#props" clip-path="url(#produce)"/>' : ''}
    <g class="keeper"><use href="#props" clip-path="url(#keeper)"/></g>
    ${receiving ? '<g class="tempo"><use href="#props" clip-path="url(#tempo)"/></g>' : ''}
    ${waiting || receiving ? '<g class="porter"><use href="#props" clip-path="url(#porter)"/></g><g class="crates"><use href="#props" clip-path="url(#crates)"/></g>' : ''}
  </svg>`;
}
