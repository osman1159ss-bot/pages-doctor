/* Finds why a GitHub Pages site shows blank or without styles. No dependencies; browsers (window.Doctor) and Node (require).
 *
 *   Doctor.check(files, { base })  files: Map or object, path -> text of .html/.css files, list of names for .zip files, null for the rest
 *                                  base:  '' for name.github.io or a custom domain, 'repo' for name.github.io/repo, undefined when not known
 *     -> { problems: [{ severity, kind, file, line, ref, fix: { ar, en } }], pages, styles, refs }     severity: error | warning | note
 *   Doctor.group(problems)         one entry per problem and target, with every place it occurs
 *   Doctor.zipNames(bytes)         the names inside a zip, or null
 */
(function (root) {
  'use strict';
  const ORIGIN = 'https://pages.invalid';
  const SKIP = /(?:^|\/)(?:\.git|node_modules)(?:\/|$)/;
  const PAGE = /\.(?:html?|xhtml)$/i, CSS = /\.css$/i, ARCHIVE = /^[^/]+\.(?:zip|rar|7z|tgz|tar\.gz)$/i;
  const TEMPLATE = /\{\{|\{%|\$\{|<[%?]/;
  const LOCAL = /^\s*(?:file:|[a-z]:[\\/]|\\\\)/i;
  const LOCALHOST = /^(?:localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1\]|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/;
  const KINDS = {
    archive: ['الموقع مرفوع كملف مضغوط', 'The site was uploaded as an archive'],
    index: ['الصفحة الرئيسية ناقصة', 'No home page'],
    missing: ['ملف غير موجود', 'Missing file'],
    folder: ['مجلد كامل غير موجود', 'Missing folder'],
    case: ['حروف الاسم كبيرة وصغيرة ما تطابق', 'Capital and small letters do not match'],
    unicode: ['الاسم متشابه في الشكل ومختلف في الترميز', 'Same-looking name, different encoding'],
    encoding: ['رمز في اسم الملف يحتاج ترميز', 'A symbol in the file name needs encoding'],
    root: ['مسار يبدأ بـ / في موقع مشروع', 'Path starts with / on a project site'],
    'root-unknown': ['مسارات تبدأ بـ /', 'Paths that start with /'],
    outside: ['مسار يطلع خارج الموقع', 'Path leaves the site'],
    jekyll: ['موقع Jekyll', 'Jekyll site'],
    dropped: ['Jekyll يحذف هذا المجلد أو الملف', 'Jekyll drops this folder or file'],
    'node-modules': ['ملف من node_modules', 'File from node_modules'],
    backslash: ['شرطة مايلة بالمقلوب \\', 'Backslash in a path'],
    local: ['عنوان موجود على جهازك فقط', 'Address that only works on your computer'],
    mixed: ['ملف عبر http والموقع https', 'http file on an https site'],
    build: ['كود يحتاج بناء قبل النشر', 'Source code that needs a build'],
  };

  /* ---------------------------------------------------------------- HTML: calls emit(type, value, position) for each reference */
  const ENTITY = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00A0' };
  const decode = (s) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (m, h, d, n) => {
    const c = h ? parseInt(h, 16) : +d;
    return n ? ENTITY[n] || m : c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
  });
  const RAW = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes)$/;
  const MEDIA = /^(?:img|audio|video|source|track|embed|iframe|frame|input)$/;
  const JS_TYPE = /^(?:|module|(?:text|application)\/(?:x-)?(?:java|ecma)script)$/;

  function srcset(value, add) {
    // A candidate is a URL without spaces, then an optional size up to the next comma. Commas are legal inside the URL.
    const re = /[\s,]*(\S+)/y;
    for (let m; (m = re.exec(value));) {
      const url = m[1].replace(/,+$/, '');
      if (url === m[1]) { const c = value.indexOf(',', re.lastIndex); re.lastIndex = c < 0 ? value.length : c + 1; }
      if (url) add(url);
    }
  }

  function parseHtml(text, emit) {
    const open = /<(?:!--(?:-?>|[^]*?(?:--!?>|$))|([a-z][^\s\/>]*)|\/([a-z][^\s\/>]*)[^>]*>|[!?\/][^>]*>)/gi;
    const attr = /[\s\/]*(?:(>)|([^\s\/>][^\s\/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?)/y;
    let template = 0, foreign = 0, noscript = 0;
    for (let m; (m = open.exec(text));) {
      if (m[2]) {
        const n = m[2].toLowerCase();
        if (n === 'template') template = Math.max(0, template - 1);
        else if (n === 'svg' || n === 'math') foreign = Math.max(0, foreign - 1);
        else if (n === 'noscript') noscript = 0;
        continue;
      }
      if (!m[1]) continue;
      const tag = m[1].toLowerCase(), at = {}, pos = {};
      attr.lastIndex = open.lastIndex;
      let a;
      for (;;) {
        a = attr.exec(text);
        if (!a || /^["']/.test(a[5] || '')) return; // an unclosed tag or quote swallows the rest of the page
        if (a[1]) break;
        const n = a[2].toLowerCase(), v = a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : a[5] || '';
        if (!(n in at)) { at[n] = decode(v).trim(); pos[n] = attr.lastIndex - v.length; }
      }
      const end = open.lastIndex = attr.lastIndex, selfClosing = foreign && text[end - 2] === '/';
      let body = '';
      if (tag === 'template') { template++; continue; }
      if (tag === 'noscript') noscript = 1;
      if ((tag === 'svg' || tag === 'math') && text[end - 2] !== '/') foreign++;
      if (RAW.test(tag) && !selfClosing && !(foreign && tag === 'title')) {
        const close = new RegExp('</' + tag + '(?=[\\s/>])', 'gi');
        close.lastIndex = end;
        const c = close.exec(text);
        open.lastIndex = c ? c.index : text.length;
        body = text.slice(end, open.lastIndex);
      }
      if (template) continue;
      const put = (type, n, v, raw) => { if (at[n]) emit(noscript && type !== 'link' ? 'extra' : type, v || at[n], pos[n], raw); };
      if (tag === 'base') { if ('href' in at) emit('base', at.href, pos.href); }
      else if (tag === 'a' || tag === 'area') { put('link', 'href'); if (foreign) put('link', 'xlink:href'); }
      else if (tag === 'link') {
        const rel = (at.rel || '').toLowerCase().split(/\s+/);
        if (rel.includes('stylesheet')) put(rel.includes('alternate') ? 'extra' : 'style', 'href');
        else if (rel.some((r) => /^(?:icon|apple-touch-icon.*|mask-icon|manifest|preload|modulepreload|prefetch)$/.test(r))) put('extra', 'href');
        else if (rel.some((r) => /^(?:alternate|next|prev|help|license|author|search)$/.test(r))) put('link', 'href');
        if (at.imagesrcset) srcset(at.imagesrcset, (u) => put('extra', 'imagesrcset', u));
      } else if (tag === 'script') {
        const type = (at.type || '').toLowerCase().split(';')[0].trim();
        const n = foreign && !at.src ? (at.href ? 'href' : 'xlink:href') : 'src';
        put(JS_TYPE.test(type) && !('nomodule' in at) ? 'script' : 'extra', n);
      } else if (tag === 'meta') {
        const r = /^refresh$/i.test(at['http-equiv'] || '') && /^\s*[\d.]+[\s;,]+(?:url\s*=\s*)?(?:"([^"]*)|'([^']*)|(.+))/i.exec(at.content || '');
        if (r) put('refresh', 'content', (r[1] || r[2] || r[3] || '').trim());
        if (/^content-security-policy$/i.test(at['http-equiv'] || '') && /upgrade-insecure-requests/i.test(at.content || '')) emit('upgrade', '', 0);
      } else if (tag === 'object') put('frame', 'data');
      else if (foreign && /^(?:image|use|feimage)$/.test(tag)) put('media', at.href ? 'href' : 'xlink:href');
      else if (MEDIA.test(tag) && (tag !== 'input' || /^image$/i.test(at.type || ''))) {
        put(/frame|embed/.test(tag) ? 'frame' : 'media', 'src');
        if (tag === 'video') put('media', 'poster');
        if (at.srcset && (tag === 'img' || tag === 'source')) srcset(at.srcset, (u) => put('media', 'srcset', u));
      }
      if (/^(?:body|table|td|th)$/.test(tag)) put('media', 'background');
      if (at.style) parseCss(at.style, (type, v, p, raw) => put(type, 'style', v, raw));
      if (tag === 'style' && body) parseCss(body, (type, v, p, raw) => emit(noscript ? 'extra' : type, v, end + p, raw));
    }
  }

  /* ---------------------------------------------------------------- CSS: url() and @import */
  const unescape = (s) => s.replace(/\\(?:([\da-f]{1,6})\s?|(\r?\n)|([^]))/gi, (m, h, nl, c) => (h ? String.fromCodePoint(Math.min(parseInt(h, 16), 0x10FFFF) || 0xFFFD) : nl ? '' : c));
  const DQ = '"((?:[^"\\\\\\n]|\\\\[^])*)"', SQ = "'((?:[^'\\\\\\n]|\\\\[^])*)'";
  function parseCss(text, emit) {
    const re = new RegExp('/\\*[^]*?(?:\\*/|$)|(?<![\\w-])url\\(\\s*(?:' + DQ + '|' + SQ + '|((?:[^\\s"\'()\\\\]|\\\\[^])*))\\s*\\)|(?<![\\w-])url\\([^)]*\\)|'
      + DQ + '|' + SQ + '|@([\\w-]+)|([\\w-]+)\\s*:|([{};])|(image-set)\\(|type\\([^)]*\\)', 'gi');
    let at = '', prop = '', rules = false, set = false, fonts = [];
    const put = (type, raw, pos) => emit(type, unescape(raw), pos, raw);
    // A browser reads a font's sources in order and stops at the first one that works, so they are judged together.
    const flush = () => { if (fonts.length) emit('fonts', fonts, fonts[0].pos); fonts = []; };
    for (let m; (m = re.exec(text));) {
      const url = [m[1], m[2], m[3]].find((x) => x !== undefined), str = m[4] !== undefined ? m[4] : m[5];
      if (m[6]) at = m[6].toLowerCase();
      else if (m[7]) prop = m[7].toLowerCase();
      else if (m[8]) { if (m[8] === '{') rules = true; flush(); at = prop = ''; set = false; }
      else if (m[9]) set = true;
      else if (url !== undefined || str !== undefined) {
        if (at === 'import') { if (!rules) put('style', url !== undefined ? url : str, m.index); at = 'done'; }
        else if (at === 'namespace' || /document$/.test(at) || prop === 'behavior' || (url === undefined && !set)) continue;
        else if (prop === 'src' && url !== undefined) {
          const f = /^\s*format\(\s*["']?([\w-]+)/.exec(text.slice(re.lastIndex, re.lastIndex + 60));
          fonts.push({ value: unescape(url), raw: url, pos: m.index, old: f ? /^(?:embedded-opentype|svg)$/.test(f[1]) : /\.eot\b/i.test(url) });
        } else put('media', url !== undefined ? url : str, m.index);
      }
    }
    flush();
  }

  /* ---------------------------------------------------------------- names inside a zip, from its central directory */
  function zipNames(b) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength), names = [];
    let e = b.length - 22;
    while (e >= 0 && e >= b.length - 65557 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0 || e < b.length - 65557) return null;
    let p = v.getUint32(e + 16, true);
    const text = new TextDecoder();
    while (p + 46 <= e && v.getUint32(p, true) === 0x02014b50) {
      const n = v.getUint16(p + 28, true);
      names.push(text.decode(b.subarray(p + 46, p + 46 + n)).replace(/\\/g, '/'));
      p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return names.length ? names : null;
  }

  /* ---------------------------------------------------------------- check() */
  const dirname = (p) => p.slice(0, p.lastIndexOf('/') + 1), basename = (p) => p.slice(p.lastIndexOf('/') + 1);
  const fold = (p) => p.normalize('NFC').toLowerCase();
  const enc = (p) => p.replace(/[%#?]/g, encodeURIComponent);
  function relative(from, to) {
    const a = dirname(from).split('/'), b = to.split('/');
    a.pop();
    while (a.length && b.length > 1 && a[0] === b[0]) { a.shift(); b.shift(); }
    return enc('../'.repeat(a.length) + b.join('/'));
  }
  const cleanBase = (b) => {
    if (b === undefined || b === null) return undefined;
    const s = String(b).trim().replace(/^https?:\/\/[^/]+/, '').replace(/^\/+|\/+$/g, '').split('/').pop();
    return /\.github\.io$/i.test(s) ? '' : s;
  };
  function lineAt(text) {
    const starts = [0];
    for (let i = -1; (i = text.indexOf('\n', i + 1)) >= 0;) starts.push(i + 1);
    return (p) => { let a = 0, b = starts.length; while (b - a > 1) { const c = (a + b) >> 1; if (starts[c] <= p) a = c; else b = c; } return a + 1; };
  }

  function check(input, opts) {
    const files = input instanceof Map ? input : new Map(Object.entries(input)), all = [...files.keys()], has = (p) => files.has(p);
    const base = has('CNAME') ? '' : cleanBase((opts || {}).base); // a custom domain serves a project from its root
    const built = !has('.nojekyll');
    const isDropped = (p) => built && p.split('/').some((s) => /^[._#~]|~$/.test(s)); // Jekyll's own rule for names it leaves out
    const frontMatter = (t) => (/^\uFEFF?---[ \t]*\r?\n([^]*?)^---/m.exec(t.slice(0, 5000)) || { index: 1 });
    const texts = all.filter((p) => typeof files.get(p) === 'string' && !SKIP.test(p));
    const jekyll = has('_config.yml') || texts.some((p) => {
      const t = files.get(p);
      return frontMatter(t).index === 0 || (PAGE.test(p) && /\{%-?\s*(?:include|if|unless|for|assign|capture|raw|seo|feed_meta|link)\b|\{\{[^{}]*\b(?:site\.|page\.|content\b|relative_url|absolute_url)/.test(t.replace(/<!--[^]*?-->|<(script|pre|code)\b[^]*?<\/\1>/gi, '')));
    });
    const hidden = (p) => p.split('/').slice(0, -1).some((s) => s[0] === '_') && (built || jekyll);
    const pages = texts.filter((p) => PAGE.test(p) && !isDropped(p) && !hidden(p)), styles = texts.filter((p) => CSS.test(p) && !isDropped(p));

    const byFold = new Map(), byName = new Map(), folders = new Set(['']);
    for (const p of all) {
      if (!byFold.has(fold(p))) byFold.set(fold(p), p);
      const n = fold(basename(p)); byName.set(n, (byName.get(n) || []).concat(p));
      for (let d = dirname(p); d && !folders.has(d); d = dirname(d.slice(0, -1))) folders.add(d);
    }
    // What Pages tries for an address: the file, name.html, then the folder's index.html. Jekyll also turns Markdown into pages.
    const tries = (p) => {
      const dir = p === '' || p.endsWith('/'), md = built ? (dir ? [p + 'index.md', p + 'README.md'] : [p.replace(/\.html$/, '.md'), p + '.md', p + '/index.md', p + '/README.md']) : [];
      return (dir ? [p + 'index.html'] : [p, p + '.html', p + '/index.html']).concat(md);
    };
    const find = (p) => tries(p).find(has);
    const findFolded = (p) => tries(p).map((x) => byFold.get(fold(x))).find((x) => x !== undefined);

    const problems = [], lost = new Set(), used = new Set(), rooted = [], guesses = [];
    const add = (severity, kind, file, line, ref, ar, en, target) => problems.push({ severity, kind, file, line, ref, target: target === undefined ? ref : target, fix: { ar, en } });
    let refs = 0;

    function judge(file, line, type, ref, docUrl, raw) {
      if (!ref || TEMPLATE.test(ref) || ref[0] === '#') return true;
      const link = type === 'link', severity = link || type === 'extra' ? 'warning' : 'error';
      const say = (kind, ar, en, target, s) => { add(s || severity, kind, file, line, raw || ref, ar, en, target); return false; };
      if (LOCAL.test(ref)) {
        return say('local', 'هذا مسار على جهازك، وما يقدر زوارك يفتحونه. حط الملف داخل مجلد الموقع واكتب مساره من عند `' + file + '`.', 'This is a path on your own computer, so visitors cannot open it. Put the file inside the site folder and write its path relative to `' + file + '`.');
      }
      let u;
      try { u = new URL(ref, docUrl); } catch (e) { return true; }
      if (LOCALHOST.test(u.hostname)) return say('local', 'هذا عنوان السيرفر التجريبي على جهازك. اكتب بداله مسار الملف داخل الموقع.', 'This is the address of a test server on your computer. Write the file\'s path inside the site instead.');
      if (u.origin !== ORIGIN) {
        if (u.protocol !== 'http:' || link || type === 'refresh') return true;
        const https = ref.replace(/^\s*http:/i, 'https:');
        if (type === 'media' || type === 'extra') return say('mixed', 'المتصفح يحوّل هذا الرابط إلى https، ويختفي الملف إذا موقعه ما يدعمه. اكتب `' + https + '` وتأكد أنه يفتح.', 'The browser switches this address to https, and the file fails to load if its server has no https. Write `' + https + '` and check that it opens.', undefined, 'note');
        return say('mixed', 'المتصفح يمنع تحميله لأن GitHub Pages يشتغل على https. اكتب `' + https + '` وتأكد أنه يفتح.', 'The browser blocks it, because GitHub Pages uses https. Write `' + https + '` and check that it opens.');
      }
      refs++;
      if (/%PUBLIC_URL%/.test(ref) || (type === 'script' && /\.(?:jsx|tsx?|vue|svelte)$/i.test(u.pathname)) || (type === 'style' && /\.(?:s[ac]ss|less)$/i.test(u.pathname))) {
        return say('build', 'المتصفح ما يشغّل هذا الملف مباشرة. شغّل أمر البناء في مشروعك (غالباً `npm run build`) وانشر المجلد الناتج مثل `dist` أو `build`.', 'A browser cannot run this file as it is. Run your project\'s build command (usually `npm run build`) and publish the folder it creates, such as `dist` or `build`.');
      }
      const toPath = (url) => {
        const p = url.pathname.slice(1).split('/').map((s) => { try { return decodeURIComponent(s); } catch (e) { return s; } }).join('/');
        if (!base) return p;
        return p === base ? '' : p.toLowerCase().startsWith(base.toLowerCase() + '/') ? p.slice(base.length + 1) : null;
      };
      const path = toPath(u), isRooted = ref[0] === '/' || !docUrl.startsWith(ORIGIN + docPath(file));
      const write = (target) => (isRooted ? enc('/' + (base ? base + '/' : '') + target) : relative(file, target)) || './';
      if (path === null) {
        const inside = decodeURI(u.pathname.replace(/%(?![\da-f]{2})/gi, '%25')).slice(1), target = find(inside) !== undefined ? inside : findFolded(inside);
        if (ref[0] === '/') return say('root', target !== undefined || inside === ''
          ? 'هذا المسار يبدأ من أول الدومين، وموقعك داخل `/' + base + '/`. اكتب `' + (relative(file, target || '') || './') + '`.'
          : 'هذا المسار يبدأ من أول الدومين، وموقعك داخل `/' + base + '/`. احذف `/` من أوله، والملف `' + inside + '` نفسه غير موجود، فارفعه بعد.',
        target !== undefined || inside === ''
          ? 'This path starts at the top of the domain, but your site lives under `/' + base + '/`. Write `' + (relative(file, target || '') || './') + '`.'
          : 'This path starts at the top of the domain, but your site lives under `/' + base + '/`. Remove the first `/`. The file `' + inside + '` is not in the site either, so upload it too.', inside);
        return say('outside', 'المسار يرجع لخلف مجلد الموقع `/' + base + '/`.' + (target ? ' اكتب `' + relative(file, target) + '`.' : ' احذف `../` الزايدة.'), 'The path climbs above the site folder `/' + base + '/`.' + (target ? ' Write `' + relative(file, target) + '`.' : ' Remove the extra `../`.'), inside);
      }
      const hit = find(path);
      if (hit !== undefined) {
        if (type === 'style') used.add(hit);
        if (built && isDropped(hit)) return say('dropped', 'GitHub Pages يمرّر الموقع على Jekyll، وJekyll يتجاهل أي اسم يبدأ بـ `_` أو بنقطة. أضف ملف فاضي اسمه `.nojekyll` جنب `index.html`، أو غيّر الاسم.' + (jekyll ? ' إذا الاسم مذكور في `include` داخل `_config.yml` فهو سليم.' : ''), 'GitHub Pages runs the site through Jekyll, which skips names that start with `_` or a dot. Add an empty file named `.nojekyll` next to `index.html`, or rename it.' + (jekyll ? ' If `include` in `_config.yml` lists the name, it is fine.' : ''), hit, jekyll ? 'warning' : severity);
        if (ref.split(/[?#]/)[0].includes('\\')) return say('backslash', 'يشتغل في المتصفحات، لكنه مو مسار صحيح وممكن يفشل في أدوات ثانية. اكتب `' + ref.replace(/\\/g, '/') + '`.', 'Browsers accept it, but it is not a valid path and other tools may fail on it. Write `' + ref.replace(/\\/g, '/') + '`.', hit, 'note');
        if (/%(?![\da-f]{2})/i.test(u.pathname)) return say('encoding', 'علامة `%` لها معنى خاص في الروابط. اكتب `' + write(hit) + '`، أو احذفها من اسم الملف.', 'A `%` has a special meaning in links. Write `' + write(hit) + '`, or take it out of the file name.', hit, 'warning');
        if (isRooted && base === undefined && ref[0] === '/') rooted.push([file, line, raw || ref]);
        return true;
      }
      const wrong = findFolded(path);
      if (wrong === undefined && base === undefined && isRooted && path.includes('/')) {
        const [name, ...rest] = path.split('/');
        if (!/^(?:index\.html)?$/.test(rest.join('/')) && !folders.has(name + '/') && find(rest.join('/')) !== undefined) guesses.push(name);
      }
      if (wrong !== undefined) {
        if (type === 'style') used.add(wrong);
        const right = write(wrong);
        if (tries(path).some((x) => x.normalize('NFC') === wrong.normalize('NFC'))) return say('unicode', 'الاسم في الرابط واسم الملف يشبهون بعض في الشكل، لكن حروفهم مخزّنة بطريقتين. غيّر اسم الملف لحروف إنجليزية وعدّل الرابط.', 'The link and the file name look the same, but their letters are stored in two different ways. Rename the file with plain English letters and update the link.', wrong);
        return say('case', 'الملف موجود باسم `' + wrong + '`. GitHub Pages يفرّق بين الحرف الكبير والصغير. اكتب `' + right + '`.', 'The file exists as `' + wrong + '`. GitHub Pages treats capital and small letters as different. Write `' + right + '`.', wrong);
      }
      const retry = (r) => { try { const p = toPath(new URL(r, docUrl)); return p === null ? undefined : find(p); } catch (e) { return undefined; } };
      if (raw && raw.includes('\\')) {
        const h = retry(raw.replace(/\\/g, '/'));
        if (h !== undefined) return say('backslash', 'في CSS علامة `\\` تاكل الحرف اللي بعدها، فيضيع المسار. اكتب `' + raw.replace(/\\/g, '/') + '`.', 'In CSS a `\\` changes the character after it, so the path is lost. Write `' + raw.replace(/\\/g, '/') + '`.', h);
      }
      const literal = /[%#?]/.test(ref) ? retry(enc(ref)) : undefined;
      if (literal !== undefined) return say('encoding', 'اسم الملف فيه `%` أو `#` أو `?`، ولها معنى خاص في الروابط. اكتب `' + write(literal) + '`، أو احذف الرمز من اسم الملف.', 'The file name contains `%`, `#` or `?`, which have a special meaning in links. Write `' + write(literal) + '`, or take the symbol out of the file name.', literal);
      if (/(?:^|\/)node_modules\//.test(path)) return say('node-modules', 'مجلد `node_modules` غالباً ما ينرفع، وJekyll يتجاهله حتى لو انرفع. انسخ الملف لمجلد ثاني داخل الموقع، أو استخدم رابط CDN.', '`node_modules` is usually not uploaded, and Jekyll skips it even when it is. Copy the file to another folder in the site, or link to a CDN.', path, built ? severity : 'warning');

      const name = path === '' ? 'index.html' : path.endsWith('/') ? path + 'index.html' : path;
      if (jekyll) return say('missing', '`' + name + '` غير موجود في الملفات الخام. ممكن Jekyll أو القالب ينشئه وقت البناء، فتأكد من الموقع المنشور.', '`' + name + '` is not in the raw files. Jekyll or the theme may create it during the build, so check the published site.', name, 'note');
      if (built && CSS.test(name) && /./.test([name.replace(CSS, '.scss'), name.replace(CSS, '.sass')].find(has) || '')) return say('missing', 'الموجود ملف Sass فقط. Jekyll يحوّله إلى `' + name + '` بشرط أول سطرين فيه يكونون `---`. إذا ما كانوا كذا، ارفع ملف CSS الناتج.', 'Only the Sass file is here. Jekyll turns it into `' + name + '` only if its first two lines are `---`. Otherwise upload the generated CSS file.', name, 'warning');
      lost.add(name);
      if (folders.has(path + '/') || (path.endsWith('/') && folders.has(path))) return say('missing', 'المجلد موجود، لكن ما فيه `index.html`. أضفه، أو خل الرابط يأشر على ملف محدد.', 'The folder exists but has no `index.html`. Add one, or link to a specific file.', name);
      const same = (byName.get(fold(basename(name))) || []).filter((p) => !isDropped(p)), here = all.filter((p) => dirname(p) === dirname(name));
      const image = /\.(?:jpe?g|png|gif|webp|svg|avif)$/i;
      const near = basename(name) !== 'index.html' && same.length === 1 ? same : here.filter((p) => fold(p).startsWith(fold(name) + '.') || (image.test(name) && image.test(p) && fold(p.replace(image, '')) === fold(name.replace(image, ''))));
      if (near.length === 1) return say('missing', '`' + name + '` غير موجود، لكن فيه ملف قريب منه: `' + near[0] + '`. إذا هو المقصود اكتب `' + write(near[0]) + '`، أو غيّر اسمه ومكانه.', '`' + name + '` is not there, but there is a similar file: `' + near[0] + '`. If that is the one, write `' + write(near[0]) + '`, or rename or move it.', name);
      let folder = '';
      for (const s of name.split('/').slice(0, -1)) { folder += s + '/'; if (!folders.has(folder)) break; }
      if (folder && !folders.has(folder)) return say('folder', 'مجلد `' + folder + '` كله غير موجود. ارفع المجلد نفسه بكل اللي فيه.', 'The whole folder `' + folder + '` is missing. Upload the folder itself with everything in it.', folder);
      return say('missing', 'ارفع `' + name + '`، أو صحّح الاسم إذا كان مكتوب غلط.', 'Upload `' + name + '`, or correct the name if it is misspelled.', name);
    }

    const docPath = (file) => '/' + (base ? base + '/' : '') + file.split('/').map(encodeURIComponent).join('/');
    const fonts = (file, line, list, docUrl, quiet) => {
      const from = problems.length, known = list.filter((f) => !f.old);
      const ok = known.some((f) => judge(file, line(f.pos), 'font', f.value, docUrl, f.raw) && !TEMPLATE.test(f.value));
      if (ok || quiet) for (let i = from; i < problems.length; i++) if (problems[i].severity === 'error') problems[i].severity = 'warning';
    };

    for (const file of pages) {
      const text = files.get(file), line = lineAt(text), url = ORIGIN + docPath(file), found = [];
      if (/^permalink:/m.test(frontMatter(text)[1] || '')) continue; // published at another address
      let baseUrl = url, basePos = Infinity, upgrade = false;
      parseHtml(text, (type, v, pos, raw) => {
        if (type === 'base') { if (basePos === Infinity && !TEMPLATE.test(v)) { basePos = pos; try { baseUrl = new URL(v, url).href; } catch (e) { /* the browser ignores it too */ } } }
        else if (type === 'upgrade') upgrade = true;
        else found.push([type, v, pos, raw]);
      });
      for (const [type, v, pos, raw] of found) {
        const u = type === 'link' || pos > basePos ? baseUrl : url; // files named before <base> are already on their way
        if (type === 'fonts') fonts(file, line, v, u);
        else if (!(upgrade && /^http:/i.test(v))) judge(file, line(pos), type, v, u, raw !== v ? raw : undefined);
      }
    }
    // Styles that pages load come first, then those that no page loads: a gap in the latter breaks nothing visible.
    const done = new Set();
    const readStyle = (file, quiet) => {
      if (done.has(file) || !styles.includes(file)) return;
      done.add(file);
      const text = files.get(file), line = lineAt(text), url = ORIGIN + docPath(file);
      parseCss(text, (type, v, pos, raw) => { if (type === 'fonts') fonts(file, line, v, url, quiet); else judge(file, line(pos), quiet ? 'extra' : type, v, url, raw !== v ? raw : undefined); });
    };
    for (const f of used) readStyle(f, false);
    for (const f of styles) readStyle(f, true);

    // /name/style.css is missing but style.css is there: "name" is the project's own name, so judge everything again with it.
    if (guesses.length > rooted.length) return { ...check(input, { base: guesses[0] }), guessed: guesses[0] };

    if (!has('index.html')) {
      const wrong = all.find((p) => /^index\.html$/i.test(p)), other = all.find((p) => /^index\.(?:htm|xhtml|php|aspx?)$/i.test(p));
      const down = all.filter((p) => /^[^/]+\/index\.html$/i.test(p) && !isDropped(p)), docs = down.includes('docs/index.html');
      const md = built && ['index.md', 'README.md'].find(has), zipped = all.some((p) => ARCHIVE.test(p));
      const say = (ar, en, s) => add(s || 'error', 'index', wrong || other || 'index.html', 0, '', ar, en);
      if (wrong) say('غيّر اسم `' + wrong + '` إلى `index.html` بحروف صغيرة.', 'Rename `' + wrong + '` to `index.html`, all in small letters.');
      else if (other) say(/\.(?:php|aspx?)$/i.test(other) ? 'GitHub Pages ما يشغّل `' + other + '`. احفظ الصفحة كملف HTML باسم `index.html`.' : 'غيّر اسم `' + other + '` إلى `index.html`.', /\.(?:php|aspx?)$/i.test(other) ? 'GitHub Pages does not run `' + other + '`. Save the page as an HTML file named `index.html`.' : 'Rename `' + other + '` to `index.html`.');
      else if (docs) say('الصفحة موجودة في `docs/`. إذا إعدادات Pages تنشر من `/docs` فافحص مجلد `docs` لحاله.', 'The page is in `docs/`. If your Pages settings publish from `/docs`, check the `docs` folder on its own.', 'warning');
      else if (down.length === 1) say('الصفحة موجودة في `' + down[0] + '`. انقل محتويات `' + dirname(down[0]) + '` كلها إلى المجلد الرئيسي، بدون المجلد نفسه.', 'The page is at `' + down[0] + '`. Move everything in `' + dirname(down[0]) + '` up to the top folder, without the folder itself.');
      else if (md) { if (pages.some((p) => !p.includes('/'))) say('زوارك بيشوفون `' + md + '` كصفحة رئيسية. إذا تبي صفحتك أنت، سمّها `index.html`.', 'Visitors will see `' + md + '` as the home page. If you want your own page there, name it `index.html`.', 'warning'); }
      else if (!jekyll) say('سمّ الصفحة الرئيسية `index.html` وحطها في المجلد الرئيسي، مو داخل مجلد ثاني.', 'Name the home page `index.html` and put it in the top folder, not inside another one.');
      if (zipped) lost.add('index.html');
    }
    if (rooted.length) {
      const [file, line, ref] = rooted[0], n = rooted.length;
      add('warning', 'root-unknown', file, line, ref, 'عدد المسارات اللي تبدأ بـ `/`: ' + n + '. تشتغل إذا عنوان موقعك `name.github.io` بدون شي بعده. إذا كان `name.github.io/repo` فكلها تفشل: اكتب اسم المشروع وأعد الفحص، أو احذف أول `/`.',
        'Paths that start with `/`: ' + n + '. They work if your address is `name.github.io` with nothing after it. If it is `name.github.io/repo`, every one of them fails: give the project name and check again, or remove the first `/`.', '');
    }
    if (jekyll) add('note', 'jekyll', has('_config.yml') ? '_config.yml' : '', 0, '', 'هذا الموقع يبنيه Jekyll. الفحص يشمل الملفات الخام فقط، وما يشوف اللي ينتج بعد البناء.', 'Jekyll builds this site. The check covers only the raw files, not what the build creates.');
    if (lost.size) {
      for (const zip of all.filter((p) => ARCHIVE.test(p))) {
        const names = files.get(zip), want = [...lost];
        let best = [], folder = '';
        if (Array.isArray(names)) {
          const inside = new Set(names), tops = new Set(names.flatMap((n) => want.filter((w) => n === w || n.endsWith('/' + w)).map((w) => n.slice(0, n.length - w.length))));
          for (const t of tops) { const got = want.filter((w) => inside.has(t + w)); if (got.length > best.length) { best = got; folder = t; } }
          if (!best.length) continue;
        }
        add('error', 'archive', zip, 0, '',
          'GitHub ما يفك الملفات المضغوطة. ' + (best.length ? 'لقينا ' + best.length + ' من ' + want.length + ' من الملفات الناقصة داخل `' + zip + '`. ' : 'غالباً الملفات الناقصة داخل `' + zip + '`. ')
            + 'فكّه على جهازك، وارفع ' + (folder ? 'اللي داخل `' + folder + '` (مو المجلد نفسه)' : 'محتوياته') + ' إلى المجلد الرئيسي.',
          'GitHub does not unpack archives. ' + (best.length ? best.length + ' of the ' + want.length + ' missing files are inside `' + zip + '`. ' : 'The missing files are probably inside `' + zip + '`. ')
            + 'Unpack it on your computer and upload ' + (folder ? 'what is inside `' + folder + '` (not the folder itself)' : 'its contents') + ' to the top folder.');
      }
    }
    const rank = (p) => ['error', 'warning', 'note'].indexOf(p.severity) * 3 + (p.kind === 'archive' ? 0 : p.kind === 'index' ? 1 : 2);
    problems.sort((a, b) => rank(a) - rank(b));
    return { problems, pages: pages.length, styles: styles.length, refs };
  }

  function group(problems) {
    const out = new Map();
    for (const p of problems) {
      const key = [p.severity, p.kind, p.target, p.fix.en].join('\n');
      if (!out.has(key)) out.set(key, { ...p, places: [] });
      if (p.file) out.get(key).places.push({ file: p.file, line: p.line, ref: p.ref });
    }
    return [...out.values()];
  }

  const api = { check, group, zipNames, KINDS, wants: (p) => (SKIP.test(p) ? null : PAGE.test(p) || CSS.test(p) ? 'text' : /^[^/]+\.zip$/i.test(p) ? 'zip' : 'name') };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Doctor = api;

  /* ---------------------------------------------------------------- command line: node doctor.js [folder] [--base name] */
  if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
    const fs = require('fs'), args = process.argv.slice(2);
    let dir, base, ok = true;
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--base') { base = args[++i]; ok = ok && base !== undefined; }
      else if (args[i][0] === '-' || dir !== undefined) ok = false;
      else dir = args[i];
    }
    dir = dir || '.';
    if (!ok || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      process.stderr.write('usage: node doctor.js [folder] [--base project-name]\n');
      process.exitCode = 2;
    } else {
      const files = new Map(), above = [];
      (function walk(d, prefix) {
        const real = fs.realpathSync(d);
        if (above.includes(real)) return;
        above.push(real);
        for (const name of fs.readdirSync(d).sort()) {
          const p = prefix + name, full = d + '/' + name, want = api.wants(p), stat = want && fs.statSync(full, { throwIfNoEntry: false });
          if (!stat) continue;
          if (stat.isDirectory()) walk(full, p + '/');
          else files.set(p, want === 'text' ? fs.readFileSync(full, 'utf8') : want === 'zip' ? zipNames(fs.readFileSync(full)) : null);
        }
        above.pop();
      })(dir, '');
      const r = check(files, { base }), out = [], groups = group(r.problems);
      for (const s of ['error', 'warning', 'note']) {
        const list = groups.filter((g) => g.severity === s);
        if (list.length) out.push(s.toUpperCase() + 'S (' + list.length + ')');
        for (const g of list) {
          out.push('  ' + KINDS[g.kind][1] + (g.target ? ': ' + g.target : ''));
          for (const p of g.places.slice(0, 5)) out.push('    ' + p.file + (p.line ? ':' + p.line : '') + (p.ref ? '  ' + p.ref : ''));
          if (g.places.length > 5) out.push('    and ' + (g.places.length - 5) + ' more places');
          out.push('    ' + g.fix.en, '');
        }
      }
      const errors = groups.filter((g) => g.severity === 'error').length;
      out.push('Checked ' + r.refs + ' paths in ' + r.pages + ' pages and ' + r.styles + ' style files' + (r.guessed ? ', as the project site /' + r.guessed + '/' : '') + '. ' + (errors ? 'Errors: ' + errors + '.' : 'No errors.'));
      process.stdout.write(out.join('\n') + '\n');
      process.exitCode = errors ? 1 : 0;
    }
  }
})(typeof self !== 'undefined' ? self : this);
