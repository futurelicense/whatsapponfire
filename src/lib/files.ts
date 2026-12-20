/** Files attached to a campaign brief. Private: only the buyer, the booked partner and admins can open them. */
import { UserError } from "./api";
import { supabase } from "./supabase";

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
export const BRIEF_FILES = ".jpg,.jpeg,.png,.pdf,.docx";
const MOST = 10 * 1024 * 1024;

export async function uploadBriefFile(userId: string, file: File): Promise<string> {
  // Phones often leave a document's type blank, so go by its name.
  const ending = file.name.split(".").pop()!.toLowerCase(), type = TYPES[ending];
  if (!type) throw new UserError("Use a JPG, PNG, DOCX or PDF file.");
  if (!file.size) throw new UserError("That file is empty.");
  if (file.size > MOST) throw new UserError("That file is over 10 MB. Choose a smaller one.");
  const path = `${userId}/${crypto.randomUUID()}.${ending}`;
  const { error } = await supabase.storage.from("briefs").upload(path, file.slice(0, file.size, type), { contentType: type });
  if (error) throw error;
  return path;
}
/** The database keeps any file that an order or cart still uses. */
export const removeBriefFile = async (path: string) => { await supabase.storage.from("briefs").remove([path]).catch(() => {}); };
/** Saves the file to the device. Never opened in the page, as it came from someone else. */
export async function downloadBriefFile(path: string, name: string) {
  const { data, error } = await supabase.storage.from("briefs").createSignedUrl(path, 300, { download: name });
  if (error) throw error;
  window.location.assign(data.signedUrl);
}
