'use strict';
// 서버 없이 브라우저에서 AI와 연습하는 단일 HTML 파일을 만든다.
// 실행: npm run build:offline  →  dist/offline.html
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// Node 모듈(require/module.exports)을 브라우저 전역으로 감싼다
const wrapModule = (src, globalName, deps) => `(function () {
  const module = { exports: {} };
  const require = (p) => ({ ${Object.entries(deps).map(([k, v]) => `'${k}': window.${v}`).join(', ')} })[p];
${src}
  window.${globalName} = module.exports;
})();`;

const scripts = [
  read('shared/cards.js'),
  read('shared/deck.js'),
  read('shared/art.js'),
  wrapModule(read('server/engine.js'), 'AL_ENGINE', { '../shared/cards': 'AL_CARDS' }),
  wrapModule(read('server/ai.js'), 'AL_AI', { './engine': 'AL_ENGINE', '../shared/cards': 'AL_CARDS' }),
  read('offline/local-server.js'),
  read('public/app.js'),
];
for (const s of scripts) if (s.includes('</script')) throw new Error('스크립트 안에 </script 문자열이 있습니다.');

let html = read('public/index.html');
const swap = (from, to) => {
  if (!html.includes(from)) throw new Error(`index.html에서 찾지 못함: ${from}`);
  html = html.replace(from, () => to);
};
swap('<title>벽람항로 CCG</title>', `<title>벽람항로 CCG 연습판</title>
  <meta name="claude:search" content="벽람항로 함선 카드로 AI와 1:1 대전하는 카드 게임 연습판입니다. 후방, 전선, 적 후방 세 열의 바다 보드에서 연료를 써서 함선을 출격시키고 이동, 공격해 상대 기함을 격침합니다. 덱 편집기와 규칙 설명이 있고, 하스스톤이나 KARDS 같은 대전형 CCG와 비슷합니다.">`);
swap('<link rel="stylesheet" href="style.css">', `<style>\n${read('public/style.css')}\n</style>`);
html = html.replace(/\s*<script src="[^"]*"><\/script>/g, '');
html = html.replace('</body>', () => `${scripts.map((s) => `<script>\n${s}\n</script>`).join('\n')}\n</body>`);

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
const out = path.join(root, 'dist', 'offline.html');
fs.writeFileSync(out, html);
// 일러스트는 html 옆 art/ 폴더로 복사 (아티팩트에는 같은 경로로 함께 올린다)
const artSrc = path.join(root, 'public', 'art');
const artOut = path.join(root, 'dist', 'art');
fs.rmSync(artOut, { recursive: true, force: true });
if (fs.existsSync(artSrc)) fs.cpSync(artSrc, artOut, { recursive: true });
console.log(`생성: ${path.relative(root, out)} (${(html.length / 1024).toFixed(0)} KB)`);
