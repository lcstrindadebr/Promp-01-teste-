// Tipografia única: a Inter é carregada pelo próprio painel (não depende da fonte instalada no computador),
// uma família e quatro pesos em todo o CSS, e os tamanhos vêm da escala dos tokens.
const fs=require('fs'),assert=require('assert');
const tokens=fs.readFileSync('dist/tokens.css','utf8'),app=fs.readFileSync('dist/app.css','utf8'),html=fs.readFileSync('dist/index.html','utf8');
const font=fs.readFileSync('dist/fonts/inter-latin-var.woff2');
assert.equal(font.subarray(0,4).toString(),'wOF2','Arquivo da fonte Inter em WOFF2');
assert.ok(fs.existsSync('dist/fonts/Inter-LICENSE.txt'),'Licença da fonte junto do arquivo');
assert.match(tokens,/@font-face\{font-family:"Inter";[^}]*url\("fonts\/inter-latin-var\.woff2"\)/,'tokens.css declara a Inter local');
assert.match(tokens,/--font-sans:"Inter",/);assert.match(tokens,/--font-mono:/);
assert.match(html,/<link rel="preload" href="fonts\/inter-latin-var\.woff2" as="font" type="font\/woff2" crossorigin>/);
assert.ok(html.indexOf('tokens.css')<html.indexOf('app.css'),'Tokens antes dos estilos');
for(const m of app.matchAll(/font-family:\s*([^;}]+)/g))assert.match(m[1].trim(),/^(var\(--font-(sans|mono)\)|inherit)$/,'Família fora dos tokens: '+m[1]);
for(const m of app.matchAll(/font-weight:\s*([^;}]+)/g))assert.match(m[1].trim(),/^(400|500|600|700|var\(--weight-\w+\)|inherit|normal|bold)$/,'Peso fora do padrão: '+m[1]);
assert.doesNotMatch(app,/font-size:\s*[0-9.]+px/,'Tamanho de texto fora da escala');
assert.doesNotMatch(app,/#[0-9a-fA-F]{6}\b/,'Cor solta no CSS (use os tokens)');
for(const file of fs.readdirSync('dist').filter(f=>f.endsWith('.js')))
 assert.doesNotMatch(fs.readFileSync('dist/'+file,'utf8'),/font-weight:\s*(550|650|750)\b/,'Peso fora do padrão em '+file);
console.log('typography ok');
