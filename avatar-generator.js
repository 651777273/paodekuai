// 国风虚拟人物头像生成器：按性别组合背景、服饰、发型、表情与配饰，生成 256x256 高清 PNG/WebP 头像

const BACKGROUNDS = [
  { name: '青玉松月', c1: '#103c36', c2: '#071d1a', accent: '#e5be67', halo: 'rgba(240,210,133,0.22)' },
  { name: '鎏金祥云', c1: '#3b2b14', c2: '#1b1208', accent: '#f5d687', halo: 'rgba(245,214,135,0.24)' },
  { name: '朱砂宫墙', c1: '#5a1e20', c2: '#250b0d', accent: '#f2c879', halo: 'rgba(242,200,121,0.22)' },
  { name: '霁蓝烟雨', c1: '#18334e', c2: '#0b1826', accent: '#d8be7c', halo: 'rgba(170,210,245,0.20)' },
  { name: '紫气东来', c1: '#332046', c2: '#150d20', accent: '#ebd08a', halo: 'rgba(220,185,255,0.18)' },
  { name: '墨竹清风', c1: '#174032', c2: '#0a2018', accent: '#c9e6b8', halo: 'rgba(162,226,184,0.20)' },
];

const SKINS = [
  { base: '#f7d8be', shade: '#e2b594', blush: 'rgba(224,116,106,0.34)' },
  { base: '#f2cba9', shade: '#d6a47d', blush: 'rgba(218,108,98,0.30)' },
  { base: '#fae0cb', shade: '#e7bda0', blush: 'rgba(232,126,126,0.36)' },
];

const ROBES_MALE = [
  { name: '墨翠锦袍', primary: '#13463d', trim: '#dfba67', inner: '#f4ead2' },
  { name: '藏青长衫', primary: '#1c3554', trim: '#d7b46a', inner: '#f3ede0' },
  { name: '玄金唐装', primary: '#272322', trim: '#e6bf64', inner: '#b33831' },
  { name: '绛红礼袍', primary: '#6f2224', trim: '#f0cf80', inner: '#fbf3e0' },
];

const ROBES_FEMALE = [
  { name: '朱红旗袍', primary: '#8c262b', trim: '#f4d382', inner: '#fff3db' },
  { name: '玉青罗裙', primary: '#1d5b51', trim: '#e7c572', inner: '#fdf6e4' },
  { name: '嫣紫锦衣', primary: '#572f5f', trim: '#f0cf84', inner: '#fceef7' },
  { name: '鹅黄织锦', primary: '#966c27', trim: '#fae4a2', inner: '#fff9eb' },
];

const HAIR_COLORS = [
  { main: '#1e1b22', hi: '#3f3848' },
  { main: '#281d18', hi: '#523b31' },
  { main: '#17202a', hi: '#33465c' },
  { main: '#33221d', hi: '#64463c' },
];

const TITLES_MALE = ['玉面牌圣', '青衣雅客', '锦衣掌柜', '潇洒雀神', '折扇公子', '凌云侠客'];
const TITLES_FEMALE = ['锦绣掌柜', '兰心牌仙', '红妆雅客', '珠玉佳人', '清风仙子', '琉璃女侠'];

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function buildBackgroundMotif(bg) {
  return `
    <defs>
      <radialGradient id="bgGrad" cx="50%" cy="35%" r="72%">
        <stop offset="0%" stop-color="${bg.c1}" />
        <stop offset="100%" stop-color="${bg.c2}" />
      </radialGradient>
      <radialGradient id="haloGrad" cx="50%" cy="46%" r="42%">
        <stop offset="0%" stop-color="${bg.halo}" />
        <stop offset="100%" stop-color="rgba(0,0,0,0)" />
      </radialGradient>
    </defs>
    <rect width="256" height="256" fill="url(#bgGrad)" />
    <circle cx="128" cy="112" r="98" fill="url(#haloGrad)" />
    <circle cx="128" cy="116" r="82" fill="none" stroke="${bg.accent}" stroke-opacity="0.22" stroke-width="1.5" stroke-dasharray="4 5" />
    <path d="M18 192 Q54 176 92 188 T170 184 T240 194" fill="none" stroke="${bg.accent}" stroke-opacity="0.18" stroke-width="2" stroke-linecap="round" />
    <circle cx="44" cy="48" r="3" fill="${bg.accent}" opacity="0.45" />
    <circle cx="212" cy="64" r="2.2" fill="${bg.accent}" opacity="0.4" />
    <circle cx="196" cy="42" r="1.6" fill="${bg.accent}" opacity="0.35" />
  `;
}

