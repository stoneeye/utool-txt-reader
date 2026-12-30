const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const files = ['plugin.json', 'examples/示例书源-legado格式.json', 'examples/示例书源-简化格式.json'];
let ok = true;
for (const f of files) {
  try {
    JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
    console.log('OK  ', f);
  } catch (e) {
    ok = false;
    console.log('FAIL', f, e.message);
  }
}
process.exit(ok ? 0 : 1);
