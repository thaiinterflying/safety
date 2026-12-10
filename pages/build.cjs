'use strict';

const { cp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');

const root = resolve(__dirname, '..');

async function buildPages(outdir = join(root, 'dist')) {
  const source = await readFile(join(root, 'index.html'), 'utf8');
  const head = `<head>\n<meta name="referrer" content="strict-origin">\n<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src https://formsubmit.co; base-uri 'none'; form-action 'none'">`;
  const formScript = '<script src="report-form.js" defer></script>';
  const actions = '<div class="actions">';
  if (![formScript, '<head>', actions].every(marker => source.includes(marker))) throw new Error('Cannot locate the Pages form markup in index.html.');
  const html = source.replace('<head>', head)
    .replace(actions, `<p class="hint">เมื่อกดส่ง ข้อมูลรายงานจะถูกส่งผ่าน FormSubmit ซึ่งเป็นบริการภายนอก</p>\n        ${actions}`)
    .replace(formScript, `<script src="formsubmit.js" defer></script>\n${formScript}`);

  await rm(outdir, { recursive: true, force: true });
  await mkdir(join(outdir, 'img'), { recursive: true });
  await Promise.all([
    writeFile(join(outdir, 'index.html'), html),
    writeFile(join(outdir, '.nojekyll'), ''),
    cp(join(__dirname, 'formsubmit.js'), join(outdir, 'formsubmit.js')),
    ...['styles.css', 'report-form.js', 'img/LOGO_TIF.png'].map(file => cp(join(root, file), join(outdir, file))),
  ]);
}

if (require.main === module) {
  buildPages().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { buildPages };