function buildMaleHair(hair, style) {
  if (style === 0) {
    // 古风束发玉冠
    return `
      <path d="M74 114 C72 64 98 46 128 46 C158 46 184 64 182 114 C178 90 166 74 128 74 C90 74 78 90 74 114 Z" fill="${hair.main}" />
      <ellipse cx="128" cy="43" rx="20" ry="13" fill="${hair.main}" />
      <rect x="112" y="42" width="32" height="8" rx="4" fill="#dfba67" />
      <line x1="94" y1="45" x2="162" y2="45" stroke="#f6dfa0" stroke-width="2.5" stroke-linecap="round" />
      <circle cx="128" cy="46" r="3.5" fill="#1e7a68" stroke="#f6dfa0" stroke-width="1" />
    `;
  }
  if (style === 1) {
    // 利落潇洒短发
    return `
      <path d="M73 116 C68 68 94 44 130 44 C164 44 186 68 183 116 C176 92 162 76 142 74 C132 82 118 82 104 75 C87 79 79 94 73 116 Z" fill="${hair.main}" />
      <path d="M98 54 C116 48 140 48 158 56" fill="none" stroke="${hair.hi}" stroke-width="4" stroke-linecap="round" opacity="0.65" />
    `;
  }
  // 儒雅偏分
  return `
    <path d="M72 115 C70 64 96 43 128 43 C162 43 187 65 184 115 C177 88 164 76 146 72 C131 86 105 88 86 78 C78 88 75 101 72 115 Z" fill="${hair.main}" />
    <path d="M104 52 C122 47 146 50 164 62" fill="none" stroke="${hair.hi}" stroke-width="3.5" stroke-linecap="round" opacity="0.6" />
  `;
}

function buildFemaleHairBack(hair, style) {
  if (style === 0) {
    // 古典云髻 + 垂肩发
    return `
      <path d="M62 106 C56 154 64 202 74 226 L182 226 C192 202 200 154 194 106 C190 60 162 42 128 42 C94 42 66 60 62 106 Z" fill="${hair.main}" />
      <circle cx="128" cy="40" r="22" fill="${hair.main}" />
      <circle cx="88" cy="60" r="16" fill="${hair.main}" />
      <circle cx="168" cy="60" r="16" fill="${hair.main}" />
    `;
  }
  if (style === 1) {
    // 优雅波浪长发
    return `
      <path d="M58 112 C52 152 60 198 68 232 L188 232 C196 198 204 152 198 112 C194 58 166 40 128 40 C90 40 62 58 58 112 Z" fill="${hair.main}" />
    `;
  }
  // 俏丽双髻盘发
  return `
    <circle cx="76" cy="70" r="21" fill="${hair.main}" />
    <circle cx="180" cy="70" r="21" fill="${hair.main}" />
    <path d="M68 112 C66 64 92 44 128 44 C164 44 190 64 188 112 C188 148 182 178 176 206 L80 206 C74 178 68 148 68 112 Z" fill="${hair.main}" />
  `;
}

