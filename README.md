# pages-doctor

Find out why a GitHub Pages site is blank or unstyled. **[Use it in your browser](https://osman1159ss-bot.github.io/doctor/)**

<p dir="rtl">يفحص موقع GitHub Pages ويقول لك أي ملف ناقص أو مساره غلط، وكيف تصلحه. <a href="https://osman1159ss-bot.github.io/doctor/">جرّبها في المتصفح</a>.</p>

Checks the HTML and CSS of a site folder for missing files, wrong letter case, paths that only work on your computer, folders that Jekyll skips, and sites uploaded as a .zip. It exits with code 1 when it finds errors, so it can run in CI.

One JavaScript file with no dependencies. It works in Node and in browsers.

## In code

```js
const Doctor = require('./doctor.js');

const files = { 'index.html': '<link rel="stylesheet" href="css/Style.css">', 'css/style.css': '' };
Doctor.check(files, { base: '' });      // problems with file, line and a fix
```

In a page, load `doctor.js` with a script tag and use `window.Doctor`.

## On the command line

```sh
node doctor.js my-site
node doctor.js my-site --base project-name
```

## Limits

- It reads HTML and CSS only. Paths written inside JavaScript are not checked, so the result can be clean while a script still asks for a missing file.
- Jekyll sites change when they are built. Only their raw files are checked, and the result says so.
- It assumes Pages publishes from a branch. If you publish with GitHub Actions, check the folder your build creates, and ignore the message about names starting with `_`.
- It cannot see your Pages settings, your custom domain setup or JavaScript errors.

## Background

Public reports of this problem:

- https://github.com/orgs/community/discussions/22495

## Tests

```sh
npm test
```

## License

[MIT](LICENSE)
