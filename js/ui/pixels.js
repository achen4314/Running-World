// Pixel athletes share a silhouette and different headgear, hair, kit and shoes.
const kits = [
  ['#ff7437', '#fece73', '#372442', '#ffd7ab'],
  ['#4b79ff', '#71e1ff', '#20254c', '#ffe0ba'],
  ['#bd64ed', '#ffbbf4', '#623353', '#f9bd92'],
  ['#00ae92', '#91ffd4', '#2d2446', '#ac6243'],
  ['#e94272', '#ffac87', '#643650', '#ffdcaf'],
  ['#4f5be5', '#b4acff', '#211d3d', '#f0a772'],
];
const heads = [
  [
    '....kk..........kk',
    '....kakk......kkak',
    '....kabakkkkkkabak',
    '....kbaaaaaaaaaabk',
    '....kaaaawwwwaaaak',
  ],
  ['.......kkkkkkk', '.....kkbbbbbbakk', '....kaaaawawaaaak', '...kaaaabbbbaaaaak', '...kkkkkkkkkkkkkkkkkk'],
  ['....kk........kk', '...kbbk......kbbk', '...kbwkkkkkkkkwbk', '...kaaaaaaaaaaaak', '...kaaaawwwwaaaak'],
  [
    '...kkkk......kkkk',
    '..khhhhkkkkkkhhhhk',
    '..khhhaaaaaaaahhhk',
    '...kkaaaaaaaaakkk',
    '....kaaaawwwwaaaak',
  ],
  ['......kkkkkkkkk', '.....khhhhhhshhk', '....khhhhhshhhhhk', '...kaaaaaaaaaaaaak', '...kbbbaaaaawwwaak'],
  ['......kkkkkkkkkk', '....kkhhhhhhshhhk', '...khhhhhshhhhhhhk', '...kbbbaaaaaabbbbk', '...kaaaawwwwaaaaak'],
];
kits.push(
  ['#ffb936', '#fff5ae', '#603752', '#ffdfb2'],
  ['#e8e8ff', '#6e7eea', '#333053', '#ca8057'],
  ['#09bbc9', '#eaffff', '#253466', '#ffdaaa'],
  ['#fd7089', '#ffd7ed', '#553252', '#ffcd8e'],
  ['#9162dc', '#48ebe1', '#45205b', '#a75c3a'],
  ['#92de36', '#efff9e', '#2c382e', '#fab986'],
);
heads.push(
  [
    '..kkkk..........kkkk',
    '..kbbkkkkkkkkkkkkbbk',
    '..kaaaaaaaaaaaaaaaak',
    '...kaawkaaaaaakwaak',
    '...kaakkkkkkkkkkaak',
  ],
  [
    '.....kkkk....kkkk',
    '....kwwwwkkkkwwwwk',
    '...kwwkkwwwwwwkkwwk',
    '...kwkkkkwwwwkkkkwk',
    '...kwwwwwwkkwwwwwwk',
  ],
  ['.........kk', '......kkkbbkkk', '....kkbbbbbbbbkk', '...kbaaawwwwaaabk', '...kkkkkkkkkkkkkkk'],
  ['....kk........kk', '...kbbk......kbbk', '...kabakkkkkkabak', '....kawwwwwwwwak', '...kbaaaakbaaaabk'],
  ['...k.....kk.....k', '...kk...kbbk...kk', '...kakkkbaabkkkak', '...kabbbbbbbbbbak', '...kkkkkkkkkkkkkk'],
  [
    '......kkkk..kkkk',
    '.....kbbabkkbabbk',
    '....kkbbbbbbbbbbkk',
    '...kaaaaabbbbaaaaak',
    '...kaaaawkbbkwaaaak',
  ],
);
const body = [
  '...kaahhhhhhhhhhaak',
  '...khhshhhhhhshhhhk',
  '...khhhffhhffffhhhk',
  '...khfffffhhfffffhk',
  '..kfkhffkkffffkkfhkfk',
  '..kffhffkwffffkwfhffk',
  '...kkhffkkffffkkfhkk',
  '....kffppffffffppfk',
  '.....kfffffkkffffk',
  '......kkfffffffkk',
  '....kkabkkkkkkkabkk',
  '...kaaaawaaaawaaaak',
  '..kabbkaawwwwakabbak',
  '..kffkkawawaaakkkffk',
  '...kk.kaawawwak..kk',
  '......kbbbbbbbk',
  '.....khhhkkkhhhk',
  '.....kffk...kffk',
  '....kwwwk...kwwwk',
  '...kaabbk...kbbaak',
  '...kkkkkk...kkkkkk',
];
export function pixel(id = 0) {
  const i = Math.abs(Math.trunc(+id) || 0) % kits.length,
    [a, b, h, f] = kits[i];
  const palette = { k: '#1a1b35', a, b, h, f, w: '#fffaf5', s: '#965949', p: '#f48676' };
  const paths = {};
  const frame = body.slice();
  if (i >= 6) {
    frame[11] = '...kaabbbaaabbbaaak';
    frame[12] = '..kaabwwbwwwbwwbaak';
    if (i % 2 === 0) {
      frame[9] = '.kffk.kkfffffffkk';
      frame[10] = '.kffkkabkkkkkkkabkk';
      frame[11] = '..kkaabbaaabbaabaaak';
    } else {
      frame[16] = '....khhkk....khhk';
      frame[17] = '...kffk......kffk';
      frame[18] = '..kwwwk......kwwwk';
      frame[19] = '..kbbak......kabbk';
      frame[20] = '..kkkkk......kkkkk';
    }
  }
  [...heads[i], ...frame].forEach((row, y) =>
    [...row].forEach((key, x) => {
      if (palette[key]) paths[key] = (paths[key] || '') + 'M' + (x + 2) + ' ' + (y + 1) + 'h1v1h-1Z';
    }),
  );
  return (
    '<svg viewBox="0 0 26 29" class="pixel-art" aria-hidden="true" shape-rendering="crispEdges">' +
    Object.entries(paths)
      .map(([k, d]) => '<path fill="' + palette[k] + '" d="' + d + '"/>')
      .join('') +
    '</svg>'
  );
}
export function partner() {
  return Number(localStorage.getItem('achen.partner')) || 0;
}