function buildFemaleHairFront(hair, style, accent) {
  const ornament =
    style === 0
      ? `
        <line x1="92" y1="38" x2="166" y2="30" stroke="${accent}" stroke-width="2.6" stroke-linecap="round" />
        <circle cx="166" cy="30" r="5" fill="#d94f5c" stroke="${accent}" stroke-width="1.4" />
        <circle cx="168" cy="42" r="2.6" fill="${accent}" />
        <circle cx="169" cy="51" r="2.2" fill="#f7e8c0" />
      `
      : style === 1
        ? `
          <path d="M150 58 C158 50 168 54 166 64 C162 66 154 64 150 58 Z" fill="#2c9c82" stroke="${accent}" stroke-width="1.2" />
          <circle cx="159" cy="59" r="2.2" fill="${accent}" />
        `
        : `
          <circle cx="76" cy="70" r="6" fill="#d64550" stroke="${accent}" stroke-width="1.5" />
          <circle cx="180" cy="70" r="6" fill="#d64550" stroke="${accent}" stroke-width="1.5" />
        `;

  return `
    <path d="M76 112 C78 76 100 66 128 66 C156 66 178 76 180 112 C170 86 152 80 128 84 C104 80 86 86 76 112 Z" fill="${hair.main}" />
    <path d="M98 54 C116 46 142 46 158 54" fill="none" stroke="${hair.hi}" stroke-width="3" stroke-linecap="round" opacity="0.55" />
    ${ornament}
  `;
}

function buildAccessory(isFemale, accStyle, accent) {
  if (accStyle === 0) return '';
  if (accStyle === 1) {
    // 金丝眼镜
    return `
      <g stroke="${accent}" stroke-width="2" fill="rgba(255,255,255,0.08)">
        <circle cx="106" cy="116" r="14" />
        <circle cx="150" cy="116" r="14" />
        <line x1="120" y1="116" x2="136" y2="116" />
        <line x1="78" y1="113" x2="92" y2="115" />
        <line x1="164" y1="115" x2="178" y2="113" />
      </g>
    `;
  }
  if (!isFemale && accStyle === 2) {
    // 潇洒墨镜
    return `
      <g>
        <rect x="88" y="105" width="34" height="20" rx="8" fill="#171c22" stroke="${accent}" stroke-width="1.8" />
        <rect x="134" y="105" width="34" height="20" rx="8" fill="#171c22" stroke="${accent}" stroke-width="1.8" />
        <line x1="122" y1="113" x2="134" y2="113" stroke="${accent}" stroke-width="2" />
        <line x1="94" y1="111" x2="105" y2="111" stroke="rgba(255,255,255,0.45)" stroke-width="2" stroke-linecap="round" />
        <line x1="140" y1="111" x2="151" y2="111" stroke="rgba(255,255,255,0.45)" stroke-width="2" stroke-linecap="round" />
      </g>
    `;
  }
  if (isFemale) {
    // 珍珠耳坠
    return `
      <g>
        <circle cx="76" cy="138" r="4.5" fill="#fff7e6" stroke="${accent}" stroke-width="1.2" />
        <circle cx="180" cy="138" r="4.5" fill="#fff7e6" stroke="${accent}" stroke-width="1.2" />
      </g>
    `;
  }
  return '';
}

