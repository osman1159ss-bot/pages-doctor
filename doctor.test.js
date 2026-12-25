// npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const D = require('./doctor.js');

const kinds = (files, base) => D.check({ 'index.html': '', ...files }, { base }).problems.map((p) => p.kind + ' ' + p.severity + (p.line ? ' ' + p.line : ''));
const page = (html, files, base) => kinds({ 'index.html': html, '.nojekyll': null, ...files }, base);
const write = (html, files, base) => /[Ww]rite `([^`]*)`/.exec(D.check({ 'index.html': html, '.nojekyll': null, ...files }, { base }).problems[0].fix.en)[1];

test('healthy site: nothing reported', () => {
  assert.deepEqual(page(`<!DOCTYPE html><link rel=stylesheet href="css/a.css?v=2"><link rel="canonical" href="gone.html"><link rel="preconnect" href="//x.y">
    <a href="about">x</a><a href="blog">x</a><a href="blog/#top">x</a><a href="#x">x</a><a href="mailto:a@b.c">x</a><a href="javascript:go()">x</a><a href="https://x.y/z">x</a>
    <img src="my%20photo.png"><img src="my photo.png"><img src="%D8%B5.png"><img src="ص.png"><img srcset="a,b.png 1x, ص.png 2x"><img src="data:image/png;base64,AA"><img src="">`,
  { 'css/a.css': '@import "b.css" screen; a{background:url(../a,b.png)}', 'css/b.css': '', 'about.html': '', 'blog/index.html': '', 'my photo.png': null, 'ص.png': null, 'a,b.png': null }, ''), []);
});
test('comments, scripts, templates and examples are not references', () => {
  assert.deepEqual(page(`<!-- <img src=n.png> --><script>'<img src="n.png">'</script><template><img src=n.png></template><textarea><img src=n.png></textarea><title><img src=n.png></title>
    <pre>&lt;img src="n.png"&gt;</pre><img data-src="n.png" alt="a > b"><img src="{{ x }}"><img src="\${x}"><style>/* url(n.png) */ @namespace url(n); a{content:"url(n.png)";fill:url(#n)} @import "late.css";</style>`, {}, ''), []);
});
test('each kind of fault', () => {
  assert.deepEqual(page('\n<img src="a/n.png">\n<a href="n.html">x</a>', {}, ''), ['folder error 2', 'missing warning 3']);
  assert.deepEqual(page('<link rel=stylesheet href=css/style.css>', { 'CSS/Style.css': '' }, ''), ['case error 1']);
  assert.deepEqual(page('<img src="/a.png">', { 'a.png': null }, 'repo'), ['root error 1']);
  assert.deepEqual(page('<img src="/repo/a.png"><img src="/a.png">', { 'a.png': null, CNAME: null }, 'repo'), ['missing error 1']);
  assert.deepEqual(page('<img src="../a.png">', { 'a.png': null }, 'repo'), ['outside error 1']);
  assert.deepEqual(kinds({ 'index.html': '<script src="_next/a.js"></script>', '_next/a.js': null }, ''), ['dropped error 1']);
  assert.deepEqual(page('<script src="_next/a.js"></script>', { '_next/a.js': null }, ''), []);
  assert.deepEqual(page('<img src="C:\\Users\\me\\a.png"><img src="file:///a.png"><script src="http://localhost:3000/a.js"></script>', {}, ''), ['local error 1', 'local error 1', 'local error 1']);
  assert.deepEqual(page('<script src="http://x.y/a.js"></script><img src="http://x.y/a.png"><a href="http://x.y">x</a>', {}, ''), ['mixed error 1', 'mixed note 1']);
  assert.deepEqual(page('<style>@font-face{src:url(http://x.y/f.woff2)}</style>', {}, ''), ['mixed error 1']);
  assert.deepEqual(page('<img src="a\\b.png"><style>p{background:url("a\\b.png")}</style>', { 'a/b.png': null }, ''), ['backslash error 1', 'backslash note 1']);
  assert.deepEqual(page('<img src="C#.png">', { 'C#.png': null }, ''), ['encoding error 1']);
  assert.deepEqual(page('<img src="أ.png">', { ['أ'.normalize('NFD') + '.png']: null }, ''), ['unicode error 1']);
  assert.deepEqual(page('<script type="module" src="/src/main.jsx"></script>', { 'src/main.jsx': null }, ''), ['build error 1']);
  assert.deepEqual(page('<meta http-equiv="refresh" content="0; url=\'home.html\'">', {}, ''), ['missing error 1']);
  assert.deepEqual(page('<base href="sub/"><img src="a.png">', { 'sub/a.png': null }, ''), []);
});
test('the suggested path is the right one', () => {
  assert.equal(write('<img src="IMG/a.png">', { 'img/A.png': null }, ''), 'img/A.png');
  assert.equal(write('<img src="/img/a.png">', { 'img/a.png': null }, 'repo'), 'img/a.png');
  assert.equal(write('<img src="logo.png">', { 'img/logo.png': null }, ''), 'img/logo.png');
  assert.equal(write('<img src="logo.png">', { 'logo.jpg': null }, ''), 'logo.jpg');
  assert.equal(write('<img src="50% C#.png">', { '50% C#.png': null }, ''), '50%25 C%23.png');
});
test('fonts: a missing fallback is fine while an earlier source loads', () => {
  const css = '@font-face{src:url(a.eot);src:url(a.eot?#iefix) format("embedded-opentype"),url(a.woff2) format("woff2"),url(a.ttf) format("truetype")}';
  assert.deepEqual(page('<style>' + css + '</style>', { 'a.woff2': null }, ''), []);
  assert.deepEqual(page('<style>' + css + '</style>', { 'a.ttf': null }, ''), ['missing warning 1']);
  assert.deepEqual(page('<style>' + css + '</style>', {}, ''), ['missing error 1', 'missing error 1']);
});
test('home page', () => {
  const home = (files) => D.check(files).problems.map((p) => p.kind + ' ' + p.file);
  assert.deepEqual(home({ 'Index.html': '' }), ['index Index.html']);
  assert.deepEqual(home({ 'index.htm': '' }), ['index index.htm']);
  assert.deepEqual(home({ 'site/index.html': '' }), ['index index.html']);
  assert.deepEqual(home({ 'README.md': null }), []);
});
test('project name: guessed, asked for, or cleaned up', () => {
  const r = D.check({ 'index.html': '<img src="/repo/a.png"><img src="/repo/B.png">', 'a.png': null, 'b.png': null });
  assert.equal(r.guessed, 'repo');
  assert.deepEqual(r.problems.map((p) => p.kind), ['case']);
  assert.deepEqual(page('<img src="/a.png">', { 'a.png': null }), ['root-unknown warning 1']);
  assert.deepEqual(page('<img src="/a.png">', { 'a.png': null }, 'https://me.github.io/repo/'), ['root error 1']);
  assert.deepEqual(page('<img src="/a.png">', { 'a.png': null }, 'me.github.io'), []);
});
test('Jekyll sites: raw files only, no errors for what the build makes', () => {
  assert.deepEqual(kinds({ '_config.yml': null, 'index.html': '---\n---\n<link rel=stylesheet href="{{ site.baseurl }}/x.css"><link rel=stylesheet href="assets/main.css">', '_layouts/default.html': '<img src="n.png">' }, ''), ['missing note 3', 'jekyll note']);
  assert.deepEqual(kinds({ 'index.html': '<p>{{ message }}</p><img src=n.png>' }, ''), ['missing error 1']); // Vue, not Jekyll
});

