const fs = require('node:fs');
const path = require('node:path');

// The renderer is bundled, so its dependencies are needed only at build time.
const roots = ['@milkdown/crepe', '@milkdown/kit', '@codemirror/state', '@codemirror/view', '@codemirror/commands', '@codemirror/search', '@codemirror/lang-markdown', '@replit/codemirror-vim', 'unified', 'remark-parse', 'remark-gfm', 'dompurify'];
const visited = new Set();
const notices = [];

function collect(name, from) {
  let parent = from;
  // Resolve the nearest copy to preserve notices for nested package versions.
  const candidates = [];
  while (true) {
    candidates.push(path.join(parent, 'node_modules', name));
    const next = path.dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  const directory = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'package.json')));
  if (!directory || visited.has(directory)) return;
  visited.add(directory);
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
  const licenseFiles = fs.readdirSync(directory).filter((filename) => /^(licen[sc]e|copying|notice|copyright)/i.test(filename) && fs.statSync(path.join(directory, filename)).isFile());
  const texts = licenseFiles.map((filename) => fs.readFileSync(path.join(directory, filename), 'utf8'));
  notices.push(`${manifest.name} ${manifest.version}\nLicense: ${manifest.license || 'See package license'}\n${texts.join('\n')}`);
  for (const dependency of Object.keys(manifest.dependencies || {})) collect(dependency, directory);
}

for (const root of roots) collect(root, process.cwd());
fs.writeFileSync('dist/THIRD-PARTY-NOTICES.txt', `Third-party software used by MD Editor\n\n${notices.sort().join('\n\n' + '='.repeat(72) + '\n\n')}\n`);
console.log(`Included notices for ${visited.size} editor packages.`);
