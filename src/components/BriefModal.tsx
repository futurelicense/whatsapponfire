import type { FormEvent } from "react";
import { quote, type Selection } from "@/lib/domain";
import { addToCart } from "@/lib/api";
import { money } from "@/lib/format";
import { useStore } from "@/lib/store";
import { Modal } from "./ui";
import { useUi } from "./ui-provider";

export function BriefModal({ selection, onClose, onAdded }: { selection: Selection; onClose: () => void; onAdded: () => void }) {
  const { run, busy } = useUi();
  const item = useStore((s) => quote(s, selection));
  const { kind } = selection;
  const asset = kind === "shoutout" && selection.format !== "link" ? selection.format : null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (key: string) => String(form.get(key) ?? "").trim();
    const brief = { brand: get("brand"), objective: get("objective"), link: get("link"), asset: get("asset") };
    if (await run(() => addToCart(selection, brief), "Added to your campaign cart")) onAdded();
  }

  return (
    <Modal label="Campaign brief" onClose={onClose}>
      <div className="eyebrow">Campaign brief</div>
      {!item ? <p>This option is no longer available.</p> : (
        <>
          <h2>{item.title}</h2>
          <p>{item.detail}</p>
          <div className="price modalprice">{money(item.price)}</div>
          <form className="fields" onSubmit={submit}>
            <label className="field">Brand / business name<input required name="brand" maxLength={80}  /></label>
            <label className="field">Campaign objective<textarea required name="objective" maxLength={1000} placeholder="What are you promoting?" /></label>
            <label className="field">
              {kind === "shoutout" ? "Promotional link" : "Product or website link (optional)"}
              <input type="url" name="link" required={kind === "shoutout"} placeholder="https://example.com/offer" />
            </label>
            {asset && <label className="field">{asset === "photo" ? "Image" : "Video"} URL (optional)<input type="url" name="asset" placeholder="https://example.com/asset" /></label>}
            {(kind === "leads" || kind === "fire") && (
              <label className="check"><input type="checkbox" required /> I agree to contact only leads who explicitly consented to my business and purpose.</label>
            )}
            <button className="button primary" type="submit" disabled={busy}>Add to campaign cart</button>
          </form>
        </>
      )}
    </Modal>
  );
}
