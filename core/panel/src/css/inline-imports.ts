// panel.css split by module: each `@import './css/<module>.css'` is a file the host bundles in its place (esbuild
// resolves it). The tests that read the CSS as text read it the same way, through this one helper, so a rule moved to a
// module file is still seen where it lands. Pure: the caller reads the files.

const IMPORT = /^[ \t]*@import\s+(?:url\(\s*)?(['"])([^'"]+)\1\s*\)?\s*;[ \t]*$/gm;

/** The folder of a `/`-separated path, with its trailing `/` (empty for a bare name). */
function folderOf(path: string): string {
  const cut = path.lastIndexOf('/');
  return cut < 0 ? '' : path.slice(0, cut + 1);
}

/** `relative` joined to the folder `base`, with `./` and `../` segments folded. */
function joined(base: string, relative: string): string {
  const parts: string[] = [];
  for (const segment of `${base}${relative}`.split('/')) {
    if (segment === '.' || segment === '') continue;
    if (segment === '..' && parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop();
    else parts.push(segment);
  }
  return parts.join('/');
}

/**
 * The CSS of `path` with each relative `@import` replaced by the text of the file it names, recursively and once per
 * file (a file imported again, or in a cycle, gives nothing the second time). `read` gets the path relative to the
 * folder of the first file, with `/`, and returns its text. An `@import` of a URL or a package is left as it is.
 */
export function inlineCssImports(path: string, read: (path: string) => string): string {
  const seen = new Set<string>();
  const expand = (file: string): string => {
    if (seen.has(file)) return '';
    seen.add(file);
    return read(file).replace(IMPORT, (line, _quote: string, target: string) =>
      target.startsWith('./') || target.startsWith('../') ? expand(joined(folderOf(file), target)) : line,
    );
  };
  return expand(path);
}
