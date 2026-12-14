// A half sprite including the centre column. The two athletes share their limbs.
const silhouette = [
  '        ####',
  '       #hhhh',
  '       #h###',
  '       #yyyy',
  '       #yhyy',
  '       #y#yy',
  '        #yy#',
  '         ###',
  '         #nn',
  '       ##nnn',
  '     ##ss###',
  '    #sss#ppp',
  '    #ss#pppp',
  '    #aa#pppp',
  '   #aaa#pppp',
  '   #aa##ppp#',
  '   #aa##www#',
  '  #aa# #www#',
  '  #ff# #www#',
  '  #ff# #www#',
  ' #ff#  #www#',
  ' #ff#  #####',
  ' #ff# #ttttt',
  ' #ff# #ttttt',
  ' #yy# #llll#',
  ' #y#  #llll#',
  '  #   #llll#',
  '      #llll#',
  '      #llll#',
  '      #lll# ',
  '      #lll# ',
  '      #lll# ',
  '      ##### ',
  '      #ccc# ',
  '      #ccc# ',
  '      #ccc# ',
  '      #ccc# ',
  '       #cc# ',
  '       #cc# ',
  '       #cc# ',
  '      ##### ',
  '     #tttt# ',
  '     ###### ',
];
const regions = {
  n: 'neck',
  s: 'shoulders',
  p: 'chest',
  w: 'waist',
  a: 'upper-arms',
  f: 'lower-arms',
  l: 'upper-legs',
  c: 'lower-legs',
};
const colors = {
  '#': '#232940',
  h: '#43304c',
  y: '#ffcb89',
  t: '#344767',
  n: '#a7bcda',
  s: '#78a2d4',
  p: '#a8cbf5',
  w: '#7eaad9',
  a: '#9bc3ee',
  f: '#6999cf',
  l: '#91bcea',
  c: '#678bc2',
};
module.exports = function figure(back, parts) {
  const layers = {};
  const zones = [];
  const key = (c) => (back && (c === 'p' || c === 'w') ? 'back' : regions[c]);
  const unit = (v) => v * 9 + 'rpx';
  silhouette.forEach((row, y) => {
    const half = back && y >= 2 && y <= 6 ? row.replace(/[y#]+$/, (match) => 'h'.repeat(match.length)) : row;
    const line = half + half.slice(0, -1).split('').reverse().join('');
    for (let x = 0; x < line.length; x++) {
      const c = line[x];
      if (c === ' ') continue;
      if (!layers[c]) layers[c] = { id: c, part: key(c) || '', color: colors[c], blocks: [] };
      layers[c].blocks.push(unit(x) + ' ' + unit(y) + ' 0 1rpx');
    }
  });
  function hit(c, x, y, w, h) {
    const part = key(c);
    zones.push({
      id: zones.length,
      part,
      label: parts[part],
      style: 'left:' + unit(x) + ';top:' + unit(y) + ';width:' + unit(w) + ';height:' + unit(h),
    });
  }
  hit('n', 7, 0, 9, 10);
  hit('p', 7, 10, 9, back ? 12 : 6);
  if (!back) hit('w', 7, 16, 9, 6);
  for (const x of [0, 16]) {
    hit('s', x, 9, 7, 4);
    hit('a', x, 13, 7, 5);
    hit('f', x === 0 ? 0 : 17, 18, 6, 9);
  }
  hit('l', 6, 22, 11, 11);
  hit('c', 5, 33, 13, 10);
  return {
    label: back ? '背面' : '正面',
    zones,
    layers: Object.values(layers).map(({ blocks, ...rest }) => ({ ...rest, shadow: blocks.join(',') })),
  };
};
