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
