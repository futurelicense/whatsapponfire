import type { FormEvent } from "react";
import { currentAccount, quote, type Selection } from "@/lib/domain";
import { addToCart } from "@/lib/api";
import { BRIEF_FILES, removeBriefFile, uploadBriefFile } from "@/lib/files";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Modal } from "./ui";
import { useUi } from "./ui-provider";

export function BriefModal({ selection, onClose, onAdded }: { selection: Selection; onClose: () => void; onAdded: () => void }) {
  const { run, busy } = useUi();
  const item = useStore((s) => quote(s, selection));
  const account = useStore(currentAccount);
  const { kind } = selection;
  const video = kind === "shoutout" && selection.format === "video";

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (key: string) => String(form.get(key) ?? "").trim();
    const brief = { brand: get("brand"), objective: get("objective"), link: get("link"), asset: get("asset"), phone: get("phone") }, file = form.get("file");
    const ok = await run(async () => {
      if (!(file instanceof File) || !file.name) return addToCart(selection, brief);
      const path = await uploadBriefFile(account!.id, file);
      try { await addToCart(selection, { ...brief, file: path, fileName: file.name }); } catch (error) { await removeBriefFile(path); throw error; }
    }, "Added to your campaign cart");
    if (ok) onAdded();
  }

  return (
    <Modal presentation="page" label="Campaign brief" onClose={onClose}>
      <div className="eyebrow">Campaign brief</div>
      {!item ? <p>This option is no longer available.</p> : (
        <>
          <h2>{item.title}</h2>
          <p>{item.detail}</p>
          <div className="price modalprice">{money(item.price)}</div>
          <form className="fields" onSubmit={submit}>
            <label className="field">Brand / business name<input required name="brand" maxLength={80} /></label>
            {kind === "shoutout" && <label className="field">Brand contact number<input required type="tel" name="phone" maxLength={20} autoComplete="tel" placeholder="0801 234 5678" /><span className="meta">For the influencer you book and our team.</span></label>}
            <label className="field">Campaign objective<textarea required name="objective" maxLength={1000} placeholder="What are you promoting?" /></label>
            <label className="field">
              {kind === "shoutout" ? "Promotional link" : "Product or website link (optional)"}
              <input type="url" name="link" required={kind === "shoutout"} placeholder="https://example.com/offer" />
            </label>
            {video && <label className="field">Video link (optional)<input type="url" name="asset" placeholder="https://example.com/video" /></label>}
            <label className="field">{kind === "shoutout" && selection.format === "photo" ? "Image or file for the ad (optional)" : "Upload a file (optional)"}<input type="file" name="file" accept={BRIEF_FILES} /><span className="meta">JPG, PNG, DOCX or PDF, up to 10 MB.</span></label>
            {(kind === "leads" || kind === "fire") && (
              <label className="check"><input type="checkbox" required /> I agree to contact only leads who explicitly consented to my business and purpose.</label>
            )}
            <button className="button primary" type="submit" disabled={busy}>{busy ? "Please wait…" : "Add to campaign cart"}</button>
          </form>
        </>
      )}
    </Modal>
  );
}
