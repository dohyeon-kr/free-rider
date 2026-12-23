import { tr } from "../i18n.mjs";

const inside = (path, folder) => path === folder || path.startsWith(folder + "/");

export const parentPath = (path) => path.split("/").slice(0, -1).join("/");

// Where something in a deleted folder ends up: one level higher.
export const movedPath = (path, value) =>
  value !== path && inside(value, path)
    ? [parentPath(path), value.slice(path.length + 1)].filter(Boolean).join("/")
    : value === path ? parentPath(path) : value;

export function folderContents(collection, path) {
  return {
    requests: collection.requests.filter((r) => inside(r.group || "", path)),
    folders: collection.folders.filter((f) => f.path !== path && inside(f.path, path)),
  };
}

// Deletes only the folder and its settings. Everything in it moves up one level.
// drafts: open edits of the same requests, which would restore the old folder.
export function removeFolder(collection, path, drafts = []) {
  const move = (value) => movedPath(path, value);
  const { folders } = folderContents(collection, path);
  const taken = new Set(
    collection.folders.filter((f) => !inside(f.path, path)).map((f) => f.path),
  );
  const clash = folders.find((f) => taken.has(move(f.path)));
  if (clash)
    throw Error(tr`상위 폴더에 같은 이름의 폴더가 있습니다: ${move(clash.path)}. 이름을 바꾼 뒤 삭제하세요.`);
  collection.folders = collection.folders.filter((f) => f.path !== path);
  for (const folder of folders) folder.path = move(folder.path);
  for (const request of [...collection.requests, ...drafts])
    if (request?.group) request.group = move(request.group);
}
