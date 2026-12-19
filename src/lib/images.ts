/** Pictures are shrunk in the browser before upload, which also strips hidden data such as where a photo was taken. */
import { UserError } from "./api";
import { supabase } from "./supabase";

async function shrink(file: File, longest: number, square: boolean): Promise<Blob> {
  const picture = await createImageBitmap(file).catch(() => { throw new UserError("That file isn’t a picture we can read. Use a JPG or PNG."); });
  const { width: w, height: h } = picture, side = Math.min(w, h);
  const [sx, sy, sw, sh] = square ? [(w - side) / 2, (h - side) / 2, side, side] : [0, 0, w, h];
  const scale = Math.min(1, longest / Math.max(sw, sh));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff"; // JPEG has no transparency.
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(picture, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new UserError("We couldn’t prepare that picture. Try another."))), "image/jpeg", 0.85));
}
async function upload(bucket: "avatars" | "proofs", folder: string, picture: Blob): Promise<string> {
  const path = `${folder}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(bucket).upload(path, picture, { contentType: "image/jpeg", cacheControl: "31536000" });
  if (error) throw error;
  return path;
}

export const photoUrl = (path: string) => supabase.storage.from("avatars").getPublicUrl(path).data.publicUrl;
/** The folder is a partner's ID, or a member's own. */
export const uploadPhoto = async (partnerId: string, file: File) => upload("avatars", partnerId, await shrink(file, 640, true));
export const removePhoto = (path: string) => supabase.storage.from("avatars").remove([path]);

export const uploadProof = async (userId: string, file: File) => upload("proofs", userId, await shrink(file, 1600, false));
/** Proofs are private: this link works for five minutes. */
export async function proofUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("proofs").createSignedUrl(path, 300);
  if (error) throw error;
  return data.signedUrl;
}
