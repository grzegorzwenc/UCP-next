/**
 * Uploading whole folders into the asset library, subfolders included.
 *
 * A folder comes in two ways: "Upload folder" (an `<input webkitdirectory>`, where each file
 * carries its `webkitRelativePath`) or dragged in from the desktop (the drop's entries, walked
 * here). Both end as `{ file, dir }` pairs, `dir` being the file's folder path inside what was
 * picked, e.g. `Spring campaign/Hero`. The library then uploads one batch per folder.
 */
export type Picked = { file: File; dir: string };

/** Files the library holds (the same list as the upload input's `accept`); hidden system files are skipped. */
export const accepted = (f: File) => !f.name.startsWith(".") && (f.type.startsWith("image/") || f.type === "application/pdf" || /\.(pdf|svg|png|jpe?g|gif|webp|avif)$/i.test(f.name));

const parent = (p: string) => p.split("/").slice(0, -1).join("/");

/** From an `<input webkitdirectory>`: the folder path comes from each file's relative path. */
export const fromInput = (files: FileList | null): Picked[] => Array.from(files ?? []).map((file) => ({ file, dir: parent(file.webkitRelativePath || file.name) }));

/* ---------------- drag and drop (FileSystem entries API) ---------------- */
type Entry = { isFile: boolean; isDirectory: boolean; name: string; fullPath: string; file?: (ok: (f: File) => void, err: (e: unknown) => void) => void; createReader?: () => { readEntries: (ok: (es: Entry[]) => void, err: (e: unknown) => void) => void } };

const fileOf = (e: Entry) => new Promise<File>((ok, err) => e.file!(ok, err));
/** readEntries returns at most ~100 entries per call, so keep reading until it comes back empty. */
const children = async (e: Entry) => { const r = e.createReader!(); const all: Entry[] = []; for (;;) { const batch = await new Promise<Entry[]>((ok, err) => r.readEntries(ok, err)); if (!batch.length) return all; all.push(...batch); } };

async function walk(e: Entry, dir: string, out: Picked[]) {
  if (e.isFile) { out.push({ file: await fileOf(e), dir }); return; }
  if (e.isDirectory) { const here = dir ? `${dir}/${e.name}` : e.name; for (const c of await children(e)) await walk(c, here, out); }
}

/**
 * Everything dropped, folders walked recursively. The entries must be taken synchronously, inside
 * the drop handler, before anything awaits — the browser empties the DataTransfer right after.
 */
export function fromDrop(dt: DataTransfer): Promise<Picked[]> {
  const entries = Array.from(dt.items ?? []).filter((i) => i.kind === "file").map((i) => (i as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null);
  if (!entries.length || entries.some((e) => !e)) return Promise.resolve(Array.from(dt.files ?? []).map((file) => ({ file, dir: "" }))); // no entries API: plain files only
  return (async () => { const out: Picked[] = []; for (const e of entries) await walk(e!, "", out); return out; })();
}

/** One batch per target folder, in a stable order (parents before their subfolders). */
export function groupByFolder(picked: Picked[], base: string, loose: string): [string, File[]][] {
  const by = new Map<string, File[]>();
  for (const { file, dir } of picked) { const to = [base, dir].filter(Boolean).join("/") || loose; (by.get(to) ?? by.set(to, []).get(to)!).push(file); }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
}

/** The folder list as a tree: every ancestor of a nested path is present, children under their parent. */
export type FolderNode = { path: string; name: string; children: FolderNode[] };
export function folderTree(paths: string[]): FolderNode[] {
  const roots: FolderNode[] = []; const at = new Map<string, FolderNode>();
  for (const p of paths) {
    let cur = ""; let list = roots;
    for (const seg of p.split("/").filter(Boolean)) {
      cur = cur ? `${cur}/${seg}` : seg; let n = at.get(cur);
      if (!n) { n = { path: cur, name: seg, children: [] }; at.set(cur, n); list.push(n); }
      list = n.children;
    }
  }
  return roots;
}
/** A file sits in `folder` or anywhere below it. */
export const inFolder = (fileFolder: string, folder: string) => fileFolder === folder || fileFolder.startsWith(`${folder}/`);