const zip = (names) => {
  const cd = names.map((n) => { const b = Buffer.from(n), h = Buffer.alloc(46); h.writeUInt32LE(0x02014b50); h.writeUInt16LE(b.length, 28); return Buffer.concat([h, b]); }), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt32LE(0, 16);
  return Buffer.concat([...cd, end]);
};
test('archive: headline once, only when it explains the gap', () => {
  assert.equal(D.zipNames(Buffer.from('not a zip')), null);
  const names = D.zipNames(zip(['site/index.html', 'site/css/a.css', 'site/ص.png']));
  assert.deepEqual(names, ['site/index.html', 'site/css/a.css', 'site/ص.png']);
  const html = '<link rel=stylesheet href=css/a.css><img src=ص.png><img src=gone.png>';
  assert.match(D.check({ 'index.html': html, 's.zip': names }).problems[0].fix.en, /2 of the 3 missing files are inside `s.zip`.*inside `site\/`/);
  assert.ok(!page(html, { 's.zip': ['other.txt'] }).some((k) => /archive/.test(k)));
  assert.ok(!page('', { 's.zip': names }).some((k) => /archive/.test(k)));
});
test('command line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doctor-')), run = (...a) => spawnSync(process.execPath, [path.join(__dirname, 'doctor.js'), ...a], { encoding: 'utf8' });
  fs.writeFileSync(dir + '/index.html', '<img src="/a.png">'); fs.writeFileSync(dir + '/a.png', '');
  assert.equal(run(dir).status, 0);
  const bad = run(dir, '--base', 'repo');
  assert.equal(bad.status, 1); assert.match(bad.stdout, /index\.html:1 {2}\/a\.png/);
  fs.writeFileSync(dir + '/index.html', '<img src="css/a.png">'); fs.writeFileSync(dir + '/s.zip', zip(['css/a.png']));
  assert.match(run(dir).stdout, /ERRORS \(2\)\n {2}The site was uploaded as an archive/);
  assert.equal(run(dir, '--what').status, 2); assert.equal(run(dir + '/none').status, 2); assert.equal(run(dir, '--base').status, 2);
  fs.rmSync(dir, { recursive: true });
});