// Pixel props identify each destination even at low zoom.
const crew = {
  run: [0, ''], test: [1, 'clock'], strength: [10, 'bell'], report: [6, 'board'],
  me: [4, 'medal'], train: [11, 'ball'], learn: [8, 'book'], coach: [7, 'headset'], profile: [9, 'star'],
};
const props = {
  clock: '<path d="M18 16h4v3h-4zM16 19h8v7h-8z"/><path fill="#fff" d="M17 20h6v5h-6z"/><path d="M20 20v3h2v-1h-1v-2z"/>',
  bell: '<path d="M1 18h24v2H1zM2 15h4v8H2zM20 15h4v8h-4z"/><path fill="#8285cd" d="M3 16h2v5H3zM21 16h2v5h-2z"/>',
  board: '<path d="M14 16h10v11H14z"/><path fill="#fff" d="M15 17h8v9h-8z"/><path fill="#fb7243" d="M16 22h1v3h-1zM18 21h2v4h-2zM21 19h1v6h-1z"/>',
  medal: '<path fill="#fff" d="M9 16h2v2h4v-2h2v3h-2v2h-4v-2H9z"/><path d="M10 20h6v5h-6z"/><path fill="#ffda45" d="M11 20h4v4h-4z"/>',
  ball: '<path d="M16 17h6v1h2v6h-2v1h-6v-1h-1v-6h1z"/><path fill="#ff9538" d="M17 18h2v2h-3v-1h1zM20 18h2v1h1v1h-3zM16 21h3v3h-2v-1h-1zM20 21h3v2h-1v1h-2z"/>',
  book: '<path d="M5 17h6v1h4v-1h6v7h-6v1h-4v-1H5z"/><path fill="#fff" d="M6 18h5v1h1v4h-2v-1H6zM14 19h1v-1h5v4h-1v1h-3z"/>',
  headset: '<path d="M2 8h3v6H2zM21 8h3v7h-2v2h-6v-2h5z"/><path fill="#57e4f9" d="M2 9h2v4H2zM22 9h2v4h-2z"/>',
  star: '<path fill="#ffcc3d" d="M21 1h2v3h3v2h-2v3h-2V7h-2v2h-2V6h-2V4h4V2h1z"/>',
};
export function character(id, selected = partner()) {
  if (!Object.hasOwn(crew,id)) return '';
  const [kit, prop] = crew[id];
  const art = pixel(id === 'run' ? selected : kit === selected ? 0 : kit);
  return prop ? art.replace('</svg>', '<g fill="#202142">' + props[prop] + '</g></svg>') : art;
}
