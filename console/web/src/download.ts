// The download of an export (card 21.20c). The text goes to the browser as a Blob and a link with the
// download attribute. No server route and no disk path is used. The name is checked first: only a name
// that exportName() can make is accepted, so no title or model name can change it.

/** The pattern of an export file name: the id prefix, the UTC stamp and the .txt suffix. */
export const EXPORT_NAME = /^cerberus-export-[0-9a-f]{8}-\d{8}T\d{6}Z\.txt$/;
/** How long the object URL lives. A browser may read the blob after the click, so the URL is not revoked at once. */
const REVOKE_AFTER_MS = 30_000;

/** Start one download of the text under the name. Returns false when the name is not an export name. */
export function download(name: string, text: string): boolean {
  if (!EXPORT_NAME.test(name)) return false;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  return true;
}