export function buildVirtualCharacterSvg(gender = '男') {
  const isFemale = gender === '女';
  const bg = pick(BACKGROUNDS);
  const skin = pick(SKINS);
  const robe = pick(isFemale ? ROBES_FEMALE : ROBES_MALE);
  const hair = pick(HAIR_COLORS);
  const hairStyle = Math.floor(Math.random() * 3);
  const exprStyle = Math.floor(Math.random() * 3);
  const accStyle = Math.floor(Math.random() * 3);
  const title = pick(isFemale ? TITLES_FEMALE : TITLES_MALE);

  const brows = isFemale
    ? `<path d="M93 102 Q106 96 118 101" fill="none" stroke="${hair.main}" stroke-width="2.4" stroke-linecap="round" />
       <path d="M138 101 Q150 96 163 102" fill="none" stroke="${hair.main}" stroke-width="2.4" stroke-linecap="round" />`
    : `<path d="M91 101 Q106 95 119 101" fill="none" stroke="${hair.main}" stroke-width="3.6" stroke-linecap="round" />
       <path d="M137 101 Q150 95 165 101" fill="none" stroke="${hair.main}" stroke-width="3.6" stroke-linecap="round" />`;

  const eyes =
    exprStyle === 2
      ? `<path d="M97 117 Q106 110 115 117" fill="none" stroke="#1f1a1c" stroke-width="3" stroke-linecap="round" />
         <path d="M141 117 Q150 110 159 117" fill="none" stroke="#1f1a1c" stroke-width="3" stroke-linecap="round" />`
      : `<ellipse cx="106" cy="116" rx="6.2" ry="${isFemale ? 6.8 : 5.8}" fill="#1b181c" />
         <ellipse cx="150" cy="116" rx="6.2" ry="${isFemale ? 6.8 : 5.8}" fill="#1b181c" />
         <circle cx="104" cy="113.5" r="2.1" fill="#ffffff" />
         <circle cx="148" cy="113.5" r="2.1" fill="#ffffff" />
         ${isFemale ? '<path d="M98 112 L94 109 M158 112 L162 109" stroke="#1b181c" stroke-width="1.6" stroke-linecap="round" />' : ''}`;

  const mouth =
    exprStyle === 0
      ? `<path d="M116 144 Q128 153 140 144" fill="none" stroke="${isFemale ? '#c84b56' : '#9c5c4a'}" stroke-width="${isFemale ? 3.2 : 2.8}" stroke-linecap="round" />`
      : exprStyle === 1
        ? `<path d="M118 145 Q128 150 139 142" fill="none" stroke="${isFemale ? '#c84b56' : '#9c5c4a'}" stroke-width="2.8" stroke-linecap="round" />`
        : `<path d="M115 143 Q128 156 141 143" fill="${isFemale ? '#d85b66' : '#b86a58'}" stroke="${isFemale ? '#a83642' : '#854636'}" stroke-width="1.5" />`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
    ${buildBackgroundMotif(bg)}
    ${isFemale ? buildFemaleHairBack(hair, hairStyle) : ''}

    <!-- 颈部与衣领 -->
    <rect x="112" y="156" width="32" height="30" rx="12" fill="${skin.shade}" />
    <path d="M40 256 C46 202 82 182 128 182 C174 182 210 202 216 256 Z" fill="${robe.primary}" />
    <path d="M96 184 L128 228 L160 184" fill="${robe.inner}" />
    <path d="M96 184 L128 228 L160 184" fill="none" stroke="${robe.trim}" stroke-width="4.5" stroke-linejoin="round" />
    <path d="M128 228 L128 256" stroke="${robe.trim}" stroke-width="3" />
    <circle cx="128" cy="236" r="3" fill="${robe.trim}" />
    <circle cx="128" cy="247" r="3" fill="${robe.trim}" />

    <!-- 耳朵 -->
    <ellipse cx="78" cy="122" rx="8" ry="12" fill="${skin.shade}" />
    <ellipse cx="178" cy="122" rx="8" ry="12" fill="${skin.shade}" />

    <!-- 脸部轮廓 -->
    <path d="M80 108 C80 72 100 58 128 58 C156 58 176 72 176 108 C176 146 156 168 128 168 C100 168 80 146 80 108 Z" fill="${skin.base}" />
    <ellipse cx="96" cy="132" rx="11" ry="6" fill="${skin.blush}" />
    <ellipse cx="160" cy="132" rx="11" ry="6" fill="${skin.blush}" />

    <!-- 五官 -->
    ${brows}
    ${eyes}
    <path d="M128 119 L125 131 Q128 134 131 131" fill="none" stroke="${skin.shade}" stroke-width="2.2" stroke-linecap="round" />
    ${mouth}

    <!-- 发型与配饰 -->
    ${isFemale ? buildFemaleHairFront(hair, hairStyle, bg.accent) : buildMaleHair(hair, hairStyle)}
    ${buildAccessory(isFemale, accStyle, bg.accent)}

    <!-- 边框点缀 -->
    <circle cx="128" cy="128" r="124" fill="none" stroke="${bg.accent}" stroke-width="3" stroke-opacity="0.55" />
  </svg>`;

  return {
    svg,
    title,
    styleName: `${bg.name} · ${robe.name}`,
  };
}

export function generateVirtualCharacterAvatar(gender = '男') {
  const { svg, title, styleName } = buildVirtualCharacterSvg(gender);
  return new Promise((resolve, reject) => {
    const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 256, 256);
        URL.revokeObjectURL(url);
        const webp = canvas.toDataURL('image/webp', 0.92);
        const dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
        resolve({ dataUrl, title, styleName });
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('虚拟人物头像渲染失败'));
    };
    img.src = url;
  });
}
